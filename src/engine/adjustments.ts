/**
 * KiLIFE V2 — manual control over automatic takeoffs:
 * lock a line's quantity (number or formula), remove a line, or add extra Price Book lines.
 */
import { resolvePriceCostKind } from '../data/phPriceBook';
import type {
  AnyTradeInputs,
  EquipmentLine,
  LaborLine,
  MaterialLine,
  TakeoffAdjustments,
  TakeoffResult,
} from '../types/estimator';
import { type CalcContext, finalizeTakeoff, makeEquipment, makeLabor, makeMaterial, pos, r2 } from './calcHelpers';

export function getAdjustments(inputs: AnyTradeInputs): TakeoffAdjustments | undefined {
  const adj = (inputs as { adjust?: TakeoffAdjustments }).adjust;
  if (!adj || (!adj.locks?.length && !adj.extras?.length)) return undefined;
  return { locks: adj.locks ?? [], extras: adj.extras ?? [] };
}

/** Turn a mark or label into a formula variable name: "Wall tiles" → wall_tiles, "W1" → w1 */
export function varName(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'x';
}

/** Variables a formula can use: qty (main quantity), cost, plus one per mark / breakdown line */
export function takeoffVariables(t: TakeoffResult): Record<string, number> {
  const vars: Record<string, number> = { qty: t.primaryQty };
  for (const m of t.markBreakdown) {
    const k = varName(m.mark);
    vars[k] = r2((vars[k] ?? 0) + m.qty);
  }
  return vars;
}

/**
 * Safe arithmetic: numbers, variables, + - * / ( ), and min/max/ceil/floor/round.
 * Never uses eval. Throws a plain-language error on bad input.
 */
export function evalFormula(src: string, vars: Record<string, number>): number {
  const text = src.trim().replace(/^=/, '');
  let i = 0;
  const peek = () => text[i];
  const skip = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  const fail = (msg: string): never => {
    throw new Error(msg);
  };
  const FN: Record<string, (...a: number[]) => number> = {
    min: Math.min,
    max: Math.max,
    ceil: Math.ceil,
    floor: Math.floor,
    round: (x) => Math.round(x * 100) / 100,
  };
  const expr = (): number => {
    let v = term();
    for (skip(); peek() === '+' || peek() === '-'; skip()) {
      const op = text[i++];
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const term = (): number => {
    let v = factor();
    for (skip(); peek() === '*' || peek() === '/' || peek() === '×'; skip()) {
      const op = text[i++];
      const r = factor();
      if (op === '/' && r === 0) fail('Division by zero');
      v = op === '/' ? v / r : v * r;
    }
    return v;
  };
  const factor = (): number => {
    skip();
    const c = peek();
    if (c === '-') {
      i++;
      return -factor();
    }
    if (c === '(') {
      i++;
      const v = expr();
      skip();
      if (peek() !== ')') fail('Missing closing bracket');
      i++;
      return v;
    }
    const num = /^\d+(\.\d+)?|^\.\d+/.exec(text.slice(i));
    if (num) {
      i += num[0].length;
      return Number(num[0]);
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
    if (id) {
      i += id[0].length;
      const name = id[0].toLowerCase();
      skip();
      if (peek() === '(' && FN[name]) {
        i++;
        const args = [expr()];
        for (skip(); peek() === ','; skip()) {
          i++;
          args.push(expr());
        }
        if (peek() !== ')') fail('Missing closing bracket');
        i++;
        return FN[name](...args);
      }
      if (!(name in vars)) fail(`Unknown name "${id[0]}"`);
      return vars[name];
    }
    return fail(c === undefined ? 'Formula ends too early' : `Unexpected "${c}"`);
  };
  if (!text.trim()) fail('Empty formula');
  const v = expr();
  skip();
  if (i < text.length) fail(`Unexpected "${text[i]}"`);
  if (!Number.isFinite(v)) fail('Result is not a number');
  return Math.max(0, v);
}

function qtyFrom(lock: { qty?: number; formula?: string }, vars: Record<string, number>, fallback: number) {
  if (lock.formula?.trim()) {
    try {
      return { qty: evalFormula(lock.formula, vars), error: '' };
    } catch (e) {
      return { qty: fallback, error: e instanceof Error ? e.message : 'Bad formula' };
    }
  }
  return { qty: lock.qty != null ? pos(lock.qty) : fallback, error: '' };
}

/** Applies locks / removals / extra lines, then recomputes costs. Rebar lines stay with the Cutting List. */
export function applyAdjustments(t: TakeoffResult, adj: TakeoffAdjustments, ctx: CalcContext): TakeoffResult {
  const vars = takeoffVariables(t);
  const notes: string[] = [];
  const lockFor = (kind: string, id: string) => adj.locks.find((l) => l.kind === kind && l.priceId === id);

  const materials: MaterialLine[] = [];
  for (const m of t.materials) {
    const lock = lockFor('material', m.priceId);
    if (!lock || m.priceId.startsWith('rebar_')) {
      materials.push(m);
      continue;
    }
    if (lock.removed) {
      notes.push(`Removed: ${m.name}`);
      continue;
    }
    const { qty, error } = qtyFrom(lock, vars, m.orderQty);
    const line = makeMaterial(ctx, m.priceId, qty, `Manual${lock.formula ? ` (${lock.formula.trim()})` : ''}${error ? ` — formula error: ${error}` : ''}`);
    materials.push({ ...line, name: m.name });
    notes.push(`Locked: ${m.name} = ${line.orderQty} ${line.unit}${error ? ` (formula error: ${error}, kept automatic)` : ''}`);
  }

  const labor: LaborLine[] = [];
  for (const l of t.labor) {
    const lock = lockFor('labor', l.priceId);
    if (!lock) {
      labor.push(l);
      continue;
    }
    if (lock.removed) {
      notes.push(`Removed: ${l.role}`);
      continue;
    }
    const { qty } = qtyFrom(lock, vars, l.qty);
    labor.push({ ...l, qty: r2(qty), total: r2(r2(qty) * l.rate), note: 'Manual' });
  }

  const equipment: EquipmentLine[] = [];
  for (const e of t.equipment) {
    const lock = lockFor('equipment', e.priceId);
    if (!lock) {
      equipment.push(e);
      continue;
    }
    if (lock.removed) continue;
    const { qty } = qtyFrom(lock, vars, e.qty);
    equipment.push({ ...e, qty: r2(qty), total: r2(r2(qty) * e.rate), note: 'Manual' });
  }

  for (const x of adj.extras) {
    const item = ctx.priceMap[x.priceId];
    if (!item) continue;
    const { qty, error } = qtyFrom(x, vars, pos(x.qty));
    const note = [x.note?.trim(), x.formula?.trim() ? `(${x.formula.trim()})` : '', 'Added line', error ? `formula error: ${error}` : ''].filter(Boolean).join(' • ');
    const kind = resolvePriceCostKind(item);
    if (kind === 'labor') labor.push(makeLabor(ctx, x.priceId, qty, note));
    else if (kind === 'equipment') equipment.push(makeEquipment(ctx, x.priceId, qty, note));
    else materials.push(makeMaterial(ctx, x.priceId, qty, note));
  }
  if (adj.extras.length) notes.push(`${adj.extras.length} added line${adj.extras.length > 1 ? 's' : ''}`);

  const { materialCost: _m, laborCost: _l, equipmentCost: _e, directCost: _d, unitDirectCost: _u, ...base } = t;
  return finalizeTakeoff(
    {
      ...base,
      materials,
      labor,
      equipment,
      formulaNotes: notes.length ? [...t.formulaNotes, `Manual adjustments: ${notes.join('; ')}.`] : t.formulaNotes,
    },
    ctx
  );
}
