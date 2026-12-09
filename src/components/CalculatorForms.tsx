import React, { useEffect, useState } from 'react';
import { Copy, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { makeEntryId, nextAutoMark } from '../data/tradesMeta';
import {
  AppleChevron,
  AppleDisclosure,
  AppleSegmentedControl,
  AppleSwitch,
} from './ApplePrimitives';
import {
  calcConcreteEntryVol,
  calcFormworksEntryArea,
  calcRebarEntryStats,
  CONCRETE_TYPE_LABELS,
  DEFAULT_WALL_BUILDER,
  roomQuantities,
  wallOpeningArea,
  EARTHWORKS_TYPE_LABELS,
  FORMWORKS_TYPE_LABELS,
  getCeilingEntries,
  getConcreteEntries,
  getEarthworksEntries,
  getFormworksEntries,
  getMasonryEntries,
  getPaintingEntries,
  getRebarEntries,
  getRoofingEntries,
  getTilingEntries,
  MASONRY_WALL_LABELS,
  REBAR_TYPE_LABELS,
} from '../engine/csaCalculators';
import { getConcreteSummaryMarks } from '../engine/memberSync';
import {
  calcSlabRebarDetailing,
  calcWallFootingRebarDetailing,
  classifySlabBehavior,
  getResolvedStirrupZones,
  REBAR_LAYOUT_BADGE_LABELS,
  resolveRebarModeForElement,
} from '../engine/rebarDetailing';
import type {
  AnyTradeInputs,
  AreaScheduleEntry,
  CeilingDrywallInputs,
  ConcreteElementType,
  ConcreteEntry,
  ConcreteInputs,
  CustomBoqInputs,
  EarthworksElementType,
  EarthworksEntry,
  EarthworksInputs,
  FormworksElementType,
  FormworksEntry,
  FormworksInputs,
  MasonryEntry,
  MasonryInputs,
  MasonryWallType,
  PaintingInputs,
  PriceItem,
  RebarElementType,
  RebarEntry,
  RebarInputs,
  RoofingEntry,
  RoofingInputs,
  RoomEntry,
  RoomFinishesInputs,
  SlabDetailingStyle,
  SlabTypeMode,
  TilingInputs,
  TradeId,
  WallBuilderOptions,
  WallOpening,
} from '../types/estimator';
import { formatQty } from '../utils/formatters';
import { CustomBoqForm } from './CustomBoqForm';
import {
  FootingRebarPreviewSvg,
  RebarPreviewSvg,
  SlabRebarPreviewSvg,
  WallFootingRebarPreviewSvg,
} from './RebarPreviewSvg';
import { RoadCalculatorForms, type RoadTradeId } from './RoadCalculatorForms';
import { ZonedStirrupEditor } from './ZonedStirrupEditor';

interface CalculatorFormsProps {
  tradeId: TradeId;
  inputs: AnyTradeInputs;
  onChange: (next: AnyTradeInputs) => void;
  concreteDraft?: ConcreteInputs;
  onSyncFromConcrete?: () => void;
  priceBook?: PriceItem[];
  laborRegionMultiplier?: number;
  onAddCustomPriceItem?: (item: Omit<PriceItem, 'id' | 'isCustom'>) => PriceItem;
}

function NumField({
  label,
  value,
  onChange,
  unit,
  step = 'any',
  min = 0,
  hint,
  compact = false,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  unit?: string;
  step?: string | number;
  min?: number;
  hint?: string;
  compact?: boolean;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span
        className={`truncate text-[11px] leading-4 font-medium ${
          compact ? 'text-[#6E6E73]' : 'text-[#1D1D1F]'
        }`}
        title={label}
      >
        {label}
      </span>
      <div className="relative flex items-center">
        <input
          type="number"
          value={Number.isFinite(value) ? value : 0}
          min={min}
          step={step}
          onChange={(e) => {
            const parsed = parseFloat(e.target.value);
            if (!Number.isFinite(parsed)) {
              onChange(0);
            } else {
              onChange(min >= 0 && parsed < 0 ? 0 : parsed);
            }
          }}
          className="apple-input h-[34px] w-full rounded-xl px-2.5 pr-10 font-mono-num text-xs leading-4 font-medium"
        />
        {unit && (
          <span className="pointer-events-none absolute right-2.5 text-[10.5px] font-medium text-[#86868B]">
            {unit}
          </span>
        )}
      </div>
      {hint && <span className="text-[10.5px] leading-tight text-[#86868B]">{hint}</span>}
    </label>
  );
}

function SelectField<T extends string>({
  label,
  value,
  onChange,
  options,
  compact = false,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  compact?: boolean;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span
        className={`truncate text-[11px] leading-4 font-medium ${
          compact ? 'text-[#6E6E73]' : 'text-[#1D1D1F]'
        }`}
        title={label}
      >
        {label}
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function SegmentedButtons<T extends string | number>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-[#1D1D1F]">{label}</span>
      <AppleSegmentedControl<T>
        fullWidth
        size="sm"
        ariaLabel={label}
        value={value}
        onChange={onChange}
        options={options}
        className="flex-wrap"
      />
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div
      onClick={() => onChange(!checked)}
      className="apple-inset-group flex cursor-pointer select-none items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 transition-colors hover:bg-[#EFEFF4]"
    >
      <div>
        <div className="text-xs font-semibold text-[#1D1D1F]">{label}</div>
        <div className="text-[11px] text-[#6E6E73]">{description}</div>
      </div>
      <div onClick={(e) => e.stopPropagation()}>
        <AppleSwitch checked={checked} onChange={onChange} ariaLabel={label} />
      </div>
    </div>
  );
}

function ScheduleHeader({
  title,
  count,
  openCount,
  allOpen,
  onToggleAll,
}: {
  title: string;
  count: number;
  openCount: number;
  allOpen: boolean;
  onToggleAll: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
      <div className="flex items-center gap-2">
        <span className="apple-caption text-[11px] font-semibold text-[#6E6E73]">
          {title} ({count})
        </span>
        <span className="rounded-full bg-black/[0.055] px-2 py-0.5 font-mono-num text-[10px] font-medium text-[#6E6E73]">
          {openCount}/{count} open
        </span>
      </div>
      {count >= 1 && (
        <button
          type="button"
          onClick={onToggleAll}
          className="btn-press rounded-full bg-[#F2F2F7] px-3 py-1 text-[11px] font-semibold text-[#0071E3] hover:bg-[#EEF5FF]"
        >
          {allOpen ? 'Collapse All' : 'Expand All'}
        </button>
      )}
    </div>
  );
}

function SyncFromConcreteBanner({
  concreteDraft,
  targetLabel,
  note,
  onSync,
}: {
  concreteDraft?: ConcreteInputs;
  targetLabel: string;
  note: string;
  onSync?: () => void;
}) {
  if (!concreteDraft || !onSync) return null;
  const entries = getConcreteEntries(concreteDraft);
  if (entries.length === 0) return null;
  const marksText = getConcreteSummaryMarks(entries);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-[#EEF5FF] px-4 py-3 ring-1 ring-[#0071E3]/15">
      <div className="min-w-0">
        <div className="text-xs font-semibold text-[#005CC5]">
          Reuse Concrete Marks ({marksText})
        </div>
        <div className="text-[11px] text-[#515154]">{note}</div>
      </div>
      <button
        type="button"
        onClick={onSync}
        className="btn-press inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold border border-black/10 bg-white text-[#1D1D1F] hover:bg-black/[0.03]"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        Sync to {targetLabel}
      </button>
    </div>
  );
}

function ScheduleRowCard({
  mark,
  onChangeMark,
  typeSlot,
  collapsedSummary,
  computedLabel,
  isOpen,
  onToggleOpen,
  canDelete,
  onDuplicate,
  onDelete,
  children,
}: {
  mark: string;
  onChangeMark: (next: string) => void;
  typeSlot: React.ReactNode;
  collapsedSummary: string;
  computedLabel: string;
  isOpen: boolean;
  onToggleOpen: () => void;
  canDelete: boolean;
  onDuplicate: () => void;
  onDelete: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-2xl transition-colors duration-200 ${isOpen
          ? 'bg-[#F7F7FA] ring-1 ring-[#0071E3]/25 shadow-[0_2px_10px_rgba(0,113,227,0.05)]'
          : 'bg-white ring-1 ring-black/[0.07] hover:ring-[#0071E3]/35 hover:bg-[#FAFAFC]'
        }`}
    >
      {/* Full-Width Clickable Header Bar (never selects text accidentally, smoothly interrupts disclosure) */}
      <div
        onClick={onToggleOpen}
        role="button"
        tabIndex={0}
        aria-expanded={isOpen}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggleOpen();
          }
        }}
        className={`flex cursor-pointer select-none flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 ${isOpen ? 'border-b border-black/[0.06]' : ''
          }`}
        title={isOpen ? 'Click header to collapse mark' : 'Click to expand mark'}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <AppleChevron
            isOpen={isOpen}
            className={`h-4 w-4 ${isOpen ? 'text-[#0071E3]' : 'text-[#86868B]'}`}
          />

          {isOpen ? (
            <>
              <div
                className="flex items-center gap-1.5"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="apple-caption text-[10px] font-semibold text-[#86868B]">
                  Mark
                </span>
                <input
                  type="text"
                  value={mark}
                  onChange={(e) => onChangeMark(e.target.value)}
                  placeholder="C1"
                  className="apple-input w-20 rounded-lg px-2 py-1 font-mono text-xs font-medium text-[#1D1D1F]"
                />
              </div>
              <div onClick={(e) => e.stopPropagation()}>{typeSlot}</div>
            </>
          ) : (
            <>
              <span className="shrink-0 mark-tag">
                {mark || 'MARK'}
              </span>
              <span className="truncate text-xs text-[#6E6E73]">{collapsedSummary}</span>
            </>
          )}
        </div>

        <div
          className="flex shrink-0 items-center gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          <span
            onClick={onToggleOpen}
            className={"cursor-pointer font-mono-num text-[13px] font-medium text-[#1D1D1F]"}
          >
            {computedLabel}
          </span>
          <button
            type="button"
            onClick={onDuplicate}
            className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-black/[0.05] hover:text-[#0071E3]"
            title="Duplicate mark (auto-increments tag)"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          {canDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-[#FF3B30]/10 hover:text-[#D70015]"
              title="Remove mark"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Interruptible Critically-Damped Spring Body */}
      <AppleDisclosure isOpen={isOpen}>
        <div className="p-3.5">{children}</div>
      </AppleDisclosure>
    </div>
  );
}

function AddMarkBar({
  buttons,
}: {
  buttons: { label: string; onClick: () => void }[];
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1">
      <span className="mr-1 text-[11px] font-semibold text-[#6E6E73]">Add Mark:</span>
      {buttons.map((b) => (
        <button
          key={b.label}
          type="button"
          onClick={b.onClick}
          className="btn-press inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-3 py-1 text-[12px] font-medium text-[#1D1D1F] hover:bg-black/[0.03]"
        >
          <Plus className="h-3 w-3" />
          {b.label}
        </button>
      ))}
    </div>
  );
}

function incrementMarkOrCopy(existingMarks: string[], sourceMark: string): string {
  const m = sourceMark.trim().match(/^([A-Za-z-]+)(\d+)$/);
  if (m) {
    return nextAutoMark(existingMarks, m[1]);
  }
  return `${sourceMark || 'M'}-2`;
}

export const CalculatorForms: React.FC<CalculatorFormsProps> = ({
  tradeId,
  inputs,
  onChange,
  concreteDraft,
  onSyncFromConcrete,
  priceBook,
  laborRegionMultiplier,
  onAddCustomPriceItem,
}) => {
  // `openIds === null` -> default first row open; once toggled, explicit Set<string>
  // (can be empty when all marks are collapsed, or multiple marks open at once!).
  const [openIds, setOpenIds] = useState<Set<string> | null>(null);

  useEffect(() => {
    setOpenIds(null);
  }, [tradeId]);

  const getActiveOpenSet = (allIds: string[]): Set<string> => {
    if (openIds === null) {
      return allIds.length > 0 ? new Set([allIds[0]]) : new Set();
    }
    return new Set(allIds.filter((id) => openIds.has(id)));
  };

  const isRowOpen = (id: string, _idx: number, allIds: string[]) =>
    getActiveOpenSet(allIds).has(id);

  const toggleRow = (id: string, allIds: string[]) => {
    setOpenIds((prev) => {
      const base =
        prev === null
          ? new Set(allIds.length > 0 ? [allIds[0]] : [])
          : new Set(allIds.filter((existing) => prev.has(existing)));
      if (base.has(id)) base.delete(id);
      else base.add(id);
      return base;
    });
  };

  const getScheduleHeaderProps = (allIds: string[]) => {
    const active = getActiveOpenSet(allIds);
    const allOpen = allIds.length > 0 && active.size === allIds.length;
    return {
      count: allIds.length,
      openCount: active.size,
      allOpen,
      onToggleAll: () => setOpenIds(allOpen ? new Set() : new Set(allIds)),
    };
  };

  const focusNewRow = (id: string) => {
    setOpenIds(new Set([id]));
  };

  // Price Book / Custom BOQ Linked Item
  if (tradeId === 'custom_boq') {
    return (
      <CustomBoqForm
        inputs={inputs as CustomBoqInputs}
        onChange={onChange}
        priceBook={priceBook ?? []}
        laborRegionMultiplier={laborRegionMultiplier ?? 1}
        onAddCustomPriceItem={onAddCustomPriceItem}
      />
    );
  }

  // Horizontal Works (DPWH Vol. II Road & Civil Infrastructure)
  if (
    tradeId === 'road_general' ||
    tradeId === 'road_earthworks' ||
    tradeId === 'road_base' ||
    tradeId === 'road_pavement' ||
    tradeId === 'road_drainage' ||
    tradeId === 'road_appurtenances'
  ) {
    return (
      <RoadCalculatorForms
        tradeId={tradeId as RoadTradeId}
        inputs={inputs}
        onChange={onChange}
      />
    );
  }

  // 1. EARTHWORKS
  if (tradeId === 'earthworks') {
    const v = inputs as EarthworksInputs;
    const entries = getEarthworksEntries(v);
    const marks = entries.map((e) => e.mark);
    const set = (patch: Partial<EarthworksInputs>) => onChange({ ...v, ...patch });
    const setEntries = (nextEntries: EarthworksEntry[]) => set({ entries: nextEntries });

    const addEntry = (elementType: EarthworksElementType, prefix: string, l: number, w: number, d: number, count: number) => {
      const id = makeEntryId('ew');
      setEntries([
        ...entries,
        {
          id,
          mark: nextAutoMark(marks, prefix),
          elementType,
          length: l,
          width: w,
          depth: d,
          count,
        },
      ]);
      focusNewRow(id);
    };

    const allIds = entries.map((e) => e.id);

    return (
      <div className="space-y-4">
        <SegmentedButtons
          label="Earthworks Scope"
          value={v.workType}
          onChange={(workType) => set({ workType })}
          options={[
            { value: 'excavation', label: 'Excavation' },
            { value: 'backfill', label: 'Compacted Backfill' },
            { value: 'gravel_bedding', label: 'Gravel Bedding (G1)' },
          ]}
        />

        <div className="space-y-2.5">
          <ScheduleHeader
            title="Structure / Footing Schedule"
            {...getScheduleHeaderProps(allIds)}
          />

          {entries.map((row, idx) => {
            const vol = Math.max(0, row.length) * Math.max(0, row.width) * Math.max(0, row.depth) * Math.max(1, row.count);
            const patchRow = (p: Partial<EarthworksEntry>) =>
              setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));
            const rowOpen = isRowOpen(row.id, idx, allIds);

            return (
              <ScheduleRowCard
                key={row.id}
                mark={row.mark}
                onChangeMark={(mark) => patchRow({ mark })}
                collapsedSummary={`${EARTHWORKS_TYPE_LABELS[row.elementType]} • ${row.length}×${row.width}×${row.depth}m × ${row.count}`}
                isOpen={rowOpen}
                onToggleOpen={() => toggleRow(row.id, allIds)}
                typeSlot={
                  <select
                    value={row.elementType}
                    onChange={(e) => patchRow({ elementType: e.target.value as EarthworksElementType })}
                    className="apple-input rounded-lg px-2.5 py-1 text-xs font-medium"
                  >
                    {(Object.keys(EARTHWORKS_TYPE_LABELS) as EarthworksElementType[]).map((k) => (
                      <option key={k} value={k}>
                        {EARTHWORKS_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                }
                computedLabel={`${formatQty(Math.round(vol * 100) / 100)} m³`}
                canDelete={entries.length > 1}
                onDuplicate={() => {
                  const id = makeEntryId('ew');
                  setEntries([
                    ...entries,
                    { ...row, id, mark: incrementMarkOrCopy(marks, row.mark) },
                  ]);
                  focusNewRow(id);
                }}
                onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
              >
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <NumField compact label="Length (L)" value={row.length} onChange={(length) => patchRow({ length })} unit="m" step={0.1} />
                  <NumField compact label="Width (W)" value={row.width} onChange={(width) => patchRow({ width })} unit="m" step={0.1} />
                  <NumField compact label="Depth / t" value={row.depth} onChange={(depth) => patchRow({ depth })} unit="m" step={0.05} />
                  <NumField compact label="Count" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                </div>
              </ScheduleRowCard>
            );
          })}

          <AddMarkBar
            buttons={[
              { label: `Footing (${nextAutoMark(marks, 'F')})`, onClick: () => addEntry('footing', 'F', 1.4, 1.4, 1.4, 4) },
              { label: `Wall Footing (${nextAutoMark(marks, 'WF')})`, onClick: () => addEntry('wall_footing', 'WF', 20, 0.5, 0.6, 1) },
              { label: `Tie Beam Trench (${nextAutoMark(marks, 'TB')})`, onClick: () => addEntry('tie_beam_trench', 'TB', 25, 0.4, 0.5, 1) },
              { label: `Gravel Bed (${nextAutoMark(marks, 'GB')})`, onClick: () => addEntry('slab_bedding', 'GB', 10, 6, 0.1, 1) },
            ]}
          />
        </div>

        <div className={`grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 ${v.workType === 'gravel_bedding' ? 'sm:grid-cols-1' : 'sm:grid-cols-2'}`}>
          {v.workType !== 'gravel_bedding' && (
            <SelectField
              label="Soil Classification"
              value={v.soilType}
              onChange={(soilType) => set({ soilType })}
              options={
                v.workType === 'excavation'
                  ? [
                      { value: 'common_soil', label: 'Common Soil (+25% hauling swell)' },
                      { value: 'clay', label: 'Clay / Adobe (+30% hauling swell)' },
                      { value: 'sand_gravel', label: 'Sand & Gravel (+15% hauling swell)' },
                    ]
                  : [
                      { value: 'common_soil', label: 'Common Soil (+20% compaction shrink)' },
                      { value: 'clay', label: 'Clay / Adobe (+25% compaction shrink)' },
                      { value: 'sand_gravel', label: 'Sand & Gravel (+12% compaction shrink)' },
                    ]
              }
            />
          )}
          <NumField label="Allowance / Waste" value={v.wastePct} onChange={(wastePct) => set({ wastePct })} unit="%" step={1} />
        </div>
        <ToggleRow
          label="Include Mechanical Equipment Allowance"
          description="Adds plate compactor / mini-backhoe allowance (DPWH DUPA style)"
          checked={v.useEquipment}
          onChange={(useEquipment) => set({ useEquipment })}
        />
      </div>
    );
  }

  // 2. CONCRETE
  if (tradeId === 'concrete') {
    const v = inputs as ConcreteInputs;
    const entries = getConcreteEntries(v);
    const marks = entries.map((e) => e.mark);
    const set = (patch: Partial<ConcreteInputs>) => onChange({ ...v, ...patch });
    const setEntries = (nextEntries: ConcreteEntry[]) => set({ entries: nextEntries });

    const addConcrete = (
      elementType: ConcreteElementType,
      prefix: string,
      dims: Partial<ConcreteEntry>
    ) => {
      const id = makeEntryId('conc');
      setEntries([
        ...entries,
        {
          id,
          mark: nextAutoMark(marks, prefix),
          elementType,
          length: 3.2,
          width: 0.3,
          thickness: 0.3,
          diameter: 0.4,
          directVolume: 5,
          count: 1,
          ...dims,
        },
      ]);
      focusNewRow(id);
    };

    const allIds = entries.map((e) => e.id);

    return (
      <div className="space-y-4">
        <div className="space-y-2.5">
          <ScheduleHeader
            title="Structural Member Schedule — C1/C2, B1/B2, F1, WF1, S1"
            {...getScheduleHeaderProps(allIds)}
          />

          {entries.map((row, idx) => {
            const { vol, detail } = calcConcreteEntryVol(row);
            const patchRow = (p: Partial<ConcreteEntry>) =>
              setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));
            const rowOpen = isRowOpen(row.id, idx, allIds);

            return (
              <ScheduleRowCard
                key={row.id}
                mark={row.mark}
                onChangeMark={(mark) => patchRow({ mark })}
                collapsedSummary={`${CONCRETE_TYPE_LABELS[row.elementType]} • ${detail}`}
                isOpen={rowOpen}
                onToggleOpen={() => toggleRow(row.id, allIds)}
                typeSlot={
                  <select
                    value={row.elementType}
                    onChange={(e) => {
                      const nextEl = e.target.value as ConcreteElementType;
                      const nextPatch: Partial<ConcreteEntry> = { elementType: nextEl };
                      if (nextEl === 'wall_footing' && row.elementType !== 'wall_footing') {
                        nextPatch.length = row.length >= 4 ? row.length : 20;
                        nextPatch.width = row.width >= 0.3 && row.width <= 1.2 ? row.width : 0.45;
                        nextPatch.thickness = row.thickness >= 0.15 && row.thickness <= 0.5 ? row.thickness : 0.2;
                        nextPatch.count = 1;
                      } else if (nextEl === 'footing' && row.elementType !== 'footing') {
                        nextPatch.length = row.length >= 0.6 && row.length <= 4 ? row.length : 1.5;
                        nextPatch.width = row.width >= 0.6 && row.width <= 4 ? row.width : 1.5;
                        nextPatch.thickness = row.thickness >= 0.2 && row.thickness <= 0.8 ? row.thickness : 0.35;
                      } else if (nextEl === 'circular_column' && (!row.diameter || row.diameter <= 0)) {
                        nextPatch.diameter = 0.4;
                      } else if (nextEl === 'direct' && (!row.directVolume || row.directVolume <= 0)) {
                        nextPatch.directVolume = 5;
                      }
                      patchRow(nextPatch);
                    }}
                    className="apple-input rounded-lg px-2.5 py-1 text-xs font-medium"
                  >
                    {(Object.keys(CONCRETE_TYPE_LABELS) as ConcreteElementType[]).map((k) => (
                      <option key={k} value={k}>
                        {CONCRETE_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                }
                computedLabel={`${formatQty(Math.round(vol * 100) / 100)} m³`}
                canDelete={entries.length > 1}
                onDuplicate={() => {
                  const id = makeEntryId('conc');
                  setEntries([
                    ...entries,
                    { ...row, id, mark: incrementMarkOrCopy(marks, row.mark) },
                  ]);
                  focusNewRow(id);
                }}
                onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
              >
                {(row.elementType === 'column' || row.elementType === 'beam') && (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <NumField compact label="Width (B)" value={row.width} onChange={(width) => patchRow({ width })} unit="m" step={0.05} />
                    <NumField compact label="Depth (H)" value={row.thickness} onChange={(thickness) => patchRow({ thickness })} unit="m" step={0.05} />
                    <NumField
                      compact
                      label={row.elementType === 'column' ? 'Height (Ht)' : 'Total Span (L)'}
                      value={row.length}
                      onChange={(length) => patchRow({ length })}
                      unit="m"
                      step={0.1}
                    />
                    <NumField compact label="Count" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                  </div>
                )}

                {(row.elementType === 'footing' || row.elementType === 'wall_footing' || row.elementType === 'slab' || row.elementType === 'wall') && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <NumField
                        compact
                        label={row.elementType === 'wall_footing' ? 'Cont. Length (L)' : 'Length (L)'}
                        value={row.length}
                        onChange={(length) => patchRow({ length })}
                        unit="m"
                        step={0.1}
                      />
                      <NumField
                        compact
                        label={
                          row.elementType === 'wall'
                            ? 'Thickness (t)'
                            : row.elementType === 'wall_footing'
                              ? 'Footing Width (W)'
                              : 'Width (W)'
                        }
                        value={row.width}
                        onChange={(width) => patchRow({ width })}
                        unit="m"
                        step={0.05}
                      />
                      <NumField
                        compact
                        label={row.elementType === 'wall' ? 'Height (H)' : 'Thickness (t)'}
                        value={row.thickness}
                        onChange={(thickness) => patchRow({ thickness })}
                        unit="m"
                        step={0.01}
                      />
                      <NumField
                        compact
                        label={row.elementType === 'wall_footing' ? 'Runs' : 'Count'}
                        value={row.count}
                        onChange={(count) => patchRow({ count })}
                        unit="nos"
                        step={1}
                        min={1}
                      />
                    </div>
                    {row.elementType === 'wall_footing' && (
                      <div className="rounded-xl bg-white px-3 py-1.5 text-[11px] text-[#6E6E73] ring-1 ring-black/[0.06]">
                        Continuous strip footing running under CHB / masonry walls (<strong className="text-[#1D1D1F]">V = L × W × t</strong>). Syncing to Rebar &amp; Formworks uses continuous strip bars &amp; 2-side forms.
                      </div>
                    )}
                    {row.elementType === 'slab' && row.length > 0 && row.width > 0 && (() => {
                      const cls = classifySlabBehavior(row.length, row.width);
                      const isOneWay = cls.behavior === 'one_way';
                      const tMm = Math.round((row.thickness || 0) * 1000);
                      const thinWarn = tMm > 0 && tMm < cls.minThicknessMm;
                      return (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-[11px] ring-1 ring-black/[0.06]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${
                                isOneWay
                                  ? 'bg-[#FFF4EB] text-[#B85000] ring-[#D95D08]/25'
                                  : 'bg-[#EEF5FF] text-[#005CC5] ring-[#0071E3]/25'
                              }`}
                            >
                              {cls.label}
                            </span>
                            <span className="font-mono-num font-semibold text-[#1D1D1F]">
                              L/S = {cls.aspectRatio.toFixed(2)}
                            </span>
                            <span className="text-[#6E6E73]">
                              (m = {cls.mRatio.toFixed(2)} · {isOneWay ? '≥ 2.0 One-Way' : '< 2.0 Two-Way'})
                            </span>
                          </div>
                          <span
                            className={`font-mono-num text-[10.5px] font-medium ${
                              thinWarn ? 'text-[#B85000]' : 'text-[#6E6E73]'
                            }`}
                          >
                            NSCP ref min t ≈ {cls.minThicknessMm}mm{thinWarn ? ` (entered ${tMm}mm)` : ''}
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {row.elementType === 'circular_column' && (
                  <div className="grid grid-cols-3 gap-2.5">
                    <NumField compact label="Diameter (Ø)" value={row.diameter} onChange={(diameter) => patchRow({ diameter })} unit="m" step={0.05} />
                    <NumField compact label="Height (Ht)" value={row.length} onChange={(length) => patchRow({ length })} unit="m" step={0.1} />
                    <NumField compact label="Count" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                  </div>
                )}

                {row.elementType === 'direct' && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <NumField compact label="Net Volume" value={row.directVolume} onChange={(directVolume) => patchRow({ directVolume })} unit="m³" step={0.5} />
                    <NumField compact label="Count / Sets" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                  </div>
                )}
              </ScheduleRowCard>
            );
          })}

          <AddMarkBar
            buttons={[
              {
                label: `Column (${nextAutoMark(marks, 'C')})`,
                onClick: () => addConcrete('column', 'C', { width: 0.3, thickness: 0.3, length: 3.2, count: 4 }),
              },
              {
                label: `Beam (${nextAutoMark(marks, 'B')})`,
                onClick: () => addConcrete('beam', 'B', { width: 0.25, thickness: 0.4, length: 16, count: 1 }),
              },
              {
                label: `Isolated Ftg (${nextAutoMark(marks, 'F')})`,
                onClick: () => addConcrete('footing', 'F', { length: 1.5, width: 1.5, thickness: 0.35, count: 6 }),
              },
              {
                label: `Wall Footing (${nextAutoMark(marks, 'WF')})`,
                onClick: () => addConcrete('wall_footing', 'WF', { length: 20, width: 0.45, thickness: 0.2, count: 1 }),
              },
              {
                label: `Slab (${nextAutoMark(marks, 'S')})`,
                onClick: () => addConcrete('slab', 'S', { length: 10, width: 6, thickness: 0.125, count: 1 }),
              },
              {
                label: `RC Wall (${nextAutoMark(marks, 'RW')})`,
                onClick: () => addConcrete('wall', 'RW', { length: 10, width: 0.2, thickness: 2.8, count: 1 }),
              },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-2">
          <SelectField
            label="Concrete Mix Class (Fajardo 40 kg)"
            value={v.mixClass}
            onChange={(mixClass) => set({ mixClass })}
            options={[
              { value: 'AA', label: 'Class AA (1:1.5:3) — 4000 psi • 12 bags/m³' },
              { value: 'A', label: 'Class A (1:2:4) — 3000 psi • 9 bags/m³' },
              { value: 'B', label: 'Class B (1:2.5:5) — 2500 psi • 7.5 bags/m³' },
              { value: 'C', label: 'Class C (1:3:6) — 2000 psi • 6 bags/m³' },
            ]}
          />
          <NumField label="Spillage / Waste Factor" value={v.wastePct} onChange={(wastePct) => set({ wastePct })} unit="%" step={1} />
        </div>

        <ToggleRow
          label="Use Ready-Mix Concrete (RMC Batching Plant)"
          description="Switch from bag-mixed cement/sand/gravel to delivered RMC (m³) + pouring crew"
          checked={v.useReadyMix}
          onChange={(useReadyMix) => set({ useReadyMix })}
        />
      </div>
    );
  }

  // 3. REBAR
  if (tradeId === 'rebar') {
    const v = inputs as RebarInputs;
    const entries = getRebarEntries(v);
    const marks = entries.map((e) => e.mark);
    const set = (patch: Partial<RebarInputs>) => onChange({ ...v, ...patch });
    const setEntries = (nextEntries: RebarEntry[]) => set({ entries: nextEntries });

    const addRebarRow = (
      elementType: RebarElementType,
      prefix: string,
      mode: RebarEntry['mode'],
      patch: Partial<RebarEntry>
    ) => {
      const id = makeEntryId('rb');
      setEntries([
        ...entries,
        {
          id,
          mark: nextAutoMark(marks, prefix),
          elementType,
          mode,
          length: 10,
          width: 6,
          spacingX: 0.15,
          spacingY: 0.15,
          layers: 2,
          memberLength: 3.2,
          memberCount: 4,
          mainBarCount: 6,
          grossWidth: 0.3,
          grossDepth: 0.3,
          clearCoverMm: 40,
          coreWidth: 0.22,
          coreDepth: 0.22,
          stirrupSpacing: 0.15,
          stirrupSizeMm: 10,
          stirrupPattern: 'zoned',
          stirrupFirstOffsetMm: 50,
          stirrupZone1Count: 3,
          stirrupZone1SpacingMm: 100,
          stirrupZone2Count: 5,
          stirrupZone2SpacingMm: 150,
          stirrupRestSpacingMm: 200,
          stirrupBothEnds: true,
          clearSpansPerMember: 1,
          cutLength: 6,
          cutCount: 20,
          barSizeMm: 16,
          ...patch,
        },
      ]);
      focusNewRow(id);
    };

    const barSizeOptions = [
      { value: '10', label: '10 mm (0.617 kg/m)' },
      { value: '12', label: '12 mm (0.888 kg/m)' },
      { value: '16', label: '16 mm (1.578 kg/m)' },
      { value: '20', label: '20 mm (2.466 kg/m)' },
      { value: '25', label: '25 mm (3.854 kg/m)' },
      { value: '28', label: '28 mm (4.834 kg/m)' },
      { value: '32', label: '32 mm (6.313 kg/m)' },
    ];

    const allIds = entries.map((e) => e.id);

    return (
      <div className="space-y-4">
        <SyncFromConcreteBanner
          concreteDraft={concreteDraft}
          targetLabel="Rebar"
          note="Copies C1/B1/F1/WF1/S1 sizes and auto-subtracts NSCP cover (40mm col/beam, 75mm footing & wall footing)."
          onSync={onSyncFromConcrete}
        />

        <div className="space-y-2.5">
          <ScheduleHeader
            title="Reinforcing Bar Schedule — C1/C2, B1/B2, F1, WF1, S1"
            {...getScheduleHeaderProps(allIds)}
          />

          {entries.map((row, idx) => {
            const effectiveMode = resolveRebarModeForElement(row.elementType);
            const stats = calcRebarEntryStats(row, v.spliceWastePct, v.commercialLength);
            const patchRow = (p: Partial<RebarEntry>) =>
              setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));
            const rowOpen = isRowOpen(row.id, idx, allIds);

            const handleElementTypeChange = (el: RebarElementType) => {
              const nextMode = resolveRebarModeForElement(el);
              const prevMode = resolveRebarModeForElement(row.elementType);
              const nextPatch: Partial<RebarEntry> = { elementType: el, mode: nextMode };

              if (el === 'wall_footing' && row.elementType !== 'wall_footing') {
                nextPatch.length = prevMode === 'wall_footing' ? row.length : 20;
                nextPatch.width = 0.45;
                nextPatch.clearCoverMm = 75;
                nextPatch.barSizeMm = 12;
                nextPatch.secondaryBarSizeMm = 10;
                nextPatch.mainBarCount = 3;
                nextPatch.spacingX = 0.2;
                nextPatch.spacingY = 0.2;
                nextPatch.layers = 1;
                nextPatch.memberCount = 1;
              } else if (el === 'footing' && row.elementType !== 'footing') {
                nextPatch.length = row.length >= 0.4 && row.length <= 4 ? row.length : 1.4;
                nextPatch.width = row.width >= 0.4 && row.width <= 4 ? row.width : 1.4;
                nextPatch.clearCoverMm = 75;
                nextPatch.spacingX = 0.15;
                nextPatch.spacingY = 0.15;
                nextPatch.layers = 1;
                nextPatch.barSizeMm = row.barSizeMm >= 12 ? row.barSizeMm : 16;
                nextPatch.memberCount = Math.max(1, row.memberCount || 4);
              } else if (el === 'slab' && row.elementType !== 'slab') {
                nextPatch.length = row.length >= 1.5 ? row.length : 6;
                nextPatch.width = row.width >= 1.5 ? row.width : 4;
                nextPatch.spacingX = 0.15;
                nextPatch.spacingY = 0.15;
                nextPatch.layers = 2;
                nextPatch.barSizeMm = 12;
                nextPatch.memberCount = 1;
              } else if (el === 'wall' && row.elementType !== 'wall') {
                nextPatch.length = row.length >= 1 ? row.length : 8;
                nextPatch.width = row.width >= 1.5 && row.width <= 6 ? row.width : 2.8;
                nextPatch.spacingX = 0.15;
                nextPatch.spacingY = 0.2;
                nextPatch.layers = 2;
                nextPatch.barSizeMm = 12;
                nextPatch.memberCount = 1;
              } else if (el === 'column' && prevMode !== 'column_beam') {
                nextPatch.grossWidth = 0.3;
                nextPatch.grossDepth = 0.3;
                nextPatch.clearCoverMm = 40;
                nextPatch.coreWidth = 0.22;
                nextPatch.coreDepth = 0.22;
                nextPatch.memberLength = 3.2;
                nextPatch.mainBarCount = 6;
                nextPatch.barSizeMm = 16;
              } else if (el === 'beam' && prevMode !== 'column_beam') {
                nextPatch.grossWidth = 0.25;
                nextPatch.grossDepth = 0.4;
                nextPatch.clearCoverMm = 40;
                nextPatch.coreWidth = 0.17;
                nextPatch.coreDepth = 0.32;
                nextPatch.memberLength = 16;
                nextPatch.memberCount = 1;
                nextPatch.mainBarCount = 6;
                nextPatch.barSizeMm = 16;
              } else if (el === 'direct' && (!row.cutLength || row.cutLength <= 0)) {
                nextPatch.cutLength = 6;
                nextPatch.cutCount = Math.max(1, row.cutCount || 15);
              }
              patchRow(nextPatch);
            };

            return (
              <ScheduleRowCard
                key={row.id}
                mark={row.mark}
                onChangeMark={(mark) => patchRow({ mark })}
                collapsedSummary={`${REBAR_TYPE_LABELS[row.elementType]} • ${stats.detail}`}
                isOpen={rowOpen}
                onToggleOpen={() => toggleRow(row.id, allIds)}
                typeSlot={
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      value={row.elementType}
                      onChange={(e) => handleElementTypeChange(e.target.value as RebarElementType)}
                      className="apple-input rounded-lg px-2.5 py-1 text-xs font-medium"
                    >
                      {(Object.keys(REBAR_TYPE_LABELS) as RebarElementType[]).map((k) => (
                        <option key={k} value={k}>
                          {REBAR_TYPE_LABELS[k]}
                        </option>
                      ))}
                    </select>
                    <span className="rounded-lg bg-black/[0.045] px-2 py-1 text-[11px] font-medium text-[#515154]">
                      {REBAR_LAYOUT_BADGE_LABELS[row.elementType]}
                    </span>
                  </div>
                }
                computedLabel={`${formatQty(Math.round(stats.totalKg * 100) / 100)} kg`}
                canDelete={entries.length > 1}
                onDuplicate={() => {
                  const id = makeEntryId('rb');
                  setEntries([
                    ...entries,
                    { ...row, id, mark: incrementMarkOrCopy(marks, row.mark) },
                  ]);
                  focusNewRow(id);
                }}
                onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
              >
                {effectiveMode === 'column_beam' && (() => {
                  const isZoned = row.stirrupPattern === 'zoned';

                  // Gross dimensions + NSCP cover -> auto-computed Tie Outer coreWidth/coreDepth
                  const coverMm = row.clearCoverMm ?? 40;
                  const grossW =
                    row.grossWidth ?? Math.round((row.coreWidth + (2 * coverMm) / 1000) * 1000) / 1000;
                  const grossD =
                    row.grossDepth ?? Math.round((row.coreDepth + (2 * coverMm) / 1000) * 1000) / 1000;

                  const updateGrossAndCover = (nextW: number, nextD: number, nextCover: number) => {
                    const cM = Math.max(0, nextCover) / 1000;
                    patchRow({
                      grossWidth: nextW,
                      grossDepth: nextD,
                      clearCoverMm: nextCover,
                      coreWidth: Math.max(0.06, Math.round((nextW - 2 * cM) * 1000) / 1000),
                      coreDepth: Math.max(0.06, Math.round((nextD - 2 * cM) * 1000) / 1000),
                    });
                  };

                  return (
                    <div className="space-y-2.5">
                      {/* Live Blueprint Cross-Section & Stirrup Spacing SVG */}
                      <RebarPreviewSvg entry={row} />

                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <SelectField
                          compact
                          label="Main Bar Size"
                          value={String(row.barSizeMm)}
                          onChange={(s) => patchRow({ barSizeMm: Number(s) as RebarEntry['barSizeMm'] })}
                          options={barSizeOptions}
                        />
                        <NumField compact label="Main Bars" value={row.mainBarCount} onChange={(mainBarCount) => patchRow({ mainBarCount })} unit="bars" step={1} min={2} />
                        <NumField
                          compact
                          label={row.elementType === 'column' ? 'Column Height' : 'Total Span (L)'}
                          value={row.memberLength}
                          onChange={(memberLength) => patchRow({ memberLength })}
                          unit="m"
                          step={0.1}
                        />
                        <NumField compact label="Count" value={row.memberCount} onChange={(memberCount) => patchRow({ memberCount })} unit="nos" step={1} min={1} />
                        <NumField
                          compact
                          label="Gross Width (B)"
                          value={grossW}
                          onChange={(w) => updateGrossAndCover(w, grossD, coverMm)}
                          unit="m"
                          step={0.05}
                        />
                        <NumField
                          compact
                          label="Gross Depth (H)"
                          value={grossD}
                          onChange={(d) => updateGrossAndCover(grossW, d, coverMm)}
                          unit="m"
                          step={0.05}
                        />
                        <NumField
                          compact
                          label="Clear Cover"
                          value={coverMm}
                          onChange={(c) => updateGrossAndCover(grossW, grossD, c)}
                          unit="mm"
                          step={5}
                          hint={`Tie: ${Math.round(row.coreWidth * 1000)}×${Math.round(row.coreDepth * 1000)}mm`}
                        />
                        <SelectField
                          compact
                          label={row.elementType === 'column' ? 'Tie Bar Ø' : 'Stirrup Ø'}
                          value={String(row.stirrupSizeMm)}
                          onChange={(s) => patchRow({ stirrupSizeMm: Number(s) as 10 | 12 })}
                          options={
                            row.elementType === 'column'
                              ? [
                                  { value: '10', label: '10 mm ties' },
                                  { value: '12', label: '12 mm ties' },
                                ]
                              : [
                                  { value: '10', label: '10 mm stirrups' },
                                  { value: '12', label: '12 mm stirrups' },
                                ]
                          }
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <SelectField
                          compact
                          label="Tie Spacing Mode"
                          value={isZoned ? 'zoned' : 'uniform'}
                          onChange={(modeVal) =>
                            patchRow(
                              modeVal === 'zoned'
                                ? {
                                  stirrupPattern: 'zoned',
                                  stirrupZones: getResolvedStirrupZones(row),
                                  stirrupRestSpacingMm: row.stirrupRestSpacingMm ?? 200,
                                  stirrupBothEnds: row.stirrupBothEnds ?? true,
                                  clearSpansPerMember: row.clearSpansPerMember ?? 1,
                                }
                                : { stirrupPattern: 'uniform' }
                            )
                          }
                          options={[
                            { value: 'zoned', label: 'Manual / Zoned Schedule (1@50, 3@100...)' },
                            { value: 'uniform', label: 'Uniform Single O.C.' },
                          ]}
                        />
                        {!isZoned && (
                          <NumField compact label="Uniform Tie O.C." value={row.stirrupSpacing} onChange={(stirrupSpacing) => patchRow({ stirrupSpacing })} unit="m" step={0.025} />
                        )}
                      </div>

                      {isZoned && <ZonedStirrupEditor row={row} onPatch={patchRow} />}
                    </div>
                  );
                })()}

                {effectiveMode === 'wall_footing' && (() => {
                  const wfDet = calcWallFootingRebarDetailing(row);
                  const transSize = row.secondaryBarSizeMm ?? row.barSizeMm;
                  return (
                    <div className="space-y-3">
                      <WallFootingRebarPreviewSvg entry={row} />

                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <NumField
                          compact
                          label="Cont. Length (L)"
                          value={row.length}
                          onChange={(length) => patchRow({ length })}
                          unit="m"
                          step={0.5}
                        />
                        <NumField
                          compact
                          label="Footing Width (W)"
                          value={row.width}
                          onChange={(width) => patchRow({ width })}
                          unit="m"
                          step={0.05}
                        />
                        <NumField
                          compact
                          label="Earth Cover"
                          value={wfDet.clearCoverMm}
                          onChange={(clearCoverMm) => patchRow({ clearCoverMm })}
                          unit="mm"
                          step={5}
                          hint={`Trans. cut: ${wfDet.transverseCutLengthM}m`}
                        />
                        <NumField
                          compact
                          label="Runs / Count"
                          value={row.memberCount ?? 1}
                          onChange={(memberCount) => patchRow({ memberCount })}
                          unit="nos"
                          step={1}
                          min={1}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <SelectField
                          compact
                          label="Long. Bar Size"
                          value={String(row.barSizeMm)}
                          onChange={(s) => patchRow({ barSizeMm: Number(s) as RebarEntry['barSizeMm'] })}
                          options={barSizeOptions}
                        />
                        <NumField
                          compact
                          label="Cont. Long. Bars"
                          value={row.mainBarCount || 3}
                          onChange={(mainBarCount) => patchRow({ mainBarCount: Math.max(2, Math.round(mainBarCount)) })}
                          unit="bars"
                          step={1}
                          min={2}
                        />
                        <SelectField
                          compact
                          label="Transverse Bar Size"
                          value={String(transSize)}
                          onChange={(s) =>
                            patchRow({ secondaryBarSizeMm: Number(s) as RebarEntry['barSizeMm'] })
                          }
                          options={barSizeOptions}
                        />
                        <NumField
                          compact
                          label="Transverse O.C."
                          value={row.spacingX || 0.2}
                          onChange={(spacingX) => patchRow({ spacingX })}
                          unit="m"
                          step={0.025}
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <SelectField
                          compact
                          label="Reinforcement Layers"
                          value={String(row.layers)}
                          onChange={(s) => patchRow({ layers: Number(s) as 1 | 2 })}
                          options={[
                            { value: '1', label: '1 Layer (Bottom — Standard CHB Wall Footing)' },
                            { value: '2', label: '2 Layers (Top & Bottom — Heavy / Retaining Wall)' },
                          ]}
                        />
                      </div>
                    </div>
                  );
                })()}

                {effectiveMode === 'slab_mesh' && row.elementType === 'slab' && (() => {
                  const det = calcSlabRebarDetailing(row);
                  const cls = det.classification;
                  const isOneWay = cls.behavior === 'one_way';
                  const shortIsW = cls.shortAxis === 'width';
                  const detailing = det.detailing;
                  const secSize = row.secondaryBarSizeMm ?? row.barSizeMm;
                  const canOfferOneWayPreset =
                    isOneWay &&
                    (secSize === row.barSizeMm ||
                      det.longSpacingM < 0.2 ||
                      detailing !== 'cut_top_bars');

                  return (
                    <div className="space-y-3">
                      <SlabRebarPreviewSvg entry={row} />

                      {canOfferOneWayPreset && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FFF4EB]/80 px-3 py-2 text-[11px] text-[#7A3800] ring-1 ring-[#D95D08]/20">
                          <span>
                            Detected <strong>One-Way Slab</strong> (L/S = {cls.aspectRatio.toFixed(2)}). Apply typical PH One-Way detailing?
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              patchRow({
                                barSizeMm: 12,
                                secondaryBarSizeMm: 10,
                                spacingX: shortIsW ? 0.15 : 0.25,
                                spacingY: shortIsW ? 0.25 : 0.15,
                                slabDetailing: 'cut_top_bars',
                                topBarCutoffRatio: 0.25,
                              })
                            }
                            className="btn-press rounded-full bg-[#D95D08] px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-[#BE4F04]"
                          >
                            Apply 12mm @ 0.15 / 10mm @ 0.25 + Top Cut L/4
                          </button>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <NumField compact label="Length (L)" value={row.length} onChange={(length) => patchRow({ length })} unit="m" step={0.1} />
                        <NumField compact label="Width (W)" value={row.width} onChange={(width) => patchRow({ width })} unit="m" step={0.1} />
                        <NumField compact label="Panels" value={row.memberCount ?? 1} onChange={(memberCount) => patchRow({ memberCount })} unit="nos" step={1} min={1} />
                        <SelectField
                          compact
                          label="Slab Behavior"
                          value={row.slabTypeMode ?? 'auto'}
                          onChange={(val) => patchRow({ slabTypeMode: val as SlabTypeMode })}
                          options={[
                            {
                              value: 'auto',
                              label: `Auto (${cls.detectedBehavior === 'one_way' ? '1-Way' : '2-Way'})`,
                            },
                            { value: 'one_way', label: 'Force One-Way' },
                            { value: 'two_way', label: 'Force Two-Way' },
                          ]}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <SelectField
                          compact
                          label="Main Bar (Short Dir)"
                          value={String(row.barSizeMm)}
                          onChange={(s) => patchRow({ barSizeMm: Number(s) as RebarEntry['barSizeMm'] })}
                          options={barSizeOptions}
                        />
                        <SelectField
                          compact
                          label={isOneWay ? 'Temp Bar (Long Dir)' : 'Long-Dir Bar Size'}
                          value={String(secSize)}
                          onChange={(s) =>
                            patchRow({
                              secondaryBarSizeMm: Number(s) as RebarEntry['barSizeMm'],
                            })
                          }
                          options={barSizeOptions}
                        />
                        <NumField
                          compact
                          label={
                            shortIsW
                              ? 'Spacing X (Short Main)'
                              : isOneWay
                                ? 'Spacing X (Long Temp)'
                                : 'Spacing X (Long Dir)'
                          }
                          value={row.spacingX}
                          onChange={(spacingX) => patchRow({ spacingX })}
                          unit="m"
                          step={0.025}
                        />
                        <NumField
                          compact
                          label={
                            shortIsW
                              ? isOneWay
                                ? 'Spacing Y (Long Temp)'
                                : 'Spacing Y (Long Dir)'
                              : 'Spacing Y (Short Main)'
                          }
                          value={row.spacingY}
                          onChange={(spacingY) => patchRow({ spacingY })}
                          unit="m"
                          step={0.025}
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <SelectField
                          compact
                          label="Slab Detailing Style"
                          value={detailing}
                          onChange={(val) =>
                            patchRow({
                              slabDetailing: val as SlabDetailingStyle,
                              topBarCutoffRatio: row.topBarCutoffRatio ?? 0.25,
                            })
                          }
                          options={[
                            { value: 'full_mat', label: 'Full Continuous Mat (1 or 2 Full Layers)' },
                            { value: 'cut_top_bars', label: 'PH Cut Top Bars (Bot Mat + Top @ Supports)' },
                          ]}
                        />
                        {detailing === 'full_mat' ? (
                          <SelectField
                            compact
                            label="Mat Layers"
                            value={String(row.layers)}
                            onChange={(s) => patchRow({ layers: Number(s) as 1 | 2 })}
                            options={[
                              { value: '1', label: '1 Layer (Single Mat / Slab-on-Grade)' },
                              { value: '2', label: '2 Layers (Full Top & Bottom Mat)' },
                            ]}
                          />
                        ) : (
                          <SelectField
                            compact
                            label="Top Negative Cut Extent (From Support)"
                            value={String(row.topBarCutoffRatio ?? 0.25)}
                            onChange={(s) =>
                              patchRow({
                                topBarCutoffRatio: (s === '0.33' ? 0.33 : 0.25) as 0.25 | 0.33,
                              })
                            }
                            options={[
                              { value: '0.25', label: 'L/4 (0.25× Span) — Standard PH Suspended' },
                              { value: '0.33', label: 'L/3 (0.33× Span) — Interior Continuous' },
                            ]}
                          />
                        )}
                      </div>
                    </div>
                  );
                })()}

                {effectiveMode === 'slab_mesh' && row.elementType === 'footing' && (
                  <div className="space-y-3">
                    <FootingRebarPreviewSvg entry={row} />
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <SelectField
                        compact
                        label="Mat Bar Size"
                        value={String(row.barSizeMm)}
                        onChange={(s) => patchRow({ barSizeMm: Number(s) as RebarEntry['barSizeMm'] })}
                        options={barSizeOptions}
                      />
                      <NumField
                        compact
                        label="Bar Length X (L)"
                        value={row.length}
                        onChange={(length) => patchRow({ length })}
                        unit="m"
                        step={0.05}
                      />
                      <NumField
                        compact
                        label="Bar Width Y (W)"
                        value={row.width}
                        onChange={(width) => patchRow({ width })}
                        unit="m"
                        step={0.05}
                      />
                      <NumField
                        compact
                        label="Footings"
                        value={row.memberCount ?? 1}
                        onChange={(memberCount) => patchRow({ memberCount })}
                        unit="nos"
                        step={1}
                        min={1}
                      />
                      <NumField
                        compact
                        label="Spacing X"
                        value={row.spacingX}
                        onChange={(spacingX) => patchRow({ spacingX })}
                        unit="m"
                        step={0.025}
                      />
                      <NumField
                        compact
                        label="Spacing Y"
                        value={row.spacingY}
                        onChange={(spacingY) => patchRow({ spacingY })}
                        unit="m"
                        step={0.025}
                      />
                      <div className="col-span-2">
                        <SelectField
                          compact
                          label="Footing Mat Layers"
                          value={String(row.layers)}
                          onChange={(s) => patchRow({ layers: Number(s) as 1 | 2 })}
                          options={[
                            { value: '1', label: '1 Layer (Bottom Mat — Typical Isolated Pad)' },
                            { value: '2', label: '2 Layers (Top & Bottom Mat — Heavy / Uplift)' },
                          ]}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {effectiveMode === 'slab_mesh' && row.elementType === 'wall' && (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <SelectField
                      compact
                      label="Wall Bar Size"
                      value={String(row.barSizeMm)}
                      onChange={(s) => patchRow({ barSizeMm: Number(s) as RebarEntry['barSizeMm'] })}
                      options={barSizeOptions}
                    />
                    <NumField compact label="Wall Length (L)" value={row.length} onChange={(length) => patchRow({ length })} unit="m" step={0.1} />
                    <NumField compact label="Wall Height (H)" value={row.width} onChange={(width) => patchRow({ width })} unit="m" step={0.1} />
                    <NumField compact label="Walls" value={row.memberCount ?? 1} onChange={(memberCount) => patchRow({ memberCount })} unit="nos" step={1} min={1} />
                    <NumField compact label="Vert. Bar O.C." value={row.spacingX} onChange={(spacingX) => patchRow({ spacingX })} unit="m" step={0.025} />
                    <NumField compact label="Horiz. Bar O.C." value={row.spacingY} onChange={(spacingY) => patchRow({ spacingY })} unit="m" step={0.025} />
                    <div className="col-span-2">
                      <SelectField
                        compact
                        label="Wall Curtain Layers"
                        value={String(row.layers)}
                        onChange={(s) => patchRow({ layers: Number(s) as 1 | 2 })}
                        options={[
                          { value: '1', label: '1 Layer (Single Center Curtain)' },
                          { value: '2', label: '2 Layers (Double Curtain — Both Faces)' },
                        ]}
                      />
                    </div>
                  </div>
                )}

                {effectiveMode === 'direct_bar' && (
                  <div className="grid grid-cols-3 gap-2.5">
                    <SelectField
                      compact
                      label="Bar Size"
                      value={String(row.barSizeMm)}
                      onChange={(s) => patchRow({ barSizeMm: Number(s) as RebarEntry['barSizeMm'] })}
                      options={barSizeOptions}
                    />
                    <NumField compact label="Cut Length" value={row.cutLength} onChange={(cutLength) => patchRow({ cutLength })} unit="m" step={0.1} />
                    <NumField compact label="Pieces" value={row.cutCount} onChange={(cutCount) => patchRow({ cutCount })} unit="pcs" step={1} min={1} />
                  </div>
                )}
              </ScheduleRowCard>
            );
          })}

          <AddMarkBar
            buttons={[
              {
                label: `Column (${nextAutoMark(marks, 'C')})`,
                onClick: () =>
                  addRebarRow('column', 'C', 'column_beam', {
                    barSizeMm: 16,
                    mainBarCount: 6,
                    memberLength: 3.2,
                    memberCount: 4,
                    coreWidth: 0.22,
                    coreDepth: 0.22,
                    stirrupSpacing: 0.15,
                  }),
              },
              {
                label: `Beam (${nextAutoMark(marks, 'B')})`,
                onClick: () =>
                  addRebarRow('beam', 'B', 'column_beam', {
                    barSizeMm: 16,
                    mainBarCount: 6,
                    memberLength: 18,
                    memberCount: 1,
                    grossWidth: 0.25,
                    grossDepth: 0.4,
                    clearCoverMm: 40,
                    coreWidth: 0.17,
                    coreDepth: 0.32,
                    stirrupSpacing: 0.15,
                  }),
              },
              {
                label: `Isolated Ftg (${nextAutoMark(marks, 'F')})`,
                onClick: () =>
                  addRebarRow('footing', 'F', 'slab_mesh', {
                    barSizeMm: 16,
                    length: 1.4,
                    width: 1.4,
                    clearCoverMm: 75,
                    memberCount: 4,
                    spacingX: 0.15,
                    spacingY: 0.15,
                    layers: 1,
                  }),
              },
              {
                label: `Wall Footing (${nextAutoMark(marks, 'WF')})`,
                onClick: () =>
                  addRebarRow('wall_footing', 'WF', 'wall_footing', {
                    barSizeMm: 12,
                    secondaryBarSizeMm: 10,
                    mainBarCount: 3,
                    length: 20,
                    width: 0.45,
                    clearCoverMm: 75,
                    memberCount: 1,
                    spacingX: 0.2,
                    spacingY: 0.2,
                    layers: 1,
                  }),
              },
              {
                label: `Slab (${nextAutoMark(marks, 'S')})`,
                onClick: () =>
                  addRebarRow('slab', 'S', 'slab_mesh', {
                    barSizeMm: 12,
                    length: 10,
                    width: 6,
                    memberCount: 1,
                    spacingX: 0.15,
                    spacingY: 0.15,
                    layers: 2,
                  }),
              },
              {
                label: `RC Wall (${nextAutoMark(marks, 'RW')})`,
                onClick: () =>
                  addRebarRow('wall', 'RW', 'slab_mesh', {
                    barSizeMm: 12,
                    length: 8,
                    width: 2.8,
                    memberCount: 1,
                    spacingX: 0.15,
                    spacingY: 0.2,
                    layers: 2,
                  }),
              },
              {
                label: `Bar List (${nextAutoMark(marks, 'RB')})`,
                onClick: () =>
                  addRebarRow('direct', 'RB', 'direct_bar', {
                    barSizeMm: 12,
                    cutLength: 6,
                    cutCount: 15,
                  }),
              },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-3">
          <SelectField
            label="Commercial Bar Length"
            value={String(v.commercialLength)}
            onChange={(s) => set({ commercialLength: Number(s) as RebarInputs['commercialLength'] })}
            options={[
              { value: '6', label: '6.0 m (PH Retail)' },
              { value: '7.5', label: '7.5 m' },
              { value: '9', label: '9.0 m' },
              { value: '12', label: '12.0 m (Project)' },
            ]}
          />
          <NumField label="Lap / Hook Waste" value={v.spliceWastePct} onChange={(spliceWastePct) => set({ spliceWastePct })} unit="%" step={1} />
          <NumField label="Tie Wire Factor" value={v.tieWireFactor} onChange={(tieWireFactor) => set({ tieWireFactor })} unit="kg/kg" step={0.005} hint="0.015 = 1.5%" />
        </div>
      </div>
    );
  }

  // 4. FORMWORKS
  if (tradeId === 'formworks') {
    const v = inputs as FormworksInputs;
    const entries = getFormworksEntries(v);
    const marks = entries.map((e) => e.mark);
    const set = (patch: Partial<FormworksInputs>) => onChange({ ...v, ...patch });
    const setEntries = (nextEntries: FormworksEntry[]) => set({ entries: nextEntries });

    const addForm = (elementType: FormworksElementType, prefix: string, dims: Partial<FormworksEntry>) => {
      const id = makeEntryId('fw');
      setEntries([
        ...entries,
        {
          id,
          mark: nextAutoMark(marks, prefix),
          elementType,
          width: 0.3,
          depth: 0.3,
          lengthOrHeight: 3.2,
          directArea: 25,
          count: 1,
          ...dims,
        },
      ]);
      focusNewRow(id);
    };

    const allIds = entries.map((e) => e.id);

    return (
      <div className="space-y-4">
        <SyncFromConcreteBanner
          concreteDraft={concreteDraft}
          targetLabel="Formworks"
          note="Imports all Column, Beam, Isolated Footing, Wall Footing, Slab & RC Wall dimensions from your Concrete schedule."
          onSync={onSyncFromConcrete}
        />

        <div className="space-y-2.5">
          <ScheduleHeader
            title="Formworks Contact Area Schedule — C1/C2, B1/B2, F1, WF1, S1"
            {...getScheduleHeaderProps(allIds)}
          />

          {entries.map((row, idx) => {
            const { area, detail } = calcFormworksEntryArea(row);
            const patchRow = (p: Partial<FormworksEntry>) =>
              setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));
            const rowOpen = isRowOpen(row.id, idx, allIds);

            return (
              <ScheduleRowCard
                key={row.id}
                mark={row.mark}
                onChangeMark={(mark) => patchRow({ mark })}
                collapsedSummary={`${FORMWORKS_TYPE_LABELS[row.elementType]} • ${detail}`}
                isOpen={rowOpen}
                onToggleOpen={() => toggleRow(row.id, allIds)}
                typeSlot={
                  <select
                    value={row.elementType}
                    onChange={(e) => {
                      const nextEl = e.target.value as FormworksElementType;
                      const nextPatch: Partial<FormworksEntry> = { elementType: nextEl };
                      if (nextEl === 'wall_footing' && row.elementType !== 'wall_footing') {
                        nextPatch.lengthOrHeight = row.lengthOrHeight >= 4 ? row.lengthOrHeight : 20;
                        nextPatch.depth = row.depth > 0 && row.depth <= 0.6 ? row.depth : 0.2;
                        nextPatch.count = 1;
                      } else if (nextEl === 'footing' && row.elementType !== 'footing') {
                        nextPatch.lengthOrHeight = row.lengthOrHeight >= 0.5 && row.lengthOrHeight <= 4 ? row.lengthOrHeight : 1.5;
                        nextPatch.width = row.width >= 0.5 && row.width <= 4 ? row.width : 1.5;
                        nextPatch.depth = row.depth > 0 && row.depth <= 0.8 ? row.depth : 0.35;
                      } else if (nextEl === 'wall_2side' && (!row.depth || row.depth <= 0.5)) {
                        nextPatch.depth = 2.8;
                      } else if (nextEl === 'direct_area' && (!row.directArea || row.directArea <= 0)) {
                        nextPatch.directArea = 25;
                      }
                      patchRow(nextPatch);
                    }}
                    className="apple-input rounded-lg px-2.5 py-1 text-xs font-medium"
                  >
                    {(Object.keys(FORMWORKS_TYPE_LABELS) as FormworksElementType[]).map((k) => (
                      <option key={k} value={k}>
                        {FORMWORKS_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                }
                computedLabel={`${formatQty(Math.round(area * 100) / 100)} m²`}
                canDelete={entries.length > 1}
                onDuplicate={() => {
                  const id = makeEntryId('fw');
                  setEntries([
                    ...entries,
                    { ...row, id, mark: incrementMarkOrCopy(marks, row.mark) },
                  ]);
                  focusNewRow(id);
                }}
                onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
              >
                {(row.elementType === 'column' || row.elementType === 'beam' || row.elementType === 'footing') && (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <NumField compact label="Width (B)" value={row.width} onChange={(width) => patchRow({ width })} unit="m" step={0.05} />
                    <NumField
                      compact
                      label={row.elementType === 'footing' ? 'Thick. (t)' : 'Depth (H)'}
                      value={row.depth}
                      onChange={(depth) => patchRow({ depth })}
                      unit="m"
                      step={0.05}
                    />
                    <NumField
                      compact
                      label={row.elementType === 'column' ? 'Height' : row.elementType === 'footing' ? 'Length (L)' : 'Total Span'}
                      value={row.lengthOrHeight}
                      onChange={(lengthOrHeight) => patchRow({ lengthOrHeight })}
                      unit="m"
                      step={0.1}
                    />
                    <NumField compact label="Count" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                  </div>
                )}

                {row.elementType === 'slab_soffit' && (
                  <div className="grid grid-cols-3 gap-2.5">
                    <NumField compact label="Slab Length" value={row.lengthOrHeight} onChange={(lengthOrHeight) => patchRow({ lengthOrHeight })} unit="m" step={0.1} />
                    <NumField compact label="Slab Width" value={row.width} onChange={(width) => patchRow({ width })} unit="m" step={0.1} />
                    <NumField compact label="Count" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                  </div>
                )}

                {row.elementType === 'wall_footing' && (
                  <div className="grid grid-cols-3 gap-2.5">
                    <NumField compact label="Cont. Length (L)" value={row.lengthOrHeight} onChange={(lengthOrHeight) => patchRow({ lengthOrHeight })} unit="m" step={0.5} />
                    <NumField compact label="Footing Thick. (t)" value={row.depth} onChange={(depth) => patchRow({ depth })} unit="m" step={0.05} />
                    <NumField compact label="Runs" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                  </div>
                )}

                {row.elementType === 'wall_2side' && (
                  <div className="grid grid-cols-3 gap-2.5">
                    <NumField compact label="Wall Length" value={row.lengthOrHeight} onChange={(lengthOrHeight) => patchRow({ lengthOrHeight })} unit="m" step={0.1} />
                    <NumField compact label="Wall Height" value={row.depth} onChange={(depth) => patchRow({ depth })} unit="m" step={0.1} />
                    <NumField compact label="Count" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                  </div>
                )}

                {row.elementType === 'direct_area' && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <NumField compact label="Contact Area" value={row.directArea} onChange={(directArea) => patchRow({ directArea })} unit="m²" step={1} />
                    <NumField compact label="Count" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                  </div>
                )}
              </ScheduleRowCard>
            );
          })}

          <AddMarkBar
            buttons={[
              { label: `Column (${nextAutoMark(marks, 'C')})`, onClick: () => addForm('column', 'C', { width: 0.3, depth: 0.3, lengthOrHeight: 3.2, count: 4 }) },
              { label: `Beam (${nextAutoMark(marks, 'B')})`, onClick: () => addForm('beam', 'B', { width: 0.25, depth: 0.4, lengthOrHeight: 16, count: 1 }) },
              { label: `Slab (${nextAutoMark(marks, 'S')})`, onClick: () => addForm('slab_soffit', 'S', { lengthOrHeight: 10, width: 6, count: 1 }) },
              { label: `Isolated Ftg (${nextAutoMark(marks, 'F')})`, onClick: () => addForm('footing', 'F', { lengthOrHeight: 1.5, width: 1.5, depth: 0.35, count: 6 }) },
              { label: `Wall Footing (${nextAutoMark(marks, 'WF')})`, onClick: () => addForm('wall_footing', 'WF', { lengthOrHeight: 20, width: 0.45, depth: 0.2, count: 1 }) },
              { label: `RC Wall (${nextAutoMark(marks, 'RW')})`, onClick: () => addForm('wall_2side', 'RW', { lengthOrHeight: 10, depth: 2.8, count: 1 }) },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-3">
          <SelectField
            label="Form Plywood (4'×8')"
            value={v.plywoodType}
            onChange={(plywoodType) => set({ plywoodType })}
            options={[
              { value: 'phenolic_12', label: '1/2" Phenolic Board (4–6 uses)' },
              { value: 'phenolic_18', label: '3/4" Phenolic Board (6–8 uses)' },
              { value: 'ordinary_12', label: '1/2" Ordinary Plywood (2–3 uses)' },
            ]}
          />
          <NumField label="Number of Reuses" value={v.reuses} onChange={(reuses) => set({ reuses })} unit="uses" step={1} min={1} hint="Amortizes plywood & lumber" />
          <NumField label="Cutting Waste" value={v.wastePct} onChange={(wastePct) => set({ wastePct })} unit="%" step={1} />
        </div>
      </div>
    );
  }

  // 5. MASONRY
  if (tradeId === 'room_finishes') {
    const v = inputs as RoomFinishesInputs;
    const entries = v.entries ?? [];
    const marks = entries.map((e) => e.mark);
    const allIds = entries.map((e) => e.id);
    const set = (patch: Partial<RoomFinishesInputs>) => onChange({ ...v, ...patch });
    const setEntries = (next: RoomEntry[]) => set({ entries: next });
    const TILE_OPTS = (['20x100', '30x30', '30x60', '40x40', '60x60', '60x120'] as const).map((k) => ({ value: k, label: `${k.replace('x', '×')} cm` }));
    const addRoom = (preset: 'room' | 'tb' | 'kitchen') => {
      const id = makeEntryId('rm');
      const base: RoomEntry = {
        id, mark: nextAutoMark(marks, 'R'), label: 'Bedroom', length: 3.5, width: 3, areaOverride: 0, perimeterOverride: 0, height: 2.7, count: 1,
        doors: 1, doorWidth: 0.8, doorHeight: 2.1, windowArea: 1.44, floor: 'tile', floorTile: '60x60', walls: 'paint', wallTile: '30x60',
        wallTileHeight: 1.5, ceiling: 'gypsum', ceilingPaint: true, skirting: 'tile', cornice: true, waterproofing: false,
      };
      const room: RoomEntry =
        preset === 'tb'
          ? { ...base, label: 'Toilet & Bath', length: 2, width: 1.5, height: 2.4, doorWidth: 0.7, windowArea: 0.24, floorTile: '30x30', walls: 'tile_full', ceiling: 'fiber_cement', skirting: 'none', cornice: false, waterproofing: true }
          : preset === 'kitchen'
            ? { ...base, label: 'Kitchen', length: 3, width: 2.5, walls: 'tile_partial', wallTileHeight: 1.5, waterproofing: false }
            : base;
      setEntries([...entries, room]);
      focusNewRow(id);
    };

    return (
      <div className="space-y-4">
        <div className="space-y-2.5">
          <ScheduleHeader title="Room Schedule — R1, R2, T&B" {...getScheduleHeaderProps(allIds)} />
          {entries.map((row, idx) => {
            const patchRow = (p: Partial<RoomEntry>) => setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));
            const q = roomQuantities(row);
            const n = Math.max(1, row.count);
            return (
              <ScheduleRowCard
                key={row.id}
                mark={row.mark}
                onChangeMark={(mark) => patchRow({ mark })}
                collapsedSummary={`${row.label || 'Room'} • ${row.areaOverride > 0 ? `${row.areaOverride} m²` : `${row.length}×${row.width}m`} × ${n}`}
                isOpen={isRowOpen(row.id, idx, allIds)}
                onToggleOpen={() => toggleRow(row.id, allIds)}
                typeSlot={
                  <input
                    value={row.label}
                    onChange={(e) => patchRow({ label: e.target.value })}
                    placeholder="Room name"
                    className="apple-input w-40 rounded-lg px-2.5 py-1 text-xs"
                    aria-label="Room name"
                  />
                }
                computedLabel={`${formatQty(Math.round(q.floorArea * n * 100) / 100)} m²`}
                canDelete={entries.length > 1}
                onDuplicate={() => {
                  const id = makeEntryId('rm');
                  setEntries([...entries, { ...row, id, mark: incrementMarkOrCopy(marks, row.mark) }]);
                  focusNewRow(id);
                }}
                onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
              >
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <NumField compact label="Length" value={row.length} onChange={(length) => patchRow({ length })} unit="m" step={0.1} />
                    <NumField compact label="Width" value={row.width} onChange={(width) => patchRow({ width })} unit="m" step={0.1} />
                    <NumField compact label="Ceiling height" value={row.height} onChange={(height) => patchRow({ height })} unit="m" step={0.1} />
                    <NumField compact label="Same rooms" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                    <NumField compact label="Doors" value={row.doors} onChange={(doors) => patchRow({ doors })} unit="nos" step={1} />
                    <NumField compact label="Door width" value={row.doorWidth} onChange={(doorWidth) => patchRow({ doorWidth })} unit="m" step={0.05} />
                    <NumField compact label="Door height" value={row.doorHeight} onChange={(doorHeight) => patchRow({ doorHeight })} unit="m" step={0.05} />
                    <NumField compact label="Window area" value={row.windowArea} onChange={(windowArea) => patchRow({ windowArea })} unit="m²" step={0.1} />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    <SelectField compact label="Floor" value={row.floor} onChange={(floor) => patchRow({ floor })} options={[{ value: 'tile', label: 'Tiles' }, { value: 'plain_cement', label: 'Plain cement finish' }, { value: 'none', label: 'None' }]} />
                    {row.floor === 'tile' && <SelectField compact label="Floor tile" value={row.floorTile} onChange={(floorTile) => patchRow({ floorTile })} options={TILE_OPTS} />}
                    <SelectField compact label="Skirting" value={row.skirting} onChange={(skirting) => patchRow({ skirting })} options={[{ value: 'tile', label: 'Tile 10cm' }, { value: 'wood', label: 'Wood / PVC' }, { value: 'none', label: 'None' }]} />
                    <SelectField compact label="Walls" value={row.walls} onChange={(walls) => patchRow({ walls })} options={[{ value: 'paint', label: 'Paint' }, { value: 'tile_partial', label: 'Tiles up to a height + paint above' }, { value: 'tile_full', label: 'Tiles full height' }, { value: 'none', label: 'None' }]} />
                    {(row.walls === 'tile_partial' || row.walls === 'tile_full') && <SelectField compact label="Wall tile" value={row.wallTile} onChange={(wallTile) => patchRow({ wallTile })} options={TILE_OPTS} />}
                    {row.walls === 'tile_partial' && <NumField compact label="Tile up to" value={row.wallTileHeight} onChange={(wallTileHeight) => patchRow({ wallTileHeight })} unit="m" step={0.1} />}
                    <SelectField compact label="Ceiling" value={row.ceiling} onChange={(ceiling) => patchRow({ ceiling })} options={[{ value: 'gypsum', label: 'Gypsum board 9mm' }, { value: 'fiber_cement', label: 'Fiber-cement 4.5mm' }, { value: 'none', label: 'None' }]} />
                    <NumField compact label="Floor area override" hint="For odd shapes (0 = L × W)" value={row.areaOverride} onChange={(areaOverride) => patchRow({ areaOverride })} unit="m²" step={0.5} />
                    <NumField compact label="Perimeter override" hint="0 = 2 × (L + W)" value={row.perimeterOverride} onChange={(perimeterOverride) => patchRow({ perimeterOverride })} unit="m" step={0.5} />
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {row.ceiling !== 'none' && <ToggleRow label="Paint the ceiling" description="Ceiling latex, 1 primer + 2 coats" checked={row.ceilingPaint} onChange={(ceilingPaint) => patchRow({ ceilingPaint })} />}
                    {row.ceiling !== 'none' && <ToggleRow label="Cornice" description="Around the ceiling" checked={row.cornice} onChange={(cornice) => patchRow({ cornice })} />}
                    <ToggleRow label="Waterproofing" description="Floor + 300mm up the walls" checked={row.waterproofing} onChange={(waterproofing) => patchRow({ waterproofing })} />
                  </div>
                  <p className="font-mono-num text-[11px] text-[#6E6E73]">
                    Per room: floor {formatQty(Math.round(q.floorArea * 100) / 100)} m² · walls {formatQty(Math.round(q.wallNet * 100) / 100)} m² net
                    {q.wallTileArea > 0 ? ` · wall tiles ${formatQty(Math.round(q.wallTileArea * 100) / 100)} m²` : ''}
                    {q.paintArea > 0 ? ` · paint ${formatQty(Math.round(q.paintArea * 100) / 100)} m²` : ''}
                    {q.skirting > 0 ? ` · skirting ${formatQty(Math.round(q.skirting * 100) / 100)} m` : ''}
                    {q.cornice > 0 ? ` · cornice ${formatQty(Math.round(q.cornice * 100) / 100)} m` : ''}
                  </p>
                </div>
              </ScheduleRowCard>
            );
          })}
          <AddMarkBar
            buttons={[
              { label: `Room (${nextAutoMark(marks, 'R')})`, onClick: () => addRoom('room') },
              { label: 'Toilet & bath', onClick: () => addRoom('tb') },
              { label: 'Kitchen', onClick: () => addRoom('kitchen') },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-4">
          <SelectField label="Wall paint" value={v.paintSystem} onChange={(paintSystem) => set({ paintSystem })} options={[{ value: 'interior_latex', label: 'Interior latex' }, { value: 'exterior_elastomeric', label: 'Elastomeric' }, { value: 'wood_steel_enamel', label: 'Enamel' }]} />
          <NumField label="Tile waste" value={v.tileWastePct} onChange={(tileWastePct) => set({ tileWastePct })} unit="%" step={1} />
          <NumField label="Cement floor topping" value={v.toppingMm} onChange={(toppingMm) => set({ toppingMm })} unit="mm" step={5} />
          <ToggleRow label="Skimcoat walls" description="Before primer" checked={v.skimcoat} onChange={(skimcoat) => set({ skimcoat })} />
        </div>
        <p className="rounded-lg bg-black/[0.03] px-3 py-2 text-[12px] leading-relaxed text-[#6E6E73]">
          Rooms cover the inside finishes. If you also use the Wall Builder in CHB &amp; Plaster, set its paint to 1 side (the outside) or None so the inside walls are not painted twice.
        </p>
      </div>
    );
  }

  if (tradeId === 'masonry') {
    const v = inputs as MasonryInputs;
    const entries = getMasonryEntries(v);
    const marks = entries.map((e) => e.mark);
    const set = (patch: Partial<MasonryInputs>) => onChange({ ...v, ...patch });
    const setEntries = (nextEntries: MasonryEntry[]) => set({ entries: nextEntries });

    const addWall = (wallType: MasonryWallType, prefix: string, length: number, height: number, open: number) => {
      const id = makeEntryId('chb');
      setEntries([
        ...entries,
        {
          id,
          mark: nextAutoMark(marks, prefix),
          wallType,
          length,
          height,
          openingsArea: open,
          count: 1,
        },
      ]);
      focusNewRow(id);
    };

    const allIds = entries.map((e) => e.id);
    const openings: WallOpening[] = v.openings ?? [];
    const setOpenings = (next: WallOpening[]) => set({ openings: next });
    const patchOpening = (id: string, p: Partial<WallOpening>) =>
      setOpenings(openings.map((o) => (o.id === id ? { ...o, ...p } : o)));
    const addOpening = (kind: WallOpening['kind']) => {
      const prefix = kind === 'door' ? 'D' : 'WN';
      const w = kind === 'door' ? 0.9 : 1.2;
      const h = kind === 'door' ? 2.1 : 1.2;
      setOpenings([
        ...openings,
        { id: makeEntryId('op'), mark: nextAutoMark(openings.map((o) => o.mark), prefix), kind, width: w, height: h, count: 1, wallMark: marks[0] ?? 'W1' },
      ]);
    };
    const wb: WallBuilderOptions = v.builder ?? { ...DEFAULT_WALL_BUILDER, enabled: false };
    const setWb = (p: Partial<WallBuilderOptions>) => set({ builder: { ...wb, ...p } });

    return (
      <div className="space-y-4">
        <div className="space-y-2.5">
          <ScheduleHeader
            title="CHB Wall Tag Schedule — W1, W2, Firewall, Fence"
            {...getScheduleHeaderProps(allIds)}
          />

          {entries.map((row, idx) => {
            const schedOpen = wallOpeningArea(openings, row.mark);
            const net = Math.max(0, (row.length * row.height - schedOpen) * Math.max(1, row.count) - row.openingsArea);
            const patchRow = (p: Partial<MasonryEntry>) => {
              const nextEntries = entries.map((e) => (e.id === row.id ? { ...e, ...p } : e));
              if (p.mark !== undefined && p.mark !== row.mark) {
                onChange({
                  ...v,
                  entries: nextEntries,
                  openings: openings.map((o) => (o.wallMark === row.mark ? { ...o, wallMark: p.mark as string } : o)),
                });
              } else setEntries(nextEntries);
            };
            const rowOpen = isRowOpen(row.id, idx, allIds);

            return (
              <ScheduleRowCard
                key={row.id}
                mark={row.mark}
                onChangeMark={(mark) => patchRow({ mark })}
                collapsedSummary={`${MASONRY_WALL_LABELS[row.wallType]} • ${row.length}×${row.height}m × ${row.count}${row.openingsArea + schedOpen > 0 ? ` − ${formatQty(Math.round((row.openingsArea + schedOpen * Math.max(1, row.count)) * 100) / 100)}m² open` : ''}`}
                isOpen={rowOpen}
                onToggleOpen={() => toggleRow(row.id, allIds)}
                typeSlot={
                  <select
                    value={row.wallType}
                    onChange={(e) => patchRow({ wallType: e.target.value as MasonryWallType })}
                    className="apple-input rounded-lg px-2.5 py-1 text-xs font-medium"
                  >
                    {(Object.keys(MASONRY_WALL_LABELS) as MasonryWallType[]).map((k) => (
                      <option key={k} value={k}>
                        {MASONRY_WALL_LABELS[k]}
                      </option>
                    ))}
                  </select>
                }
                computedLabel={`${formatQty(Math.round(net * 100) / 100)} m²`}
                canDelete={entries.length > 1}
                onDuplicate={() => {
                  const id = makeEntryId('chb');
                  setEntries([
                    ...entries,
                    { ...row, id, mark: incrementMarkOrCopy(marks, row.mark) },
                  ]);
                  focusNewRow(id);
                }}
                onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
              >
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <NumField compact label="Wall Length" value={row.length} onChange={(length) => patchRow({ length })} unit="m" step={0.1} />
                  <NumField compact label="Wall Height" value={row.height} onChange={(height) => patchRow({ height })} unit="m" step={0.1} />
                  <NumField compact label={schedOpen > 0 ? 'Extra Deduct' : 'Openings Deduct'} hint={schedOpen > 0 ? `+ ${formatQty(Math.round(schedOpen * 100) / 100)} m² from doors & windows` : undefined} value={row.openingsArea} onChange={(openingsArea) => patchRow({ openingsArea })} unit="m²" step={0.5} />
                  <NumField compact label="Count" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                </div>
              </ScheduleRowCard>
            );
          })}

          <AddMarkBar
            buttons={[
              { label: `Exterior (${nextAutoMark(marks, 'W')})`, onClick: () => addWall('exterior_wall', 'W', 12, 3.0, 4) },
              { label: `Partition (${nextAutoMark(marks, 'WP')})`, onClick: () => addWall('interior_partition', 'WP', 10, 3.0, 2.5) },
              { label: `Firewall (${nextAutoMark(marks, 'FW')})`, onClick: () => addWall('firewall', 'FW', 10, 6.0, 0) },
              { label: `Fence (${nextAutoMark(marks, 'PF')})`, onClick: () => addWall('fence', 'PF', 20, 2.2, 0) },
            ]}
          />
        </div>

        <div className="space-y-2 border-t border-black/[0.06] pt-3.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[13px] font-medium text-[#1D1D1F]">Doors & windows</span>
            <span className="text-[11px] text-[#86868B]">Deducted from the wall they sit in</span>
          </div>
          {openings.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-black/[0.08]">
              <table className="w-full min-w-[560px] text-[12px]">
                <thead className="bg-black/[0.02] text-left text-[11px] text-[#6E6E73]">
                  <tr>
                    <th className="px-2.5 py-2 font-medium">Mark</th>
                    <th className="px-2 py-2 font-medium">Type</th>
                    <th className="px-2 py-2 font-medium">Width (m)</th>
                    <th className="px-2 py-2 font-medium">Height (m)</th>
                    <th className="px-2 py-2 font-medium">Qty</th>
                    <th className="px-2 py-2 font-medium">In wall</th>
                    <th className="px-2 py-2 text-right font-medium">Area</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {openings.map((o) => (
                    <tr key={o.id} className="border-t border-black/[0.06]">
                      <td className="px-2.5 py-1.5">
                        <input value={o.mark} onChange={(e) => patchOpening(o.id, { mark: e.target.value })} className="apple-input w-16 rounded-md px-2 py-1 font-mono text-xs" aria-label="Opening mark" />
                      </td>
                      <td className="px-2 py-1.5">
                        <select value={o.kind} onChange={(e) => patchOpening(o.id, { kind: e.target.value as WallOpening['kind'] })} className="apple-input rounded-md px-2 py-1 text-xs" aria-label="Opening type">
                          <option value="door">Door</option>
                          <option value="window">Window</option>
                        </select>
                      </td>
                      {(['width', 'height', 'count'] as const).map((k) => (
                        <td key={k} className="px-2 py-1.5">
                          <input type="number" min={0} step={k === 'count' ? 1 : 0.05} value={o[k]} onChange={(e) => patchOpening(o.id, { [k]: Math.max(0, Number(e.target.value) || 0) })} className="apple-input w-20 rounded-md px-2 py-1 text-xs" aria-label={k} />
                        </td>
                      ))}
                      <td className="px-2 py-1.5">
                        <select value={o.wallMark} onChange={(e) => patchOpening(o.id, { wallMark: e.target.value })} className="apple-input rounded-md px-2 py-1 font-mono text-xs" aria-label="Wall">
                          {!marks.includes(o.wallMark) && <option value={o.wallMark}>{o.wallMark || '—'} (missing)</option>}
                          {marks.map((m) => (
                            <option key={m} value={m}>{m}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono-num text-[#1D1D1F]">{formatQty(Math.round(o.width * o.height * Math.max(1, o.count) * 100) / 100)} m²</td>
                      <td className="px-1 py-1.5 text-right">
                        <button type="button" onClick={() => setOpenings(openings.filter((x) => x.id !== o.id))} className="btn-press rounded p-1 text-[#86868B] hover:text-[#D70015]" aria-label={`Remove ${o.mark}`}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <AddMarkBar
            buttons={[
              { label: `Door (${nextAutoMark(openings.map((o) => o.mark), 'D')})`, onClick: () => addOpening('door') },
              { label: `Window (${nextAutoMark(openings.map((o) => o.mark), 'WN')})`, onClick: () => addOpening('window') },
            ]}
          />
        </div>

        <div className="space-y-3 border-t border-black/[0.06] pt-3.5">
          <ToggleRow
            label="Wall Builder — also calculate lintels, stiffeners, paint and wall tiles"
            description="Everything below follows the walls and openings above and updates when they change"
            checked={wb.enabled}
            onChange={(enabled) => set({ builder: { ...wb, enabled } })}
          />
          {wb.enabled && (
            <div className="space-y-3 rounded-xl border border-black/[0.08] bg-black/[0.015] p-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <ToggleRow label="Lintel beams over doors and windows" description="Concrete, 4-10mm bars, 10mm ties @ 200mm, forms" checked={wb.lintels} onChange={(lintels) => setWb({ lintels })} />
                  {wb.lintels && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <NumField compact label="Lintel depth" value={wb.lintelDepth} onChange={(lintelDepth) => setWb({ lintelDepth })} unit="m" step={0.05} />
                      <NumField compact label="Bearing each side" value={wb.lintelBearing} onChange={(lintelBearing) => setWb({ lintelBearing })} unit="m" step={0.05} />
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <ToggleRow label="Stiffener columns" description="At wall ends, along the wall and at both sides of every opening" checked={wb.stiffeners} onChange={(stiffeners) => setWb({ stiffeners })} />
                  {wb.stiffeners && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <NumField compact label="Max spacing" value={wb.stiffenerSpacing} onChange={(stiffenerSpacing) => setWb({ stiffenerSpacing })} unit="m" step={0.25} />
                      <NumField compact label="Column depth" value={wb.stiffenerDepth} onChange={(stiffenerDepth) => setWb({ stiffenerDepth })} unit="m" step={0.05} />
                    </div>
                  )}
                </div>
              </div>
              {v.plasterSides > 0 && (
                <ToggleRow label="Plaster the opening edges" description="Jambs, head and sill of each door and window" checked={wb.plasterReturns} onChange={(plasterReturns) => setWb({ plasterReturns })} />
              )}
              <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3 sm:grid-cols-2">
                <div className="space-y-2.5">
                  <SegmentedButtons label="Paint" value={wb.paintSides} onChange={(paintSides) => setWb({ paintSides: paintSides as 0 | 1 | 2 })} options={[{ value: 0, label: 'None' }, { value: 1, label: '1 Side' }, { value: 2, label: 'Both Sides' }]} />
                  {wb.paintSides > 0 && (
                    <>
                      <SelectField label="Paint system" value={wb.paintSystem} onChange={(paintSystem) => setWb({ paintSystem })} options={[{ value: 'interior_latex', label: 'Interior latex' }, { value: 'exterior_elastomeric', label: 'Exterior elastomeric' }, { value: 'wood_steel_enamel', label: 'Enamel' }]} />
                      <ToggleRow label="Skimcoat first" description="Putty / skimcoat before primer" checked={wb.paintSkimcoat} onChange={(paintSkimcoat) => setWb({ paintSkimcoat })} />
                    </>
                  )}
                </div>
                <div className="space-y-2.5">
                  <SegmentedButtons label="Wall tiles" value={wb.tileSides} onChange={(tileSides) => setWb({ tileSides: tileSides as 0 | 1 | 2 })} options={[{ value: 0, label: 'None' }, { value: 1, label: '1 Side' }, { value: 2, label: 'Both Sides' }]} />
                  {wb.tileSides > 0 && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <NumField compact label="Tile up to" value={wb.tileHeight} onChange={(tileHeight) => setWb({ tileHeight })} unit="m" step={0.1} />
                      <SelectField compact label="Tile size (cm)" value={wb.tileSizeKey} onChange={(tileSizeKey) => setWb({ tileSizeKey })} options={[{ value: '20x100', label: '20×100' }, { value: '30x30', label: '30×30' }, { value: '30x60', label: '30×60' }, { value: '40x40', label: '40×40' }, { value: '60x60', label: '60×60' }, { value: '60x120', label: '60×120' }]} />
                    </div>
                  )}
                  <p className="text-[11px] leading-relaxed text-[#86868B]">Paint skips the tiled band on the same side. Door openings are deducted from the tiles. Using the Room Builder for the inside? Set paint to 1 side here.</p>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-2">
          <SegmentedButtons
            label="CHB Thickness"
            value={v.chbSize}
            onChange={(chbSize) => set({ chbSize })}
            options={[
              { value: '4', label: '4" (100mm)' },
              { value: '5', label: '5" (125mm)' },
              { value: '6', label: '6" (150mm)' },
            ]}
          />
          <SegmentedButtons
            label="Cement Plastering"
            value={v.plasterSides}
            onChange={(plasterSides) => set({ plasterSides: plasterSides as 0 | 1 | 2 })}
            options={[
              { value: 0, label: 'None' },
              { value: 1, label: '1 Side' },
              { value: 2, label: 'Both Sides' },
            ]}
          />
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {v.plasterSides > 0 && (
            <SelectField
              label="Plaster Thickness"
              value={String(v.plasterThicknessMm)}
              onChange={(s) => set({ plasterThicknessMm: Number(s) as MasonryInputs['plasterThicknessMm'] })}
              options={[
                { value: '12', label: '12 mm (Thin)' },
                { value: '16', label: '16 mm (PH Standard)' },
                { value: '20', label: '20 mm (Thick)' },
                { value: '25', label: '25 mm (Heavy)' },
              ]}
            />
          )}
          {v.includeRebar && (
            <SelectField
              label="10mm Vertical Bar O.C."
              value={String(v.rebarSpacing)}
              onChange={(s) => set({ rebarSpacing: Number(s) as 0.6 | 0.8 })}
              options={[
                { value: '0.6', label: '0.60 m O.C. (Exterior/Heavy)' },
                { value: '0.8', label: '0.80 m O.C. (Standard PH)' },
              ]}
            />
          )}
          <NumField label="CHB / Mortar Waste" value={v.wastePct} onChange={(wastePct) => set({ wastePct })} unit="%" step={1} />
        </div>

        <ToggleRow
          label="Include CHB Wall Rebar (10mm Vert + Horiz every 3 layers)"
          description="Standard Philippine CHB reinforcement + #16 G.I. tie wire"
          checked={v.includeRebar}
          onChange={(includeRebar) => set({ includeRebar })}
        />
      </div>
    );
  }

  // Shared Area Schedule renderer for Tiling, Painting, Ceiling/Drywall
  const renderAreaSchedule = (
    title: string,
    entries: AreaScheduleEntry[],
    setEntries: (next: AreaScheduleEntry[]) => void,
    prefix: string,
    secondDimLabel: string,
    defaultLabel: string
  ) => {
    const marks = entries.map((e) => e.mark);
    const allIds = entries.map((e) => e.id);
    return (
      <div className="space-y-2.5">
        <ScheduleHeader
          title={title}
          {...getScheduleHeaderProps(allIds)}
        />
        {entries.map((row, idx) => {
          const area =
            row.inputMode === 'direct_area'
              ? Math.max(0, row.directArea) * Math.max(1, row.count)
              : Math.max(0, row.length * row.widthOrHeight * Math.max(1, row.count) - row.deductionArea);
          const patchRow = (p: Partial<AreaScheduleEntry>) =>
            setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));
          const rowOpen = isRowOpen(row.id, idx, allIds);
          const summaryTxt =
            row.inputMode === 'direct_area'
              ? `${row.label || 'Zone'} • ${row.directArea} m² × ${row.count}`
              : `${row.label || 'Zone'} • ${row.length}×${row.widthOrHeight}m × ${row.count}${row.deductionArea > 0 ? ` − ${row.deductionArea}m²` : ''}`;

          return (
            <ScheduleRowCard
              key={row.id}
              mark={row.mark}
              onChangeMark={(mark) => patchRow({ mark })}
              collapsedSummary={summaryTxt}
              isOpen={rowOpen}
              onToggleOpen={() => toggleRow(row.id, allIds)}
              typeSlot={
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    value={row.label}
                    onChange={(e) => patchRow({ label: e.target.value })}
                    placeholder="Room / Area label"
                    className="apple-input w-36 rounded-lg px-2.5 py-1 text-xs font-medium"
                  />
                  <select
                    value={row.inputMode}
                    onChange={(e) => patchRow({ inputMode: e.target.value as 'dimensions' | 'direct_area' })}
                    className="apple-input rounded-lg px-2.5 py-1 text-[11px] font-medium text-[#515154]"
                  >
                    <option value="dimensions">L × {secondDimLabel}</option>
                    <option value="direct_area">Direct m²</option>
                  </select>
                </div>
              }
              computedLabel={`${formatQty(Math.round(area * 100) / 100)} m²`}
              canDelete={entries.length > 1}
              onDuplicate={() => {
                const id = makeEntryId(prefix);
                setEntries([
                  ...entries,
                  { ...row, id, mark: incrementMarkOrCopy(marks, row.mark) },
                ]);
                focusNewRow(id);
              }}
              onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
            >
              {row.inputMode === 'dimensions' ? (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <NumField compact label="Length (L)" value={row.length} onChange={(length) => patchRow({ length })} unit="m" step={0.1} />
                  <NumField compact label={secondDimLabel} value={row.widthOrHeight} onChange={(widthOrHeight) => patchRow({ widthOrHeight })} unit="m" step={0.1} />
                  <NumField compact label="Deduct" value={row.deductionArea} onChange={(deductionArea) => patchRow({ deductionArea })} unit="m²" step={0.5} />
                  <NumField compact label="Count" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  <NumField compact label="Net Area" value={row.directArea} onChange={(directArea) => patchRow({ directArea })} unit="m²" step={1} />
                  <NumField compact label="Count / Floors" value={row.count} onChange={(count) => patchRow({ count })} unit="nos" step={1} min={1} />
                </div>
              )}
            </ScheduleRowCard>
          );
        })}

        <AddMarkBar
          buttons={[
            {
              label: `Zone (${nextAutoMark(marks, prefix)})`,
              onClick: () => {
                const id = makeEntryId(prefix);
                setEntries([
                  ...entries,
                  {
                    id,
                    mark: nextAutoMark(marks, prefix),
                    label: defaultLabel,
                    inputMode: 'dimensions',
                    length: 5,
                    widthOrHeight: 4,
                    deductionArea: 0,
                    directArea: 20,
                    count: 1,
                  },
                ]);
                focusNewRow(id);
              },
            },
          ]}
        />
      </div>
    );
  };

  // 6. TILING
  if (tradeId === 'tiling') {
    const v = inputs as TilingInputs;
    const entries = getTilingEntries(v);
    const set = (patch: Partial<TilingInputs>) => onChange({ ...v, ...patch });

    return (
      <div className="space-y-4">
        {renderAreaSchedule(
          'Room / Floor Tile Schedule (T1, T2, T&B)',
          entries,
          (next) => set({ entries: next }),
          'T',
          'Width (W)',
          'Bedroom / Zone'
        )}

        <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-2">
          <SelectField
            label="Commercial Tile Size"
            value={v.tileSizeKey}
            onChange={(tileSizeKey) => set({ tileSizeKey })}
            options={[
              { value: '30x30', label: '30 × 30 cm (11.11 pcs/m²)' },
              { value: '40x40', label: '40 × 40 cm (6.25 pcs/m²)' },
              { value: '30x60', label: '30 × 60 cm (5.56 pcs/m²)' },
              { value: '60x60', label: '60 × 60 cm (2.78 pcs/m²)' },
              { value: '60x120', label: '60 × 120 cm (1.39 pcs/m²)' },
              { value: '20x100', label: '20 × 100 cm Plank (5.0 pcs/m²)' },
              { value: 'custom', label: 'Custom Dimensions (cm)' },
            ]}
          />
          <SegmentedButtons
            label="Setting Bed Method"
            value={v.settingMethod}
            onChange={(settingMethod) => set({ settingMethod })}
            options={[
              { value: 'adhesive', label: 'Tile Adhesive (25kg)' },
              { value: 'mortar_bed', label: 'Cement-Sand Bed' },
            ]}
          />
        </div>

        {v.tileSizeKey === 'custom' && (
          <div className="grid grid-cols-2 gap-3">
            <NumField label="Custom Tile Width" value={v.customTileWcm} onChange={(customTileWcm) => set({ customTileWcm })} unit="cm" step={1} />
            <NumField label="Custom Tile Length" value={v.customTileHcm} onChange={(customTileHcm) => set({ customTileHcm })} unit="cm" step={1} />
          </div>
        )}

        <div className="grid grid-cols-3 gap-3">
          {v.settingMethod === 'adhesive' && (
            <NumField label="Adhesive Coverage" value={v.adhesiveCoverageSqm} onChange={(adhesiveCoverageSqm) => set({ adhesiveCoverageSqm })} unit="m²/bag" step={0.5} />
          )}
          <NumField label="Grout Coverage" value={v.groutCoverageSqm} onChange={(groutCoverageSqm) => set({ groutCoverageSqm })} unit="m²/2kg" step={0.5} />
          <NumField label="Cutting Waste" value={v.wastePct} onChange={(wastePct) => set({ wastePct })} unit="%" step={1} hint="10% straight, 15% diag." />
        </div>
      </div>
    );
  }

  // 7. PAINTING
  if (tradeId === 'painting') {
    const v = inputs as PaintingInputs;
    const entries = getPaintingEntries(v);
    const set = (patch: Partial<PaintingInputs>) => onChange({ ...v, ...patch });

    return (
      <div className="space-y-4">
        {renderAreaSchedule(
          'Surface / Wall Painting Schedule (P1, P2, Facade)',
          entries,
          (next) => set({ entries: next }),
          'P',
          'Height (H)',
          'Wall / Room'
        )}

        <div className="space-y-3 border-t border-black/[0.06] pt-3.5">
          <SelectField
            label="Paint System (PH Boysen / Davies Coverage)"
            value={v.system}
            onChange={(system) => set({ system })}
            options={[
              { value: 'interior_latex', label: 'Interior Acrylic Latex (25–28 m²/gal)' },
              { value: 'exterior_elastomeric', label: 'Exterior Elastomeric / Weather-Shield (22 m²/gal)' },
              { value: 'ceiling_latex', label: 'Ceiling Flat / Matte Latex (25–28 m²/gal)' },
              { value: 'wood_steel_enamel', label: 'Wood & Steel Quick-Dry Enamel (28–30 m²/gal)' },
            ]}
          />

          <div className="grid grid-cols-3 gap-3">
            <NumField label="Primer Coats" value={v.primerCoats} onChange={(primerCoats) => set({ primerCoats })} unit="coats" step={1} min={0} />
            <NumField label="Topcoat Coats" value={v.topcoatCoats} onChange={(topcoatCoats) => set({ topcoatCoats })} unit="coats" step={1} min={0} />
            <NumField label="Waste Factor" value={v.wastePct} onChange={(wastePct) => set({ wastePct })} unit="%" step={1} />
          </div>

          {v.system !== 'wood_steel_enamel' && (
            <ToggleRow
              label="Include Concrete Skimcoat Prep (20 kg bags)"
              description="Adds 2 thin passes of skimcoat (~14 m²/bag) + skimcoat sanding labor"
              checked={v.includeSkimcoat}
              onChange={(includeSkimcoat) => set({ includeSkimcoat })}
            />
          )}
        </div>
      </div>
    );
  }

  // 8. CEILING & DRYWALL
  if (tradeId === 'ceiling_drywall') {
    const v = inputs as CeilingDrywallInputs;
    const entries = getCeilingEntries(v);
    const set = (patch: Partial<CeilingDrywallInputs>) => onChange({ ...v, ...patch });

    return (
      <div className="space-y-4">
        <SegmentedButtons
          label="Assembly Type"
          value={v.mode}
          onChange={(mode) => set({ mode })}
          options={[
            { value: 'ceiling', label: 'Suspended Ceiling' },
            { value: 'drywall_double', label: 'Drywall (Double-Faced)' },
            { value: 'drywall_single', label: 'Drywall (Single-Faced)' },
          ]}
        />

        {renderAreaSchedule(
          v.mode === 'ceiling' ? 'Ceiling Area Schedule (CL1, CL2)' : 'Drywall Partition Schedule (DW1, DW2)',
          entries,
          (next) => set({ entries: next }),
          v.mode === 'ceiling' ? 'CL' : 'DW',
          v.mode === 'ceiling' ? 'Width (W)' : 'Height (H)',
          v.mode === 'ceiling' ? 'Room Ceiling' : 'Partition'
        )}

        <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-3">
          <SelectField
            label="Board Specification (4'×8')"
            value={v.boardType}
            onChange={(boardType) => set({ boardType })}
            options={[
              { value: 'gypsum_9mm', label: 'Gypsum Board 9mm (Ceiling)' },
              { value: 'gypsum_12mm', label: 'Gypsum Board 12mm (Partition)' },
              { value: 'ficem_4_5mm', label: 'Ficem / HardieFlex 4.5mm (Wet/Eaves)' },
              { value: 'ficem_6mm', label: 'Ficem / HardieFlex 6mm (Heavy)' },
            ]}
          />
          <SelectField
            label={v.mode === 'ceiling' ? 'Metal Furring Spacing' : 'Metal Stud Spacing'}
            value={String(v.framingSpacing)}
            onChange={(s) => set({ framingSpacing: Number(s) as 0.4 | 0.6 })}
            options={[
              { value: '0.4', label: '0.40 m O.C. (Recommended PH)' },
              { value: '0.6', label: '0.60 m O.C. (Light Duty)' },
            ]}
          />
          <NumField label="Board Waste" value={v.wastePct} onChange={(wastePct) => set({ wastePct })} unit="%" step={1} />
        </div>
      </div>
    );
  }

  // 9. ROOFING
  const v = inputs as RoofingInputs;
  const entries = getRoofingEntries(v);
  const marks = entries.map((e) => e.mark);
  const allIds = entries.map((e) => e.id);
  const set = (patch: Partial<RoofingInputs>) => onChange({ ...v, ...patch });
  const setEntries = (nextEntries: RoofingEntry[]) => set({ entries: nextEntries });

  return (
    <div className="space-y-4">
      <div className="space-y-2.5">
        <ScheduleHeader
          title="Roof Section Schedule — R1 Main, R2 Carport, Canopy"
          {...getScheduleHeaderProps(allIds)}
        />

        {entries.map((row, idx) => {
          const pitch = Math.min(60, Math.max(0, row.pitchDeg));
          const slopeFactor = 1 / Math.cos((pitch * Math.PI) / 180);
          const slopedArea = Math.max(0, row.planLength) * Math.max(0, row.planWidth) * slopeFactor;
          const patchRow = (p: Partial<RoofingEntry>) =>
            setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));
          const rowOpen = isRowOpen(row.id, idx, allIds);
          const styleLbl = row.roofStyle === 'single_slope' ? 'Single Slope' : row.roofStyle === 'gable' ? 'Gable' : 'Hip';

          return (
            <ScheduleRowCard
              key={row.id}
              mark={row.mark}
              onChangeMark={(mark) => patchRow({ mark })}
              collapsedSummary={`${styleLbl} • ${row.planLength}×${row.planWidth}m @ ${pitch}°`}
              isOpen={rowOpen}
              onToggleOpen={() => toggleRow(row.id, allIds)}
              typeSlot={
                <select
                  value={row.roofStyle}
                  onChange={(e) => patchRow({ roofStyle: e.target.value as RoofingEntry['roofStyle'] })}
                  className="apple-input rounded-lg px-2.5 py-1 text-xs font-medium"
                >
                  <option value="gable">Gable Roof</option>
                  <option value="single_slope">Single Slope (Mono)</option>
                  <option value="hip">Hip Roof</option>
                </select>
              }
              computedLabel={`${formatQty(Math.round(slopedArea * 100) / 100)} m²`}
              canDelete={entries.length > 1}
              onDuplicate={() => {
                const id = makeEntryId('rf');
                setEntries([
                  ...entries,
                  { ...row, id, mark: incrementMarkOrCopy(marks, row.mark) },
                ]);
                focusNewRow(id);
              }}
              onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
            >
              <div className="grid grid-cols-3 gap-2.5">
                <NumField compact label="Plan Length" value={row.planLength} onChange={(planLength) => patchRow({ planLength })} unit="m" step={0.2} />
                <NumField compact label="Plan Width" value={row.planWidth} onChange={(planWidth) => patchRow({ planWidth })} unit="m" step={0.2} />
                <NumField compact label="Pitch Angle" value={row.pitchDeg} onChange={(pitchDeg) => patchRow({ pitchDeg })} unit="deg" step={1} hint={`×${slopeFactor.toFixed(3)}`} />
              </div>
            </ScheduleRowCard>
          );
        })}

        <AddMarkBar
          buttons={[
            {
              label: `Gable (${nextAutoMark(marks, 'R')})`,
              onClick: () => {
                const id = makeEntryId('rf');
                setEntries([
                  ...entries,
                  { id, mark: nextAutoMark(marks, 'R'), roofStyle: 'gable', planLength: 10, planWidth: 6, pitchDeg: 22 },
                ]);
                focusNewRow(id);
              },
            },
            {
              label: `Canopy / Carport (${nextAutoMark(marks, 'R')})`,
              onClick: () => {
                const id = makeEntryId('rf');
                setEntries([
                  ...entries,
                  { id, mark: nextAutoMark(marks, 'R'), roofStyle: 'single_slope', planLength: 5.5, planWidth: 3.2, pitchDeg: 12 },
                ]);
                focusNewRow(id);
              },
            },
          ]}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-3">
        <SelectField
          label="Pre-Painted G.I. Sheet Profile"
          value={v.sheetProfile}
          onChange={(sheetProfile) =>
            set({
              sheetProfile,
              effectiveWidthM: sheetProfile === 'tile_span' ? 0.95 : 1.0,
            })
          }
          options={[
            { value: 'rib_type', label: 'Rib-Type Long-Span (Ga.26 / 0.4mm)' },
            { value: 'tile_span', label: 'Tile-Span / Spanish (Ga.26 / 0.4mm)' },
          ]}
        />
        <NumField label="Sheet Eff. Width" value={v.effectiveWidthM} onChange={(effectiveWidthM) => set({ effectiveWidthM })} unit="m" step={0.05} />
        {v.includePurlins ? (
          <NumField label="C-Purlin Spacing" value={v.purlinSpacingM} onChange={(purlinSpacingM) => set({ purlinSpacingM })} unit="m" step={0.1} />
        ) : (
          <NumField label="Lap / Waste" value={v.wastePct} onChange={(wastePct) => set({ wastePct })} unit="%" step={1} />
        )}
      </div>
      {v.includePurlins && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <NumField label="Sheet Lap / Waste" value={v.wastePct} onChange={(wastePct) => set({ wastePct })} unit="%" step={1} />
        </div>
      )}

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <ToggleRow
          label="Include PE Foam Thermal Insulation"
          description="10mm double-sided foil (1m × 50m rolls)"
          checked={v.includeInsulation}
          onChange={(includeInsulation) => set({ includeInsulation })}
        />
        <ToggleRow
          label="Include 2×4 Steel C-Purlins (6m)"
          description="Adds 6m C-purlins, welding labor & equipment"
          checked={v.includePurlins}
          onChange={(includePurlins) => set({ includePurlins })}
        />
      </div>
    </div>
  );
};
