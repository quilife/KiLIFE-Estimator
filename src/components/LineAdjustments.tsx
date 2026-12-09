import React, { useMemo, useState } from 'react';
import { BookmarkPlus, ChevronDown, Lock, Plus, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { evalFormula, takeoffVariables } from '../engine/adjustments';
import type {
  AnyTradeInputs,
  AssemblyTemplate,
  ExtraLine,
  LineLock,
  PriceItem,
  TakeoffAdjustments,
  TakeoffResult,
  TradeId,
} from '../types/estimator';
import { formatQty } from '../utils/formatters';

/* ---------- Saved templates ("My assemblies") ---------- */

const TEMPLATE_KEY = 'kilife.v2.assemblies';
const SCHEDULE_KEYS = new Set(['entries', 'openings']);

function loadTemplates(): AssemblyTemplate[] {
  try {
    const raw = window.localStorage.getItem(TEMPLATE_KEY);
    const list = raw ? (JSON.parse(raw) as AssemblyTemplate[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveTemplates(list: AssemblyTemplate[]): boolean {
  try {
    window.localStorage.setItem(TEMPLATE_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export function settingsOf(inputs: AnyTradeInputs): Record<string, unknown> {
  return Object.fromEntries(Object.entries(inputs as object).filter(([k]) => !SCHEDULE_KEYS.has(k)));
}

export const TemplatesBar: React.FC<{
  tradeId: TradeId;
  tradeName: string;
  inputs: AnyTradeInputs;
  onChange: (next: AnyTradeInputs) => void;
}> = ({ tradeId, tradeName, inputs, onChange }) => {
  const [all, setAll] = useState<AssemblyTemplate[]>(() => loadTemplates());
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  const mine = all.filter((t) => t.tradeId === tradeId);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(''), 2200);
  };

  const save = () => {
    const clean = name.trim();
    if (!clean) return;
    const existing = mine.find((t) => t.name.toLowerCase() === clean.toLowerCase());
    const entry: AssemblyTemplate = {
      id: existing?.id ?? `tpl_${Date.now().toString(36)}`,
      name: clean,
      tradeId,
      settings: settingsOf(inputs),
      savedAt: Date.now(),
    };
    const next = existing ? all.map((t) => (t.id === existing.id ? entry : t)) : [...all, entry];
    setAll(next);
    flash(saveTemplates(next) ? (existing ? `Updated "${clean}"` : `Saved "${clean}"`) : 'Could not save — browser storage is blocked');
    setNaming(false);
    setName('');
  };

  const apply = (id: string) => {
    const t = mine.find((x) => x.id === id);
    if (!t) return;
    onChange({ ...(inputs as object), ...t.settings } as unknown as AnyTradeInputs);
    flash(`Applied "${t.name}" — your rows were kept`);
  };

  const remove = (id: string) => {
    const next = all.filter((t) => t.id !== id);
    setAll(next);
    saveTemplates(next);
  };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-black/[0.08] px-3 py-2.5">
      <span className="text-[13px] font-medium text-[#1D1D1F]">Templates</span>
      {mine.length > 0 ? (
        <select
          value=""
          onChange={(e) => e.target.value && apply(e.target.value)}
          className="apple-input min-w-0 rounded-lg px-2.5 py-1.5 text-xs"
          aria-label={`Apply a saved ${tradeName} template`}
        >
          <option value="">Apply a saved setup…</option>
          {mine.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      ) : (
        <span className="text-xs text-[#86868B]">Save this calculator's settings to reuse them</span>
      )}
      {naming ? (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder='e.g. Exterior wall 6" painted'
            className="apple-input w-52 rounded-lg px-2.5 py-1.5 text-xs"
            aria-label="Template name"
          />
          <button type="submit" className="btn-press rounded-lg bg-[#1D1D1F] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40" disabled={!name.trim()}>
            Save
          </button>
          <button type="button" onClick={() => setNaming(false)} className="btn-press rounded-lg px-2 py-1.5 text-xs text-[#6E6E73]">
            Cancel
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setNaming(true)}
          className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#1D1D1F] hover:bg-black/[0.03]"
        >
          <BookmarkPlus className="h-3.5 w-3.5" /> Save as template
        </button>
      )}
      {mine.length > 0 && !naming && (
        <details className="relative">
          <summary className="cursor-pointer list-none text-xs text-[#6E6E73] hover:text-[#1D1D1F]">Manage</summary>
          <div className="absolute right-0 z-20 mt-1 w-64 rounded-xl border border-black/10 bg-white p-1.5 shadow-lg">
            {mine.map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-black/[0.03]">
                <span className="truncate">{t.name}</span>
                <button type="button" onClick={() => remove(t.id)} className="btn-press rounded p-1 text-[#86868B] hover:text-[#D70015]" aria-label={`Delete ${t.name}`}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </details>
      )}
      {msg && <span className="text-xs text-[#1D8348]" role="status">{msg}</span>}
    </div>
  );
};

/* ---------- Adjust lines: lock, remove, add ---------- */

type Kind = LineLock['kind'];
interface RowLine {
  kind: Kind;
  priceId: string;
  name: string;
  qty: number;
  unit: string;
}

function parseManual(text: string): Pick<LineLock, 'qty' | 'formula'> | null {
  const t = text.trim();
  if (!t) return null;
  if (t.startsWith('=')) return { formula: t };
  const n = Number(t.replace(/,/g, ''));
  return Number.isFinite(n) && n >= 0 ? { qty: n } : { formula: `=${t}` };
}

export const LineAdjustments: React.FC<{
  inputs: AnyTradeInputs;
  onChange: (next: AnyTradeInputs) => void;
  rawTakeoff: TakeoffResult;
  priceBook: PriceItem[];
}> = ({ inputs, onChange, rawTakeoff, priceBook }) => {
  const adj: TakeoffAdjustments = (inputs as { adjust?: TakeoffAdjustments }).adjust ?? { locks: [], extras: [] };
  const changes = adj.locks.length + adj.extras.length;
  const [open, setOpen] = useState(changes > 0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const vars = useMemo(() => takeoffVariables(rawTakeoff), [rawTakeoff]);
  const priceById = useMemo(() => new Map(priceBook.map((p) => [p.id, p])), [priceBook]);

  const setAdj = (next: TakeoffAdjustments) => {
    const empty = next.locks.length === 0 && next.extras.length === 0;
    const base = { ...(inputs as object) } as Record<string, unknown>;
    if (empty) delete base.adjust;
    else base.adjust = next;
    onChange(base as unknown as AnyTradeInputs);
  };

  const rows: RowLine[] = [
    ...rawTakeoff.materials.map((m) => ({ kind: 'material' as Kind, priceId: m.priceId, name: m.name, qty: m.orderQty, unit: m.unit })),
    ...rawTakeoff.labor.filter((l) => l.priceId !== 'labor_pakyaw_pct').map((l) => ({ kind: 'labor' as Kind, priceId: l.priceId, name: l.role, qty: l.qty, unit: l.unit })),
    ...rawTakeoff.equipment.map((e) => ({ kind: 'equipment' as Kind, priceId: e.priceId, name: e.name, qty: e.qty, unit: e.unit })),
  ];
  const keyOf = (r: { kind: Kind; priceId: string }) => `${r.kind}:${r.priceId}`;
  const lockOf = (r: RowLine) => adj.locks.find((l) => l.kind === r.kind && l.priceId === r.priceId);

  const upsertLock = (r: RowLine, patch: Partial<LineLock> | null) => {
    const others = adj.locks.filter((l) => !(l.kind === r.kind && l.priceId === r.priceId));
    setAdj({ ...adj, locks: patch ? [...others, { priceId: r.priceId, kind: r.kind, ...patch }] : others });
  };

  const commitDraft = (r: RowLine) => {
    const k = keyOf(r);
    if (!(k in drafts)) return;
    const parsed = parseManual(drafts[k]);
    upsertLock(r, parsed);
    setDrafts(({ [k]: _drop, ...rest }) => rest);
  };

  const preview = (text: string): string => {
    const p = parseManual(text);
    if (!p?.formula) return '';
    try {
      return `= ${formatQty(Math.round(evalFormula(p.formula, vars) * 100) / 100)}`;
    } catch (e) {
      return e instanceof Error ? e.message : 'Bad formula';
    }
  };

  const patchExtra = (id: string, p: Partial<ExtraLine>) => setAdj({ ...adj, extras: adj.extras.map((x) => (x.id === id ? { ...x, ...p } : x)) });
  const addExtra = () => {
    const first = priceBook.find((p) => p.category === 'custom') ?? priceBook[0];
    if (!first) return;
    setAdj({ ...adj, extras: [...adj.extras, { id: `x_${Date.now().toString(36)}`, priceId: first.id, qty: 1 }] });
    setOpen(true);
  };

  return (
    <div className="rounded-xl border border-black/[0.08]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
        aria-expanded={open}
      >
        <span>
          <span className="text-[13px] font-medium text-[#1D1D1F]">Adjust lines</span>
          <span className="ml-2 text-xs text-[#86868B]">
            {changes > 0 ? `${adj.locks.length} locked or removed · ${adj.extras.length} added` : 'Override a quantity, remove a line or add one from the Price Book'}
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-[#86868B] transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="space-y-3 border-t border-black/[0.06] px-3 pb-3 pt-2.5">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-[12px]">
              <thead className="text-left text-[11px] text-[#6E6E73]">
                <tr>
                  <th className="py-1.5 pr-2 font-medium">Line</th>
                  <th className="px-2 py-1.5 text-right font-medium">Automatic</th>
                  <th className="px-2 py-1.5 font-medium">Your quantity or formula</th>
                  <th className="w-16" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const lock = lockOf(r);
                  const k = keyOf(r);
                  const isRebar = r.kind === 'material' && r.priceId.startsWith('rebar_');
                  const text = k in drafts ? drafts[k] : lock?.formula ?? (lock?.qty != null ? String(lock.qty) : '');
                  const hint = preview(text);
                  return (
                    <tr key={k} className={`border-t border-black/[0.05] ${lock?.removed ? 'opacity-45' : ''}`}>
                      <td className="py-1.5 pr-2">
                        <span className={`text-[#1D1D1F] ${lock?.removed ? 'line-through' : ''}`}>{r.name}</span>
                        <span className="ml-1.5 text-[11px] text-[#86868B]">{r.kind}</span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono-num text-[#6E6E73]">
                        {formatQty(r.qty)} {r.unit}
                      </td>
                      <td className="px-2 py-1.5">
                        {isRebar ? (
                          <span className="text-[11px] text-[#86868B]">Set by the Cutting List</span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <div className="relative">
                              <input
                                value={text}
                                disabled={lock?.removed}
                                onChange={(e) => setDrafts((d) => ({ ...d, [k]: e.target.value }))}
                                onBlur={() => commitDraft(r)}
                                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                                placeholder="Auto"
                                className={`apple-input w-40 rounded-md py-1 pl-6 pr-2 font-mono text-xs ${lock && !lock.removed ? 'border-[#0071E3]/40' : ''}`}
                                aria-label={`Manual quantity for ${r.name}`}
                              />
                              {lock && !lock.removed && <Lock className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#0071E3]" />}
                            </div>
                            {hint && <span className="whitespace-nowrap text-[11px] text-[#6E6E73]">{hint}</span>}
                          </div>
                        )}
                      </td>
                      <td className="py-1.5 text-right">
                        {lock ? (
                          <button type="button" onClick={() => upsertLock(r, null)} className="btn-press inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-[#0071E3]" title="Back to automatic">
                            <Undo2 className="h-3.5 w-3.5" /> Auto
                          </button>
                        ) : (
                          !isRebar && (
                            <button type="button" onClick={() => upsertLock(r, { removed: true })} className="btn-press rounded p-1 text-[#86868B] hover:text-[#D70015]" title="Remove this line" aria-label={`Remove ${r.name}`}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="space-y-2">
            {adj.extras.map((x) => {
              const item = priceById.get(x.priceId);
              const qtyText = x.formula ?? String(x.qty);
              const hint = preview(qtyText);
              return (
                <div key={x.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-black/[0.02] px-2.5 py-2">
                  <select
                    value={x.priceId}
                    onChange={(e) => patchExtra(x.id, { priceId: e.target.value })}
                    className="apple-input min-w-0 max-w-[260px] rounded-md px-2 py-1 text-xs"
                    aria-label="Price Book item"
                  >
                    {priceBook.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.unit})
                      </option>
                    ))}
                  </select>
                  <input
                    value={qtyText}
                    onChange={(e) => {
                      const p = parseManual(e.target.value);
                      patchExtra(x.id, p?.formula ? { formula: e.target.value, qty: x.qty } : { formula: undefined, qty: p?.qty ?? 0 });
                    }}
                    className="apple-input w-36 rounded-md px-2 py-1 font-mono text-xs"
                    aria-label="Quantity or formula"
                  />
                  <span className="text-[11px] text-[#86868B]">{item?.unit}</span>
                  {hint && <span className="text-[11px] text-[#6E6E73]">{hint}</span>}
                  <input
                    value={x.note ?? ''}
                    onChange={(e) => patchExtra(x.id, { note: e.target.value })}
                    placeholder="Note"
                    className="apple-input min-w-0 flex-1 rounded-md px-2 py-1 text-xs"
                    aria-label="Note"
                  />
                  <button type="button" onClick={() => setAdj({ ...adj, extras: adj.extras.filter((y) => y.id !== x.id) })} className="btn-press rounded p-1 text-[#86868B] hover:text-[#D70015]" aria-label="Remove added line">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={addExtra}
                className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#1D1D1F] hover:bg-black/[0.03]"
              >
                <Plus className="h-3.5 w-3.5" /> Add a Price Book line
              </button>
              {changes > 0 && (
                <button type="button" onClick={() => setAdj({ locks: [], extras: [] })} className="btn-press inline-flex items-center gap-1 text-xs text-[#6E6E73] hover:text-[#1D1D1F]">
                  <RotateCcw className="h-3.5 w-3.5" /> Reset all to automatic
                </button>
              )}
            </div>
          </div>

          <p className="text-[11px] leading-relaxed text-[#86868B]">
            Type a number to fix a quantity, or start with = for a formula that follows the takeoff. You can use{' '}
            {Object.entries(vars).map(([k, v], i) => (
              <React.Fragment key={k}>
                {i > 0 && ', '}
                <code className="rounded bg-black/[0.05] px-1 text-[#424245]">{k}</code>
                <span className="text-[#AEAEB2]"> ({formatQty(v)})</span>
              </React.Fragment>
            ))}
            , numbers, + − × ÷, brackets, ceil(), round(), min() and max(). Example: <code className="rounded bg-black/[0.05] px-1">= paint * 0.05</code>
          </p>
        </div>
      )}
    </div>
  );
};
