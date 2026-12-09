import { describe, expect, it } from 'vitest';
import { DEFAULT_PH_PRICE_BOOK } from '../data/phPriceBook';
import { TRADES_BY_ID } from '../data/tradesMeta';
import type { PriceItem, RoomEntry, RoomFinishesInputs } from '../types/estimator';
import { calcRoomFinishes, calculateTrade, roomQuantities, splitScheduleByMark, type CalcContext } from './csaCalculators';

const priceMap: Record<string, PriceItem> = Object.fromEntries(DEFAULT_PH_PRICE_BOOK.map((p) => [p.id, p]));
const ctx: CalcContext = { priceMap, laborRegionMultiplier: 1, steelGrade: 'grade40' };

const bedroom: RoomEntry = {
  id: 'b', mark: 'R2', label: 'Bedroom', length: 4, width: 3.5, areaOverride: 0, perimeterOverride: 0, height: 2.7, count: 1,
  doors: 1, doorWidth: 0.8, doorHeight: 2.1, windowArea: 1.44, floor: 'tile', floorTile: '60x60', walls: 'paint', wallTile: '30x60',
  wallTileHeight: 1.5, ceiling: 'gypsum', ceilingPaint: true, skirting: 'tile', cornice: true, waterproofing: false,
};
const tb: RoomEntry = { ...bedroom, id: 't', mark: 'R3', label: 'T&B', length: 2, width: 1.5, height: 2.4, doorWidth: 0.7, windowArea: 0.24, floorTile: '30x30', walls: 'tile_full', ceiling: 'fiber_cement', skirting: 'none', cornice: false, waterproofing: true };

describe('Room Builder quantities', () => {
  it('works out a painted bedroom', () => {
    const q = roomQuantities(bedroom);
    expect(q.floorArea).toBeCloseTo(14, 5);
    expect(q.perimeter).toBeCloseTo(15, 5);
    // 15 × 2.7 = 40.5 − door 1.68 − window 1.44 = 37.38
    expect(q.wallNet).toBeCloseTo(37.38, 2);
    expect(q.paintArea).toBeCloseTo(37.38, 2);
    expect(q.skirting).toBeCloseTo(14.2, 2);
    expect(q.cornice).toBeCloseTo(15, 2);
    expect(q.wallTileArea).toBe(0);
  });

  it('tiles a toilet full height with waterproofing and no skirting or paint', () => {
    const q = roomQuantities(tb);
    // 7 × 2.4 = 16.8 − 1.47 − 0.24 = 15.09
    expect(q.wallTileArea).toBeCloseTo(15.09, 2);
    expect(q.paintArea).toBe(0);
    expect(q.skirting).toBe(0);
    // 3 + (7 − 0.7) × 0.3 = 4.89
    expect(q.waterproofArea).toBeCloseTo(4.89, 2);
  });

  it('splits tiles below a height and paint above', () => {
    const q = roomQuantities({ ...bedroom, walls: 'tile_partial', wallTileHeight: 1.5 });
    // 15 × 1.5 − 0.8 × 1.5 = 21.3
    expect(q.wallTileArea).toBeCloseTo(21.3, 2);
    expect(q.paintArea).toBeCloseTo(37.38 - 21.3, 2);
  });
});

describe('Room Builder takeoff', () => {
  const inputs: RoomFinishesInputs = { paintSystem: 'interior_latex', skimcoat: true, tileWastePct: 10, toppingMm: 25, entries: [bedroom, tb] };

  it('produces floor, wall, ceiling, skirting, cornice and waterproofing lines', () => {
    const t = calcRoomFinishes(inputs, ctx);
    expect(t.primaryQty).toBeCloseTo(17, 2);
    const ids = t.materials.map((m) => m.priceId);
    expect(ids).toEqual(expect.arrayContaining(['tile_60x60_pc', 'tile_30x30_pc', 'tile_30x60_pc', 'skirting_tile_lm', 'cornice_lm', 'waterproofing_cementitious_20kg']));
    expect(t.materials.every((m) => m.unitPrice > 0)).toBe(true);
    expect(t.directCost).toBeGreaterThan(0);
    expect(t.marksSummary).toBe('R2, R3');
  });

  it('is registered as a calculator and splits per room', () => {
    expect(TRADES_BY_ID.room_finishes.shortName).toBe('Room Builder');
    expect(calculateTrade('room_finishes', TRADES_BY_ID.room_finishes.defaultInputs, ctx).directCost).toBeGreaterThan(0);
    expect(splitScheduleByMark('room_finishes', inputs, 'Rooms').map((p) => p.mark)).toEqual(['R2', 'R3']);
  });
});
