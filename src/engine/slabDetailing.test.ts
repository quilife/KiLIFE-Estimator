import { describe, expect, it } from 'vitest';
import { createPriceMap, DEFAULT_PH_PRICE_BOOK } from '../data/phPriceBook';
import { createBlankProject } from '../data/tradesMeta';
import { calcConcreteEntryVol, calcRebarEntryStats, calculateTrade } from './csaCalculators';
import { buildProjectCuttingPlan } from './cuttingList';
import { syncConcreteToRebar } from './memberSync';
import { calcSlabRebarDetailing, classifySlabBehavior } from './rebarDetailing';
import type { ConcreteInputs, RebarEntry, RebarInputs } from '../types/estimator';

const priceMap = createPriceMap(DEFAULT_PH_PRICE_BOOK);
const ncrCtx = { priceMap, laborRegionMultiplier: 1.0, laborPctOverride: null };

function makeSlabRebarEntry(patch: Partial<RebarEntry>): RebarEntry {
  return {
    id: 's1',
    mark: 'S1',
    elementType: 'slab',
    mode: 'slab_mesh',
    length: 6,
    width: 2.5,
    spacingX: 0.15,
    spacingY: 0.25,
    layers: 2,
    memberLength: 3.2,
    memberCount: 1,
    mainBarCount: 4,
    coreWidth: 0.2,
    coreDepth: 0.2,
    stirrupSpacing: 0.15,
    stirrupSizeMm: 10,
    cutLength: 6,
    cutCount: 10,
    barSizeMm: 12,
    ...patch,
  };
}

describe('NSCP 2015 One-Way vs Two-Way Slab Detection & Detailing', () => {
  it('classifies slabs accurately using L_long / L_short >= 2.0 regardless of L/W orientation', () => {
    // 6.0m x 2.5m => L/S = 2.40 => One-Way (short span = width 2.5m)
    const oneWayW = classifySlabBehavior(6.0, 2.5);
    expect(oneWayW.detectedBehavior).toBe('one_way');
    expect(oneWayW.behavior).toBe('one_way');
    expect(oneWayW.aspectRatio).toBe(2.4);
    expect(oneWayW.mRatio).toBe(0.42);
    expect(oneWayW.shortAxis).toBe('width');
    expect(oneWayW.shortSpanM).toBe(2.5);

    // 2.5m x 6.0m => still L/S = 2.40 => One-Way (short span = length 2.5m)
    const oneWayL = classifySlabBehavior(2.5, 6.0);
    expect(oneWayL.behavior).toBe('one_way');
    expect(oneWayL.shortAxis).toBe('length');
    expect(oneWayL.shortSpanM).toBe(2.5);

    // Boundary: 6.0m x 3.0m => L/S = 2.00 => One-Way
    expect(classifySlabBehavior(6.0, 3.0).behavior).toBe('one_way');

    // 5.0m x 4.0m => L/S = 1.25 => Two-Way
    const twoWay = classifySlabBehavior(5.0, 4.0);
    expect(twoWay.detectedBehavior).toBe('two_way');
    expect(twoWay.behavior).toBe('two_way');
    expect(twoWay.aspectRatio).toBe(1.25);
    expect(twoWay.mRatio).toBe(0.8);
    expect(twoWay.minThicknessMm).toBe(100); // Perimeter 18,000 / 180 = 100mm

    // Manual override: square panel forced to One-Way (e.g. supported only on 2 opposite beams)
    const forced = classifySlabBehavior(4.0, 4.0, 'one_way');
    expect(forced.detectedBehavior).toBe('two_way');
    expect(forced.behavior).toBe('one_way');
    expect(forced.isOverridden).toBe(true);
  });

  it('includes One-Way / Two-Way tag in Concrete slab breakdown details', () => {
    const oneWayConc = calcConcreteEntryVol({
      id: 'c1',
      mark: 'S1',
      elementType: 'slab',
      length: 6.0,
      width: 2.5,
      thickness: 0.12,
      diameter: 0,
      directVolume: 0,
      count: 1,
    });
    expect(oneWayConc.vol).toBeCloseTo(1.8, 3);
    expect(oneWayConc.detail).toContain('1-Way');
    expect(oneWayConc.detail).toContain('2.40');

    const twoWayConc = calcConcreteEntryVol({
      id: 'c2',
      mark: 'S2',
      elementType: 'slab',
      length: 5.0,
      width: 4.0,
      thickness: 0.12,
      diameter: 0,
      directVolume: 0,
      count: 1,
    });
    expect(twoWayConc.detail).toContain('2-Way');
    expect(twoWayConc.detail).toContain('1.25');
  });

  it('preserves exact backwards-compatible quantities for legacy full_mat slab entries', () => {
    const legacy = makeSlabRebarEntry({
      length: 10,
      width: 6,
      spacingX: 0.15,
      spacingY: 0.15,
      layers: 2,
      barSizeMm: 12,
    });
    // Legacy formula: barsAlongL = floor(6/0.15)+1 = 41 (len 10m), barsAlongW = floor(10/0.15)+1 = 67 (len 6m)
    // Raw total meters = (41*10 + 67*6) * 2 = (410 + 402) * 2 = 1624 m
    const det = calcSlabRebarDetailing(legacy);
    expect(det.classification.behavior).toBe('two_way');
    expect(det.byBarSizeMetersRaw[12]).toBeCloseTo(1624, 2);

    const stats = calcRebarEntryStats(legacy, 10, 6);
    expect(stats.byBarSizeMeters[12]).toBeCloseTo(1624 * 1.1, 2);
  });

  it('splits One-Way slab into 12mm main short-span + 10mm temp long-span and saves steel with PH cut_top_bars', () => {
    const fullMat = makeSlabRebarEntry({
      length: 6.0,
      width: 2.5,
      barSizeMm: 12,
      secondaryBarSizeMm: 10,
      spacingX: 0.15, // distributes short-span (2.5m) bars along 6.0m => 41 bars
      spacingY: 0.25, // distributes long-span (6.0m) bars across 2.5m => 11 bars
      layers: 2,
      slabDetailing: 'full_mat',
    });
    const cutTop = makeSlabRebarEntry({
      length: 6.0,
      width: 2.5,
      barSizeMm: 12,
      secondaryBarSizeMm: 10,
      spacingX: 0.15,
      spacingY: 0.25,
      layers: 2,
      slabDetailing: 'cut_top_bars',
      topBarCutoffRatio: 0.25,
    });

    const fullStats = calcRebarEntryStats(fullMat, 10, 6);
    const cutStats = calcRebarEntryStats(cutTop, 10, 6);

    // Both 12mm and 10mm must appear separately
    expect(cutStats.byBarSizeMeters[12]).toBeGreaterThan(0);
    expect(cutStats.byBarSizeMeters[10]).toBeGreaterThan(0);
    // PH cut-top-bars should reduce total slab steel by ~20–30% compared to a full 2-layer mat
    const savingsPct = ((fullStats.totalKg - cutStats.totalKg) / fullStats.totalKg) * 100;
    expect(savingsPct).toBeGreaterThan(18);
    expect(savingsPct).toBeLessThan(35);

    // Feed into Cutting List optimizer and verify both 12mm & 10mm diameter groups are emitted
    const project = createBlankProject('Slab Test');
    const rebarInputs: RebarInputs = {
      mode: 'slab_mesh',
      length: 6,
      width: 2.5,
      spacingX: 0.15,
      spacingY: 0.25,
      layers: 2,
      memberLength: 3.2,
      memberCount: 1,
      mainBarCount: 4,
      coreWidth: 0.2,
      coreDepth: 0.2,
      stirrupSpacing: 0.15,
      stirrupSizeMm: 10,
      cutLength: 6,
      cutCount: 10,
      barSizeMm: 12,
      commercialLength: 6,
      spliceWastePct: 10,
      tieWireFactor: 0.015,
      entries: [cutTop],
    };
    project.items = [
      {
        id: 'slab_item_1',
        createdAt: new Date().toISOString(),
        title: 'One-Way Hallway Slab S1',
        structureMark: 'S1',
        tradeId: 'rebar',
        inputs: rebarInputs,
      },
    ];

    const takeoff = calculateTrade('rebar', rebarInputs, ncrCtx);
    expect(takeoff.materials.some((m) => m.priceId === 'rebar_12mm_kg')).toBe(true);
    expect(takeoff.materials.some((m) => m.priceId === 'rebar_10mm_kg')).toBe(true);

    const cutPlan = buildProjectCuttingPlan(project, priceMap);
    const diameters = cutPlan.byDiameter.map((d) => d.barSizeMm).sort((a, b) => a - b);
    expect(diameters).toEqual([10, 12]);
    // Verify top negative cut bars have [1-Way] tag in BBS rows
    const bbsLabels = cutPlan.byDiameter.flatMap((d) => d.bbsRows.map((r) => r.elementLabel));
    expect(bbsLabels.some((l) => l.includes('[1-Way]') && l.includes('Top Negative'))).toBe(true);
  });

  it('generates 4-edge top negative bars for Two-Way slabs with PH cut_top_bars', () => {
    const twoWayCut = makeSlabRebarEntry({
      length: 5.0,
      width: 4.0,
      barSizeMm: 12,
      secondaryBarSizeMm: 12,
      spacingX: 0.15,
      spacingY: 0.15,
      layers: 2,
      slabDetailing: 'cut_top_bars',
      topBarCutoffRatio: 0.25,
    });
    const det = calcSlabRebarDetailing(twoWayCut);
    expect(det.classification.behavior).toBe('two_way');
    const keys = det.groups.map((g) => g.key);
    expect(keys).toEqual(['botShort', 'botLong', 'topNegShort', 'topNegLong']);
    // Top cuts along short (4.0m * 0.25 = 1.0m) and long (5.0m * 0.25 = 1.25m)
    expect(det.groups.find((g) => g.key === 'topNegShort')?.barLengthM).toBe(1.0);
    expect(det.groups.find((g) => g.key === 'topNegLong')?.barLengthM).toBe(1.25);
  });

  it('auto-configures One-Way vs Two-Way defaults when syncing Concrete Slabs to Rebar', () => {
    const concInputs: ConcreteInputs = {
      shape: 'slab',
      length: 6,
      width: 2.5,
      thickness: 0.12,
      diameter: 0,
      directVolume: 0,
      count: 1,
      mixClass: 'A',
      useReadyMix: false,
      wastePct: 5,
      entries: [
        { id: 'c_s1', mark: 'S1', elementType: 'slab', length: 6.0, width: 2.5, thickness: 0.12, diameter: 0, directVolume: 0, count: 1 },
        { id: 'c_s2', mark: 'S2', elementType: 'slab', length: 4.5, width: 4.0, thickness: 0.12, diameter: 0, directVolume: 0, count: 1 },
      ],
    };

    const synced = syncConcreteToRebar(concInputs);
    expect(synced.length).toBe(2);
    // S1 (6.0 x 2.5) -> One-Way defaults: 12mm short @ 0.15m, 10mm temp long @ 0.25m, cut_top_bars
    expect(synced[0].barSizeMm).toBe(12);
    expect(synced[0].secondaryBarSizeMm).toBe(10);
    expect(synced[0].spacingX).toBe(0.15);
    expect(synced[0].spacingY).toBe(0.25);
    expect(synced[0].slabDetailing).toBe('cut_top_bars');
    // S2 (4.5 x 4.0) -> Two-Way defaults: 12mm both ways @ 0.15m x 0.15m, cut_top_bars
    expect(synced[1].barSizeMm).toBe(12);
    expect(synced[1].secondaryBarSizeMm).toBeUndefined();
    expect(synced[1].spacingX).toBe(0.15);
    expect(synced[1].spacingY).toBe(0.15);
    expect(synced[1].slabDetailing).toBe('cut_top_bars');
  });
});
