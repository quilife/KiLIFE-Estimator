import React, { useMemo, useState } from 'react';
import { Copy, Link2, Plus, Search, Trash2, X } from 'lucide-react';
import {
  PRICE_CATEGORY_LABELS,
  resolvePriceCostKind,
} from '../data/phPriceBook';
import { ALL_DIVISIONS, DIVISION_META, makeEntryId, nextAutoMark } from '../data/tradesMeta';
import { getCustomBoqEntries } from '../engine/csaCalculators';
import type {
  CSADivision,
  CustomBoqInputs,
  CustomBoqLineEntry,
  PriceCategory,
  PriceCostKind,
  PriceItem,
} from '../types/estimator';
import { formatPHP } from '../utils/formatters';

interface CustomBoqFormProps {
  inputs: CustomBoqInputs;
  onChange: (next: CustomBoqInputs) => void;
  priceBook: PriceItem[];
  laborRegionMultiplier: number;
  onAddCustomPriceItem?: (item: Omit<PriceItem, 'id' | 'isCustom'>) => PriceItem;
}

const COMMON_UNITS = ['pc', 'set', 'lot', 'm²', 'l.m.', 'm³', 'kg', 'bag', 'sheet', 'gal', 'roll', 'day', 'hr'];

const COST_BADGE: Record<PriceCostKind, { label: string; cls: string }> = {
  material: { label: 'Material', cls: 'bg-[#EEF5FF] text-[#005CC5]' },
  labor: { label: 'Labor', cls: 'bg-[#FFF4EB] text-[#B85000]' },
  equipment: { label: 'Equipment', cls: 'bg-[#EDF9F1] text-[#1D8348]' },
};

const ORDERED_CATEGORIES: PriceCategory[] = [
  'custom',
  'cement_aggregates',
  'steel_rebar',
  'masonry',
  'formworks_lumber',
  'tiles_finishes',
  'paint',
  'ceiling_drywall',
  'roofing',
  'road_infra',
  'labor',
  'equipment',
];

export const CustomBoqForm: React.FC<CustomBoqFormProps> = ({
  inputs,
  onChange,
  priceBook,
  laborRegionMultiplier,
  onAddCustomPriceItem,
}) => {
  const entries = getCustomBoqEntries(inputs);
  const marks = entries.map((e) => e.mark);
  const [pickerSearch, setPickerSearch] = useState('');

  // Optional inline quick-create new custom Price Book item without leaving Calculators
  const [quickOpen, setQuickOpen] = useState(false);
  const [qName, setQName] = useState('');
  const [qSpec, setQSpec] = useState('');
  const [qCat, setQCat] = useState<PriceCategory>('custom');
  const [qKind, setQKind] = useState<PriceCostKind>('material');
  const [qUnit, setQUnit] = useState('set');
  const [qPrice, setQPrice] = useState('');
  const [qQty, setQQty] = useState('1');
  const [qErr, setQErr] = useState('');

  const priceMap = useMemo(
    () => Object.fromEntries(priceBook.map((p) => [p.id, p])),
    [priceBook]
  );

  const groupedOptions = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    const byCat = new Map<PriceCategory, PriceItem[]>();
    for (const cat of ORDERED_CATEGORIES) byCat.set(cat, []);
    for (const item of priceBook) {
      if (q) {
        const hay = `${item.name} ${item.spec} ${item.unit} ${PRICE_CATEGORY_LABELS[item.category]}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const list = byCat.get(item.category);
      if (list) list.push(item);
      else byCat.set(item.category, [item]);
    }
    return ORDERED_CATEGORIES.map((cat) => ({
      category: cat,
      label: PRICE_CATEGORY_LABELS[cat],
      items: byCat.get(cat) ?? [],
    })).filter((g) => g.items.length > 0);
  }, [priceBook, pickerSearch]);

  const set = (patch: Partial<CustomBoqInputs>) => onChange({ ...inputs, ...patch });
  const setEntries = (next: CustomBoqLineEntry[]) => set({ entries: next });

  const makeSnapshot = (item: PriceItem | undefined): Partial<CustomBoqLineEntry> =>
    item
      ? {
          fallbackName: item.name,
          fallbackUnit: item.unit,
          fallbackUnitPrice: item.unitPrice,
          fallbackCostKind: resolvePriceCostKind(item),
        }
      : {};

  const pickDefaultForKind = (kind: PriceCostKind): PriceItem | undefined => {
    // Prefer user's custom item of that cost kind first, else first built-in item of that kind
    const customMatch = priceBook.find(
      (p) => p.isCustom && resolvePriceCostKind(p) === kind
    );
    if (customMatch) return customMatch;
    return priceBook.find((p) => resolvePriceCostKind(p) === kind) ?? priceBook[0];
  };

  const appendLine = (item: PriceItem | undefined, qty = 1) => {
    if (!item) return;
    const id = makeEntryId('pb');
    setEntries([
      ...entries,
      {
        id,
        mark: nextAutoMark(marks, 'PB'),
        priceId: item.id,
        qty,
        wastePct: 0,
        note: '',
        ...makeSnapshot(item),
      },
    ]);
  };

  const handleQuickCreate = () => {
    if (!onAddCustomPriceItem) return;
    const cleanName = qName.trim();
    const cleanUnit = qUnit.trim() || 'pc';
    const parsedPrice = parseFloat(qPrice);
    const parsedQty = parseFloat(qQty);
    if (cleanName.length < 2) {
      setQErr('Enter an item name (min 2 characters).');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setQErr('Enter a valid non-negative PHP unit price.');
      return;
    }
    const created = onAddCustomPriceItem({
      name: cleanName,
      spec: qSpec.trim() || 'Custom manual Price Book entry',
      category: qCat,
      costKind: qKind,
      unit: cleanUnit,
      unitPrice: parsedPrice,
    });
    appendLine(created, Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1);
    setQName('');
    setQSpec('');
    setQPrice('');
    setQQty('1');
    setQErr('');
    setQuickOpen(false);
  };

  const multiLine = entries.length > 1;

  return (
    <div className="space-y-4">
      {/* BOQ Target Division, Pay Item Code & Optional Multi-Line Summary Unit */}
      <div className={`grid grid-cols-1 gap-3 ${multiLine ? 'sm:grid-cols-12' : 'sm:grid-cols-2'}`}>
        <label className={`flex min-w-0 flex-col gap-1 ${multiLine ? 'sm:col-span-5' : ''}`}>
          <span className="truncate text-[11px] leading-4 font-medium text-[#1D1D1F]">
            Target BOQ Division
          </span>
          <select
            value={inputs.division}
            onChange={(e) => set({ division: e.target.value as CSADivision })}
            className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
          >
            {ALL_DIVISIONS.map((div) => (
              <option key={div} value={div}>
                {DIVISION_META[div].label}
              </option>
            ))}
          </select>
        </label>

        <label className={`flex min-w-0 flex-col gap-1 ${multiLine ? 'sm:col-span-3' : ''}`}>
          <span className="truncate text-[11px] leading-4 font-medium text-[#1D1D1F]">
            DPWH / Pay Item Code
          </span>
          <input
            type="text"
            value={inputs.dpwhItemCode}
            onChange={(e) => set({ dpwhItemCode: e.target.value })}
            placeholder="e.g. Item 1010, SPL-1"
            className="apple-input h-[34px] w-full rounded-xl px-2.5 font-mono-num text-xs leading-4 font-medium"
          />
        </label>

        {multiLine && (
          <>
            <label className="flex min-w-0 flex-col gap-1 sm:col-span-2">
              <span className="truncate text-[11px] leading-4 font-medium text-[#1D1D1F]" title="Optional BOQ Pay Qty (leave 0 for 1 lot)">
                BOQ Qty (opt.)
              </span>
              <input
                type="number"
                min={0}
                step="any"
                value={inputs.primaryQtyOverride ?? 0}
                onChange={(e) => {
                  const p = parseFloat(e.target.value);
                  set({ primaryQtyOverride: Number.isFinite(p) && p >= 0 ? p : 0 });
                }}
                className="apple-input h-[34px] w-full rounded-xl px-2.5 font-mono-num text-xs leading-4 font-medium"
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1 sm:col-span-2">
              <span className="truncate text-[11px] leading-4 font-medium text-[#1D1D1F]">
                BOQ Unit
              </span>
              <input
                type="text"
                list="kilife-boq-unit-presets"
                value={inputs.primaryUnit}
                onChange={(e) => set({ primaryUnit: e.target.value })}
                placeholder="lot"
                className="apple-input h-[34px] w-full rounded-xl px-2.5 font-mono-num text-xs leading-4 font-medium"
              />
              <datalist id="kilife-boq-unit-presets">
                {COMMON_UNITS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </label>
          </>
        )}
      </div>

      {/* Live Sync Info & Quick Picker Search */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-[#EEF5FF] px-3.5 py-2.5 ring-1 ring-[#0071E3]/15">
        <div className="flex items-center gap-2 text-xs text-[#515154]">
          <Link2 className="h-3.5 w-3.5 shrink-0 text-[#0071E3]" />
          <span>
            <strong className="text-[#005CC5]">Live Price Book Link:</strong> Updating any unit rate in the Price Book recalculates this BOQ item &amp; BOM automatically.
          </span>
        </div>
        <div className="relative w-full sm:w-56">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#86868B]" />
          <input
            type="text"
            value={pickerSearch}
            onChange={(e) => setPickerSearch(e.target.value)}
            placeholder="Filter Price Book picker..."
            className="apple-input h-[30px] w-full rounded-full bg-white pl-8 pr-3 text-[11px]"
          />
        </div>
      </div>

      {/* Linked Price Book Lines */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="apple-caption text-[11px] font-semibold uppercase text-[#6E6E73]">
            Linked Price Book Lines ({entries.length})
          </span>
        </div>

        {entries.map((row, idx) => {
          const liveItem = priceMap[row.priceId];
          const costKind = liveItem
            ? resolvePriceCostKind(liveItem)
            : (row.fallbackCostKind ?? 'material');
          const unit = liveItem?.unit ?? row.fallbackUnit ?? 'unit';
          const basePrice = liveItem?.unitPrice ?? row.fallbackUnitPrice ?? 0;
          const effRate =
            costKind === 'labor' ? basePrice * laborRegionMultiplier : basePrice;
          const waste = costKind === 'material' ? Math.max(0, row.wastePct || 0) : 0;
          const effQty = Math.max(0, row.qty || 0) * (1 + waste / 100);
          const lineTotal = effQty * effRate;
          const isMissing = !liveItem;

          const patchRow = (p: Partial<CustomBoqLineEntry>) =>
            setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));

          // Ensure current priceId always remains selectable even when pickerSearch filters it out
          const currentSelectedMissingFromFilter =
            Boolean(liveItem) &&
            !groupedOptions.some((g) => g.items.some((it) => it.id === row.priceId));

          return (
            <div
              key={row.id}
              className="rounded-2xl bg-[#F7F7FA] p-3.5 ring-1 ring-black/[0.08]"
            >
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={row.mark}
                    onChange={(e) => patchRow({ mark: e.target.value })}
                    placeholder={`PB${idx + 1}`}
                    className="apple-input h-[30px] w-16 rounded-lg bg-white px-2 font-mono-num text-xs font-bold text-[#0071E3]"
                  />
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${COST_BADGE[costKind].cls}`}
                  >
                    {COST_BADGE[costKind].label}
                  </span>
                  <span className="font-mono-num text-[11px] font-medium text-[#515154]">
                    {formatPHP(effRate)}/{unit}
                  </span>
                  {isMissing && (
                    <span className="rounded-full bg-[#FFF0D1] px-2 py-0.5 text-[10px] font-semibold text-[#9A5B00]">
                      Snapshot (deleted from Price Book)
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="rounded-full bg-[#EEF5FF] px-2.5 py-0.5 font-mono-num text-[11px] font-semibold text-[#005CC5]">
                    {formatPHP(lineTotal)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const id = makeEntryId('pb');
                      setEntries([
                        ...entries,
                        { ...row, id, mark: nextAutoMark(marks, 'PB') },
                      ]);
                    }}
                    className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-black/[0.06] hover:text-[#0071E3]"
                    title="Duplicate line"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  {entries.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setEntries(entries.filter((e) => e.id !== row.id))}
                      className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-[#FF3B30]/10 hover:text-[#D70015]"
                      title="Remove line"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                <label className="flex min-w-0 flex-col gap-1 sm:col-span-6">
                  <span className="truncate text-[11px] leading-4 font-medium text-[#6E6E73]">
                    Price Book Item
                  </span>
                  <select
                    value={row.priceId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const picked = priceMap[nextId];
                      patchRow({
                        priceId: nextId,
                        ...makeSnapshot(picked),
                        wastePct:
                          picked && resolvePriceCostKind(picked) !== 'material'
                            ? 0
                            : row.wastePct,
                      });
                    }}
                    className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 text-xs leading-4 font-medium"
                  >
                    {isMissing && (
                      <option value={row.priceId}>
                        [Snapshot] {row.fallbackName || row.priceId} ({formatPHP(basePrice)}/{unit})
                      </option>
                    )}
                    {currentSelectedMissingFromFilter && liveItem && (
                      <option value={liveItem.id}>
                        {liveItem.isCustom ? '★ ' : ''}
                        {liveItem.name} — {formatPHP(liveItem.unitPrice)}/{liveItem.unit}
                      </option>
                    )}
                    {groupedOptions.map((grp) => (
                      <optgroup key={grp.category} label={grp.label}>
                        {grp.items.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.isCustom ? '★ ' : ''}
                            {it.name} — {formatPHP(it.unitPrice)}/{it.unit}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>

                <label
                  className={`flex min-w-0 flex-col gap-1 ${
                    costKind === 'material' ? 'sm:col-span-3' : 'sm:col-span-3'
                  }`}
                >
                  <span className="truncate text-[11px] leading-4 font-medium text-[#6E6E73]">
                    Quantity
                  </span>
                  <div className="relative flex items-center">
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={Number.isFinite(row.qty) ? row.qty : 0}
                      onChange={(e) => {
                        const p = parseFloat(e.target.value);
                        patchRow({ qty: Number.isFinite(p) && p >= 0 ? p : 0 });
                      }}
                      className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 pr-11 font-mono-num text-xs leading-4 font-medium"
                    />
                    <span className="pointer-events-none absolute right-2.5 text-[10.5px] font-medium text-[#86868B]">
                      {unit}
                    </span>
                  </div>
                </label>

                {costKind === 'material' ? (
                  <label className="flex min-w-0 flex-col gap-1 sm:col-span-3">
                    <span className="truncate text-[11px] leading-4 font-medium text-[#6E6E73]">
                      Waste
                    </span>
                    <div className="relative flex items-center">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={Number.isFinite(row.wastePct) ? row.wastePct : 0}
                        onChange={(e) => {
                          const p = parseFloat(e.target.value);
                          patchRow({ wastePct: Number.isFinite(p) && p >= 0 ? p : 0 });
                        }}
                        className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 pr-7 font-mono-num text-xs leading-4 font-medium"
                      />
                      <span className="pointer-events-none absolute right-2.5 text-[10.5px] font-medium text-[#86868B]">
                        %
                      </span>
                    </div>
                  </label>
                ) : (
                  <label className="flex min-w-0 flex-col gap-1 sm:col-span-3">
                    <span className="truncate text-[11px] leading-4 font-medium text-[#6E6E73]">
                      Line Note
                    </span>
                    <input
                      type="text"
                      value={row.note ?? ''}
                      onChange={(e) => patchRow({ note: e.target.value })}
                      placeholder="Optional"
                      className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 text-xs leading-4 font-medium"
                    />
                  </label>
                )}
              </div>
            </div>
          );
        })}

        {/* Add Linked Line Bar */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="mr-1 text-[11px] font-semibold text-[#6E6E73]">Add Line:</span>
          <button
            type="button"
            onClick={() => appendLine(pickDefaultForKind('material'), 1)}
            className="btn-press inline-flex items-center gap-1 rounded-full border border-dashed border-[#0071E3]/35 bg-white px-3 py-1 text-[11px] font-semibold text-[#0071E3] hover:border-[#0071E3] hover:bg-[#EEF5FF]"
          >
            <Plus className="h-3 w-3" />
            Material
          </button>
          <button
            type="button"
            onClick={() => appendLine(pickDefaultForKind('labor'), 1)}
            className="btn-press inline-flex items-center gap-1 rounded-full border border-dashed border-[#D95D08]/35 bg-white px-3 py-1 text-[11px] font-semibold text-[#B85000] hover:border-[#D95D08] hover:bg-[#FFF4EB]"
          >
            <Plus className="h-3 w-3" />
            Labor
          </button>
          <button
            type="button"
            onClick={() => appendLine(pickDefaultForKind('equipment'), 1)}
            className="btn-press inline-flex items-center gap-1 rounded-full border border-dashed border-[#1D8348]/35 bg-white px-3 py-1 text-[11px] font-semibold text-[#1D8348] hover:border-[#1D8348] hover:bg-[#EDF9F1]"
          >
            <Plus className="h-3 w-3" />
            Equipment
          </button>
          {onAddCustomPriceItem && (
            <button
              type="button"
              onClick={() => setQuickOpen((v) => !v)}
              className="btn-press inline-flex items-center gap-1 rounded-full bg-[#1D1D1F] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#3A3A3C]"
            >
              <Plus className="h-3 w-3" />
              New Price Book Item
            </button>
          )}
        </div>

        {/* Inline Quick-Create Custom Price Book Item + Auto-Link */}
        {quickOpen && onAddCustomPriceItem && (
          <div className="space-y-3 rounded-2xl border border-[#0071E3]/25 bg-[#F8FBFF] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#1D1D1F]">
                Quick-Add Item to Price Book &amp; Link Here
              </span>
              <button
                type="button"
                onClick={() => setQuickOpen(false)}
                className="btn-press rounded-full p-1 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-12">
              <label className="col-span-2 flex flex-col gap-1 sm:col-span-6">
                <span className="text-[11px] leading-4 font-medium text-[#6E6E73]">Item Name *</span>
                <input
                  type="text"
                  value={qName}
                  onChange={(e) => {
                    setQName(e.target.value);
                    if (qErr) setQErr('');
                  }}
                  placeholder="e.g. Aluminum Sliding Window 1.2×1.2m"
                  className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 text-xs leading-4 font-medium"
                />
              </label>
              <label className="flex flex-col gap-1 sm:col-span-3">
                <span className="text-[11px] leading-4 font-medium text-[#6E6E73]">Cost Bucket</span>
                <select
                  value={qKind}
                  onChange={(e) => {
                    const nextK = e.target.value as PriceCostKind;
                    setQKind(nextK);
                    if (nextK === 'labor') setQCat('labor');
                    else if (nextK === 'equipment') setQCat('equipment');
                    else setQCat('custom');
                  }}
                  className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 text-xs leading-4 font-medium"
                >
                  <option value="material">Material</option>
                  <option value="labor">Labor</option>
                  <option value="equipment">Equipment</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 sm:col-span-3">
                <span className="text-[11px] leading-4 font-medium text-[#6E6E73]">Unit</span>
                <input
                  type="text"
                  list="kilife-boq-unit-presets"
                  value={qUnit}
                  onChange={(e) => setQUnit(e.target.value)}
                  placeholder="set"
                  className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 font-mono-num text-xs leading-4 font-medium"
                />
              </label>
              <label className="flex flex-col gap-1 sm:col-span-4">
                <span className="text-[11px] leading-4 font-medium text-[#6E6E73]">
                  Unit Price (PHP) *
                </span>
                <div className="relative flex items-center">
                  <span className="pointer-events-none absolute left-2.5 text-xs text-[#86868B]">
                    ₱
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={qPrice}
                    onChange={(e) => {
                      setQPrice(e.target.value);
                      if (qErr) setQErr('');
                    }}
                    placeholder="0.00"
                    className="apple-input h-[34px] w-full rounded-xl bg-white pl-6 pr-2.5 font-mono-num text-xs leading-4 font-semibold"
                  />
                </div>
              </label>
              <label className="flex flex-col gap-1 sm:col-span-3">
                <span className="text-[11px] leading-4 font-medium text-[#6E6E73]">Qty</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={qQty}
                  onChange={(e) => setQQty(e.target.value)}
                  className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 font-mono-num text-xs leading-4 font-medium"
                />
              </label>
              <label className="col-span-2 flex flex-col gap-1 sm:col-span-5">
                <span className="text-[11px] leading-4 font-medium text-[#6E6E73]">Spec / Note</span>
                <input
                  type="text"
                  value={qSpec}
                  onChange={(e) => setQSpec(e.target.value)}
                  placeholder="Optional supplier / spec"
                  className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 text-xs leading-4 font-medium"
                />
              </label>
            </div>
            {qErr && <div className="text-xs font-medium text-[#D70015]">{qErr}</div>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickOpen(false)}
                className="btn-press rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#515154] ring-1 ring-black/[0.08]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleQuickCreate}
                className="btn-press inline-flex items-center gap-1 rounded-full bg-[#0071E3] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#0062C4]"
              >
                <Link2 className="h-3 w-3" />
                Create &amp; Add Line
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
