import { describe, expect, it } from 'vitest';
import { DEFAULT_PH_PRICE_BOOK } from '../data/phPriceBook';
import type { AnyTradeInputs, MasonryInputs, PriceItem, TakeoffAdjustments } from '../types/estimator';
import { evalFormula, takeoffVariables } from './adjustments';
import { calculateTrade, DEFAULT_WALL_BUILDER, splitScheduleByMark, type CalcContext } from './csaCalculators';

const priceMap: Record<string, PriceItem> = Object.fromEntries(DEFAULT_PH_PRICE_BOOK.map((p) => [p.id, p]));
const ctx: CalcContext = { priceMap, laborRegionMultiplier: 1, steelGrade: 'grade40' };

const wall: MasonryInputs = {
  length: 0, height: 0, count: 1, openingsArea: 0, chbSize: '6', includeRebar: false, rebarSpacing: 0.6,
  plasterSides: 2, plasterThicknessMm: 16, wastePct: 5,
  entries: [
    { id: 'a', mark: 'W1', wallType: 'exterior_wall', length: 10, height: 3, openingsArea: 0, count: 1 },
    { id: 'b', mark: 'W2', wallType: 'exterior_wall', length: 5, height: 3, openingsArea: 0, count: 1 },
  ],
  builder: { ...DEFAULT_WALL_BUILDER, lintels: false, stiffeners: false },
};
const withAdj = (adjust: TakeoffAdjustments) => ({ ...wall, adjust }) as unknown as AnyTradeInputs;

describe('Formula quantities', () => {
  it('does arithmetic with variables and functions, safely', () => {
    expect(evalFormula('= paint * 0.1 + 2', { paint: 100 })).toBeCloseTo(12);
    expect(evalFormula('ceil(w1 / 3) * (2 + 1)', { w1: 10 })).toBe(12);
    expect(evalFormula('max(qty, 5) - 1', { qty: 2 })).toBe(4);
    expect(() => evalFormula('alert(1)', {})).toThrow(/Unknown/);
    expect(() => evalFormula('2 +', {})).toThrow();
    expect(evalFormula('-5', {})).toBe(0);
  });

  it('exposes marks and breakdown lines as variables', () => {
    const v = takeoffVariables(calculateTrade('masonry', wall, ctx));
    expect(v.w1).toBe(30);
    expect(v.w2).toBe(15);
    expect(v.qty).toBe(45);
    expect(v.paint).toBeGreaterThan(0);
  });
});

describe('Locks, removals and added lines', () => {
  const auto = calculateTrade('masonry', wall, ctx);

  it('locks a quantity, removes a line and adds a Price Book line', () => {
    const t = calculateTrade('masonry', withAdj({
      locks: [
        { priceId: 'cement_portland_40kg', kind: 'material', qty: 200 },
        { priceId: 'sand_washed_m3', kind: 'material', removed: true },
      ],
      extras: [{ id: 'x', priceId: 'cement_portland_40kg', qty: 0, formula: '= w2 * 0' }],
    }), ctx);
    const cement = t.materials.filter((m) => m.priceId === 'cement_portland_40kg');
    expect(cement[0].orderQty).toBe(200);
    expect(t.materials.some((m) => m.priceId === 'sand_washed_m3')).toBe(false);
    expect(t.directCost).not.toBe(auto.directCost);
    expect(t.formulaNotes.join(' ')).toMatch(/Manual adjustments/);
  });

  it('uses a formula and keeps the automatic number when the formula is wrong', () => {
    const good = calculateTrade('masonry', withAdj({ locks: [{ priceId: 'cement_portland_40kg', kind: 'material', formula: '= qty * 2' }], extras: [] }), ctx);
    expect(good.materials.find((m) => m.priceId === 'cement_portland_40kg')!.orderQty).toBe(90);
    const bad = calculateTrade('masonry', withAdj({ locks: [{ priceId: 'cement_portland_40kg', kind: 'material', formula: '= nope' }], extras: [] }), ctx);
    const autoCement = auto.materials.find((m) => m.priceId === 'cement_portland_40kg')!.orderQty;
    expect(bad.materials.find((m) => m.priceId === 'cement_portland_40kg')!.orderQty).toBe(autoCement);
  });

  it('keeps added lines on the first split item only', () => {
    const parts = splitScheduleByMark('masonry', withAdj({ locks: [], extras: [{ id: 'x', priceId: 'cement_portland_40kg', qty: 3 }] }), 'Walls');
    expect(parts).toHaveLength(2);
    expect('adjust' in (parts[0].inputs as object)).toBe(true);
    expect('adjust' in (parts[1].inputs as object)).toBe(false);
  });
});
