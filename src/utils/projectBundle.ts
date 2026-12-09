import type { PriceItem, ProjectEstimate } from '../types/estimator';
import { getPlanBytes, planStorageKey, putPlanBytes } from './planStorage';

export interface EmbeddedPlanAsset {
  key: string;
  name: string;
  kind: 'pdf' | 'image';
  sizeBytes: number;
  dataBase64: string;
}

export interface KilifeBundlePayload {
  schema: 'kilife-v2-bundle/v2';
  bundleKind: 'project' | 'workspace';
  exportedAt: string;
  projects: ProjectEstimate[];
  priceBook?: PriceItem[];
  planAssets: EmbeddedPlanAsset[];
}

export interface ExportBundleResult {
  filename: string;
  embeddedFiles: number;
  missingFiles: string[];
  totalAssetBytes: number;
}

export interface ImportedBundleResult {
  bundleKind: 'project' | 'workspace';
  projects: ProjectEstimate[];
  priceBook?: PriceItem[];
  restoredAssets: number;
  failedAssets: number;
  totalAssetBytes: number;
}

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'kilife-v2-project'
  );
}

/**
 * Chunked Uint8Array -> Base64 conversion safe for large multi-page CAD PDFs (no stack overflow).
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    let str = '';
    for (let j = 0; j < slice.length; j++) {
      str += String.fromCharCode(slice[j]);
    }
    parts.push(str);
  }
  return btoa(parts.join(''));
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function formatBytesReadable(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Collects deduplicated IndexedDB PDF/image binaries referenced by one or more projects.
 */
export async function collectPlanAssetsForProjects(
  projects: ProjectEstimate[],
  readBytes: (key: string) => Promise<Uint8Array | null> = getPlanBytes
): Promise<{
  planAssets: EmbeddedPlanAsset[];
  missingFiles: string[];
  totalAssetBytes: number;
}> {
  const seenKeys = new Set<string>();
  const planAssets: EmbeddedPlanAsset[] = [];
  const missingFiles: string[] = [];
  let totalAssetBytes = 0;

  for (const proj of projects) {
    const docs = proj.planTakeoff?.documents ?? [];
    for (const doc of docs) {
      const key = planStorageKey(doc);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const bytes = await readBytes(key);
      if (!bytes || bytes.byteLength === 0) {
        missingFiles.push(doc.name);
        continue;
      }
      totalAssetBytes += bytes.byteLength;
      planAssets.push({
        key,
        name: doc.name,
        kind: doc.kind,
        sizeBytes: bytes.byteLength,
        dataBase64: bytesToBase64(bytes),
      });
    }
  }

  return { planAssets, missingFiles, totalAssetBytes };
}

/**
 * Builds a portable, self-contained `.kilife.json` payload (project + BOQ + Price Book + embedded plan PDFs/images).
 * Runs 100% locally in the browser — nothing is uploaded to any cloud server.
 */
export async function buildKilifeBundlePayload(
  projects: ProjectEstimate[],
  priceBook: PriceItem[],
  options: {
    bundleKind: 'project' | 'workspace';
    includePlanFiles: boolean;
  },
  readBytes: (key: string) => Promise<Uint8Array | null> = getPlanBytes
): Promise<{
  payload: KilifeBundlePayload;
  embeddedFiles: number;
  missingFiles: string[];
  totalAssetBytes: number;
}> {
  let planAssets: EmbeddedPlanAsset[] = [];
  let missingFiles: string[] = [];
  let totalAssetBytes = 0;

  if (options.includePlanFiles) {
    const collected = await collectPlanAssetsForProjects(projects, readBytes);
    planAssets = collected.planAssets;
    missingFiles = collected.missingFiles;
    totalAssetBytes = collected.totalAssetBytes;
  }

  return {
    payload: {
      schema: 'kilife-v2-bundle/v2',
      bundleKind: options.bundleKind,
      exportedAt: new Date().toISOString(),
      projects,
      priceBook,
      planAssets,
    },
    embeddedFiles: planAssets.length,
    missingFiles,
    totalAssetBytes,
  };
}

function downloadJsonBlob(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Downloads a single self-contained `.kilife.json` work file for the active project
 * including its uploaded PDF/image plans, calibrated scales, tracings, BOQ, and custom prices.
 */
export async function exportProjectWorkFile(
  project: ProjectEstimate,
  priceBook: PriceItem[],
  includePlanFiles = true
): Promise<ExportBundleResult> {
  const built = await buildKilifeBundlePayload([project], priceBook, {
    bundleKind: 'project',
    includePlanFiles,
  });
  const dateTag = new Date().toISOString().slice(0, 10);
  const filename = `${slug(project.name)}-${dateTag}.kilife.json`;
  downloadJsonBlob(JSON.stringify(built.payload), filename);
  return {
    filename,
    embeddedFiles: built.embeddedFiles,
    missingFiles: built.missingFiles,
    totalAssetBytes: built.totalAssetBytes,
  };
}

/**
 * Downloads a full workspace backup (all local projects + price book + optional embedded plan PDFs).
 */
export async function exportWorkspaceBundleFile(
  projects: ProjectEstimate[],
  priceBook: PriceItem[],
  includePlanFiles = true
): Promise<ExportBundleResult> {
  const built = await buildKilifeBundlePayload(projects, priceBook, {
    bundleKind: 'workspace',
    includePlanFiles,
  });
  const dateTag = new Date().toISOString().slice(0, 10);
  const filename = `kilife-v2-workspace-${dateTag}.kilife.json`;
  downloadJsonBlob(JSON.stringify(built.payload), filename);
  return {
    filename,
    embeddedFiles: built.embeddedFiles,
    missingFiles: built.missingFiles,
    totalAssetBytes: built.totalAssetBytes,
  };
}

/**
 * Parses either a new self-contained `.kilife.json` bundle (v2, with embedded PDFs/images)
 * OR a legacy `kilife-v2-estimator/v1` JSON backup, hydrating any embedded plan files
 * straight into browser IndexedDB so Plans open immediately with zero reattachment.
 */
export async function parseAndRestoreBundleText(
  text: string,
  writeBytes: (key: string, bytes: Uint8Array) => Promise<boolean> = putPlanBytes
): Promise<ImportedBundleResult | null> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const obj = parsed as Partial<KilifeBundlePayload> & {
    project?: ProjectEstimate;
  };

  let projects: ProjectEstimate[] = [];
  if (Array.isArray(obj.projects) && obj.projects.length > 0) {
    projects = obj.projects;
  } else if (obj.project && typeof obj.project === 'object') {
    projects = [obj.project];
  } else {
    return null;
  }

  const bundleKind: 'project' | 'workspace' =
    obj.bundleKind === 'project' || (obj.schema === 'kilife-v2-bundle/v2' && projects.length === 1 && obj.bundleKind !== 'workspace')
      ? 'project'
      : 'workspace';

  let restoredAssets = 0;
  let failedAssets = 0;
  let totalAssetBytes = 0;

  if (Array.isArray(obj.planAssets)) {
    for (const asset of obj.planAssets) {
      if (
        !asset ||
        typeof asset.key !== 'string' ||
        !asset.key ||
        typeof asset.dataBase64 !== 'string' ||
        !asset.dataBase64
      ) {
        continue;
      }
      try {
        const bytes = base64ToBytes(asset.dataBase64);
        const ok = await writeBytes(asset.key, bytes);
        if (ok) {
          restoredAssets++;
          totalAssetBytes += bytes.byteLength;
        } else {
          failedAssets++;
        }
      } catch {
        failedAssets++;
      }
    }
  }

  return {
    bundleKind,
    projects,
    priceBook: Array.isArray(obj.priceBook) ? obj.priceBook : undefined,
    restoredAssets,
    failedAssets,
    totalAssetBytes,
  };
}
