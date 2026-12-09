import { describe, expect, it } from 'vitest';
import { DEFAULT_PH_PRICE_BOOK } from '../data/phPriceBook';
import type { MasonryInputs, PriceItem } from '../types/estimator';
import {
  calcMasonry,
  DEFAULT_WALL_BUILDER,
  wallOpeningArea,
  wallStiffenerCount,
  type CalcContext,
} from './csaCalculators';

const priceMap: Record<string, PriceItem> = Object.fromEntries(DEFAULT_PH_PRICE_BOOK.map((p) => [p.id, p]));
const ctx: CalcContext = { priceMap, laborRegionMultiplier: 1.0, steelGrade: 'grade40' };

const base: MasonryInputs = {
  length: 0,
  height: 0,
  count: 1,
  openingsArea: 0,
  chbSize: '6',
  includeRebar: true,
  rebarSpacing: 0.6,
  plasterSides: 2,
  plasterThicknessMm: 16,
  wastePct: 5,
  entries: [{ id: 'w1', mark: 'W1', wallType: 'exterior_wall', length: 6, height: 3, openingsArea: 0, count: 1 }],
  openings: [
    { id: 'd1', mark: 'D1', kind: 'door', width: 0.9, height: 2.1, count: 1, wallMark: 'W1' },
    { id: 'x1', mark: 'W1', kind: 'window', width: 1.2, height: 1.2, count: 2, wallMark: 'W1' },
    { id: 'z1', mark: 'D9', kind: 'door', width: 0.8, height: 2.1, count: 1, wallMark: 'W9' },
  ],
};

describe('Wall Builder', () => {
  it('deducts the doors and windows assigned to each wall', () => {
    expect(wallOpeningArea(base.openings!, 'W1')).toBeCloseTo(0.9 * 2.1 + 1.2 * 1.2 * 2, 5);
    const t = calcMasonry(base, ctx);
    // 6×3 = 18 gross − 1.89 − 2.88 = 13.23 net
    expect(t.primaryQty).toBeCloseTo(13.23, 2);
  });

  it('places stiffeners at ends, every 3m and at both jambs of each opening', () => {
    expect(wallStiffenerCount(6, 3, 0)).toBe(3);
    expect(wallStiffenerCount(6, 3, 3)).toBe(9);
    expect(wallStiffenerCount(0, 3, 0)).toBe(0);
  });

  it('stays exactly as before when the builder is off', () => {
    const plain = calcMasonry({ ...base, openings: undefined, entries: [{ ...base.entries![0], openingsArea: 4.77 }] }, ctx);
    const viaSchedule = calcMasonry(base, ctx);
    expect(viaSchedule.directCost).toBeCloseTo(plain.directCost, 0);
    expect(plain.materials.map((m) => m.priceId).sort()).toEqual(viaSchedule.materials.map((m) => m.priceId).sort());
  });

  it('adds lintels, stiffeners, plaster returns, paint and tiles when the builder is on', () => {
    const off = calcMasonry(base, ctx);
    const on = calcMasonry({ ...base, builder: { ...DEFAULT_WALL_BUILDER, tileSides: 1, tileHeight: 1.5 } }, ctx);
    expect(on.directCost).toBeGreaterThan(off.directCost);
    const marks = on.markBreakdown.map((m) => m.mark);
    expect(marks).toEqual(expect.arrayContaining(['W1', 'Lintels', 'Stiffeners', 'Wall tiles', 'Paint']));
    const lint = on.markBreakdown.find((m) => m.mark === 'Lintels')!;
    // 1 door (0.9+0.4) + 2 windows (1.2+0.4) = 1.3 + 3.2 = 4.5 l.m.
    expect(lint.qty).toBeCloseTo(4.5, 2);
    expect(on.markBreakdown.find((m) => m.mark === 'Stiffeners')!.qty).toBe(9);
    // tiles: 6×1.5 − door 0.9×1.5 = 7.65 m² on one side
    expect(on.markBreakdown.find((m) => m.mark === 'Wall tiles')!.qty).toBeCloseTo(7.65, 2);
    // paint: 13.23×2 − 7.65 = 18.81 m²
    expect(on.markBreakdown.find((m) => m.mark === 'Paint')!.qty).toBeCloseTo(18.81, 2);
    expect(on.materials.some((m) => m.priceId.startsWith('rebar_10mm'))).toBe(true);
    expect(on.marksSummary).toBe('W1');
  });

  it('keeps the labor-% mode as one allowance line', () => {
    const t = calcMasonry({ ...base, builder: DEFAULT_WALL_BUILDER }, { ...ctx, laborPctOverride: 40 });
    expect(t.labor).toHaveLength(1);
    expect(t.labor[0].priceId).toBe('labor_pakyaw_pct');
  });
});

import { createBlankProject } from '../data/tradesMeta';
import { evaluateProject } from './projectSummary';

describe('Wall Builder with the Cutting List', () => {
  const rebarKg = (builderOn: boolean) => {
    const project = createBlankProject('Wall Builder Test');
    project.items = [
      {
        id: 'wall_item',
        createdAt: new Date().toISOString(),
        title: 'W1 wall',
        tradeId: 'masonry',
        inputs: { ...base, builder: builderOn ? DEFAULT_WALL_BUILDER : undefined },
      },
    ];
    const { evaluatedItems, cuttingPlan } = evaluateProject(project, priceMap);
    const t = evaluatedItems[0].takeoff;
    const kg = t.materials.filter((m) => m.priceId.startsWith('rebar_10')).reduce((a, m) => a + m.orderQty, 0);
    const marks = cuttingPlan.byDiameter.flatMap((d) => d.bbsRows.map((r) => r.mark));
    return { kg, marks };
  };

  it('keeps lintel and stiffener bars after the Cutting List sync', () => {
    const off = rebarKg(false);
    const on = rebarKg(true);
    expect(on.kg).toBeGreaterThan(off.kg);
    expect(on.marks).toEqual(expect.arrayContaining(['L-D1', 'SC-W1']));
    expect(off.marks).not.toContain('SC-W1');
  });
});
