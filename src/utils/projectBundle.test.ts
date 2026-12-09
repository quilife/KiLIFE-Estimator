import { describe, expect, it } from 'vitest';
import { DEFAULT_PH_PRICE_BOOK } from '../data/phPriceBook';
import { createBlankProject } from '../data/tradesMeta';
import {
  base64ToBytes,
  buildKilifeBundlePayload,
  bytesToBase64,
  parseAndRestoreBundleText,
} from './projectBundle';

describe('Portable Self-Contained .kilife.json Project Bundle', () => {
  it('round-trips binary PDF/image buffers cleanly via chunked Base64 without stack overflow', () => {
    // 140 KB synthetic binary buffer (> 4 chunks of 32 KB)
    const original = new Uint8Array(140_000);
    for (let i = 0; i < original.length; i++) {
      original[i] = (i * 31 + 17) & 0xff;
    }
    const b64 = bytesToBase64(original);
    const decoded = base64ToBytes(b64);
    expect(decoded.byteLength).toBe(original.byteLength);
    expect(decoded[0]).toBe(original[0]);
    expect(decoded[65_537]).toBe(original[65_537]);
    expect(decoded[139_999]).toBe(original[139_999]);
  });

  it('embeds deduplicated PDF binaries and restores them directly into IndexedDB storage on open', async () => {
    const project = createBlankProject('2-Storey Plan Study');
    const pdfBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 10, 0, 255, 42]); // %PDF-1.7...
    const key = 'sha256/abc123deadbeef';

    project.planTakeoff = {
      documents: [
        {
          id: 'doc_1',
          name: 'A-101 Floor Plan.pdf',
          kind: 'pdf',
          pages: 4,
          sha256: 'abc123deadbeef',
        },
        // Duplicate reference to same PDF hash should only be embedded once
        {
          id: 'doc_2',
          name: 'A-101 Floor Plan.pdf',
          kind: 'pdf',
          pages: 4,
          sha256: 'abc123deadbeef',
        },
      ],
      folders: [],
      sheets: [],
      scales: {
        'doc_1:1': 35.2778,
      },
      scaleBasis: {},
      labels: [],
      dims: [],
      ui: {
        activePlanId: 'doc_1',
        activePage: 1,
        activeLabelId: null,
        hideAll: false,
        ortho: false,
      },
    };

    const sourceStore = new Map<string, Uint8Array>([[key, pdfBytes]]);
    const built = await buildKilifeBundlePayload(
      [project],
      DEFAULT_PH_PRICE_BOOK,
      { bundleKind: 'project', includePlanFiles: true },
      async (k) => sourceStore.get(k) ?? null
    );

    expect(built.payload.schema).toBe('kilife-v2-bundle/v2');
    expect(built.embeddedFiles).toBe(1); // deduplicated
    expect(built.missingFiles).toEqual([]);
    expect(built.totalAssetBytes).toBe(pdfBytes.byteLength);

    // Restore into a brand-new empty browser IndexedDB store
    const targetStore = new Map<string, Uint8Array>();
    const serialized = JSON.stringify(built.payload);
    const restored = await parseAndRestoreBundleText(serialized, async (k, bytes) => {
      targetStore.set(k, bytes);
      return true;
    });

    expect(restored).not.toBeNull();
    expect(restored!.bundleKind).toBe('project');
    expect(restored!.projects.length).toBe(1);
    expect(restored!.projects[0].name).toBe('2-Storey Plan Study');
    expect(restored!.restoredAssets).toBe(1);
    expect(restored!.failedAssets).toBe(0);
    expect(Array.from(targetStore.get(key) ?? [])).toEqual(Array.from(pdfBytes));
  });

  it('remains backwards-compatible with legacy kilife-v2-estimator/v1 JSON backups', async () => {
    const legacy = {
      schema: 'kilife-v2-estimator/v1',
      exportedAt: '2026-12-01T00:00:00Z',
      projects: [createBlankProject('Legacy Backup A'), createBlankProject('Legacy Backup B')],
      priceBook: DEFAULT_PH_PRICE_BOOK,
    };
    const restored = await parseAndRestoreBundleText(JSON.stringify(legacy), async () => true);
    expect(restored).not.toBeNull();
    expect(restored!.bundleKind).toBe('workspace');
    expect(restored!.projects.length).toBe(2);
    expect(restored!.restoredAssets).toBe(0);
  });
});
