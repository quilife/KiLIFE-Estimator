import type {
  EquipmentLine,
  LaborLine,
  MaterialLine,
  PriceItem,
  SteelGrade,
  TakeoffResult,
} from '../types/estimator';
import { formatRebarPriceName } from '../data/phPriceBook';

export interface CalcContext {
  priceMap: Record<string, PriceItem>;
  laborRegionMultiplier: number;
  /** When mode === 'private' and laborMode === 'pct_of_material' */
  laborPctOverride?: number | null;
  /** Active project steel grade (from Cutting List settings) for consistent rebar labels */
  steelGrade?: SteelGrade;
}

export const WHOLE_UNITS = new Set(['bag', 'pc', 'sheet', 'pack', 'gal', 'roll', 'tube', 'pail']);

export function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function pos(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function ceilClean(n: number): number {
  return Math.ceil(Math.round(n * 1e6) / 1e6);
}

export function formatMarksSummary(marks: string[]): string {
  const clean = marks.map((m) => m.trim()).filter(Boolean);
  if (clean.length === 0) return '';
  if (clean.length <= 5) return clean.join(', ');
  return `${clean.slice(0, 4).join(', ')} +${clean.length - 4}`;
}

export function makeMaterial(
  ctx: CalcContext,
  priceId: string,
  rawQty: number,
  note?: string
): MaterialLine {
  const safePriceId = String(priceId ?? '');
  const item = ctx.priceMap[safePriceId];
  const qty = pos(rawQty);
  const unit = item?.unit ?? 'unit';
  const unitPrice = item?.unitPrice ?? 0;
  const orderQty = qty === 0 ? 0 : WHOLE_UNITS.has(unit) ? ceilClean(qty) : r2(qty);
  const baseName = item?.name ?? safePriceId;
  const name = safePriceId.startsWith('rebar_')
    ? formatRebarPriceName(baseName, ctx.steelGrade)
    : baseName;
  return {
    priceId: safePriceId,
    name,
    unit,
    rawQty: r2(qty),
    orderQty,
    unitPrice,
    total: r2(orderQty * unitPrice),
    note,
  };
}

export function makeLabor(
  ctx: CalcContext,
  priceId: string,
  qty: number,
  note?: string
): LaborLine {
  const item = ctx.priceMap[priceId];
  const cleanQty = r2(pos(qty));
  const baseRate = item?.unitPrice ?? 0;
  const rate = r2(baseRate * ctx.laborRegionMultiplier);
  return {
    priceId,
    role: item?.name ?? priceId,
    unit: item?.unit ?? 'unit',
    qty: cleanQty,
    rate,
    total: r2(cleanQty * rate),
    note,
  };
}

export function makeEquipment(
  ctx: CalcContext,
  priceId: string,
  qty: number,
  note?: string
): EquipmentLine {
  const item = ctx.priceMap[priceId];
  const cleanQty = r2(pos(qty));
  const rate = item?.unitPrice ?? 0;
  return {
    priceId,
    name: item?.name ?? priceId,
    unit: item?.unit ?? 'unit',
    qty: cleanQty,
    rate,
    total: r2(cleanQty * rate),
    note,
  };
}

export function finalizeTakeoff(
  base: Omit<
    TakeoffResult,
    'materialCost' | 'laborCost' | 'equipmentCost' | 'directCost' | 'unitDirectCost'
  >,
  ctx: CalcContext
): TakeoffResult {
  const materialCost = r2(base.materials.reduce((sum, m) => sum + m.total, 0));
  let labor = base.labor;

  if (
    ctx.laborPctOverride != null &&
    ctx.laborPctOverride > 0 &&
    materialCost > 0
  ) {
    const pctLabor = r2(materialCost * (ctx.laborPctOverride / 100));
    labor = [
      {
        priceId: 'labor_pakyaw_pct',
        role: `Labor Allowance (${ctx.laborPctOverride}% of Material Cost)`,
        unit: 'lot',
        qty: 1,
        rate: pctLabor,
        total: pctLabor,
        note: 'Private Contractor % of material cost basis',
      },
    ];
  }

  const laborCost = r2(labor.reduce((sum, l) => sum + l.total, 0));
  const equipmentCost = r2(base.equipment.reduce((sum, e) => sum + e.total, 0));
  const directCost = r2(materialCost + laborCost + equipmentCost);
  const unitDirectCost = base.primaryQty > 0 ? r2(directCost / base.primaryQty) : 0;

  return {
    ...base,
    labor,
    materialCost,
    laborCost,
    equipmentCost,
    directCost,
    unitDirectCost,
  };
}
