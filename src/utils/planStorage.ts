import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PlanDocument } from '../types/estimator';

const GAS_PDF_WORKER_CDN =
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs';

if (pdfWorkerUrl) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

let cachedGasWorkerBlobUrl: string | null = null;

async function ensurePdfWorkerReady(): Promise<void> {
  if (pdfjsLib.GlobalWorkerOptions.workerSrc) return;
  if (cachedGasWorkerBlobUrl) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = cachedGasWorkerBlobUrl;
    return;
  }
  try {
    const res = await fetch(GAS_PDF_WORKER_CDN);
    if (res.ok) {
      const code = await res.text();
      cachedGasWorkerBlobUrl = URL.createObjectURL(
        new Blob([code], { type: 'text/javascript' })
      );
      pdfjsLib.GlobalWorkerOptions.workerSrc = cachedGasWorkerBlobUrl;
      return;
    }
  } catch {
    // Fallback to direct CDN URL if fetch blocked
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = GAS_PDF_WORKER_CDN;
}

const DB_NAME = 'phCsaEstimatorPlans';
const STORE_NAME = 'files';

function openPlansDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

export async function putPlanBytes(key: string, bytes: Uint8Array): Promise<boolean> {
  let db: IDBDatabase | null = null;
  try {
    db = await openPlansDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(bytes, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

export async function getPlanBytes(key: string): Promise<Uint8Array | null> {
  let db: IDBDatabase | null = null;
  try {
    db = await openPlansDb();
    const res = await new Promise<unknown>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (res instanceof Uint8Array) return res;
    if (res instanceof ArrayBuffer) return new Uint8Array(res);
    return null;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string | undefined> {
  try {
    if (!globalThis.crypto?.subtle) return undefined;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}

export function planStorageKey(doc: Pick<PlanDocument, 'id' | 'sha256'>): string {
  return doc.sha256 ? `sha256/${doc.sha256}` : doc.id;
}

export type LoadedPlanAsset =
  | {
      kind: 'pdf';
      pdfDoc: pdfjsLib.PDFDocumentProxy;
      pages: number;
    }
  | {
      kind: 'image';
      img: HTMLImageElement;
      objectUrl: string;
      width: number;
      height: number;
      pages: 1;
    };

export async function loadPlanAssetFromBytes(
  bytes: Uint8Array,
  kind: 'pdf' | 'image',
  mimeHint = 'image/png'
): Promise<LoadedPlanAsset> {
  if (kind === 'pdf') {
    await ensurePdfWorkerReady();
    const task = pdfjsLib.getDocument({
      data: bytes.slice(),
      useSystemFonts: true,
    });
    const pdfDoc = await task.promise;
    return { kind: 'pdf', pdfDoc, pages: pdfDoc.numPages };
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeHint });
  const objectUrl = URL.createObjectURL(blob);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode image file'));
    el.src = objectUrl;
  });

  // Normalize very wide images to a pleasant ~1000-unit base space so zoom feels consistent with PDF pts
  const normFactor = img.naturalWidth > 1600 ? 1200 / img.naturalWidth : 1;
  return {
    kind: 'image',
    img,
    objectUrl,
    width: Math.round(img.naturalWidth * normFactor),
    height: Math.round(img.naturalHeight * normFactor),
    pages: 1,
  };
}

export function disposeLoadedPlanAsset(asset: LoadedPlanAsset | undefined): void {
  if (!asset) return;
  if (asset.kind === 'pdf') {
    const maybeDestroy = (asset.pdfDoc as unknown as { destroy?: () => Promise<void> }).destroy;
    if (typeof maybeDestroy === 'function') {
      void maybeDestroy.call(asset.pdfDoc).catch(() => {});
    }
  } else {
    URL.revokeObjectURL(asset.objectUrl);
  }
}
