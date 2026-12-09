import React, { useState } from 'react';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { makeEntryId } from '../data/tradesMeta';
import {
  getRoadAppurtenanceEntries,
  getRoadBaseEntries,
  getRoadDrainageEntries,
  getRoadEarthworkEntries,
  getRoadPavementEntries,
  ROAD_APPURTENANCE_LABELS,
  ROAD_BASE_LABELS,
  ROAD_DRAINAGE_LABELS,
  ROAD_EARTHWORK_LABELS,
  ROAD_MARKING_PATTERN_LABELS,
} from '../engine/roadCalculators';
import type {
  AnyTradeInputs,
  AsphaltThicknessMm,
  PccpThicknessM,
  RcpcDiameterMm,
  RoadAppurtenanceEntry,
  RoadAppurtenancesInputs,
  RoadAppurtenanceType,
  RoadBaseCourseType,
  RoadBaseEntry,
  RoadBaseInputs,
  RoadDrainageEntry,
  RoadDrainageInputs,
  RoadDrainageType,
  RoadEarthworkEntry,
  RoadEarthworksInputs,
  RoadEarthworkType,
  RoadGeneralInputs,
  RoadMarkingPattern,
  RoadPavementEntry,
  RoadPavementInputs,
  RoadPavementType,
} from '../types/estimator';
import { formatQty } from '../utils/formatters';
import {
  AppleChevron,
  AppleDisclosure,
  AppleSegmentedControl,
  AppleSwitch,
} from './ApplePrimitives';

export type RoadTradeId =
  | 'road_general'
  | 'road_earthworks'
  | 'road_base'
  | 'road_pavement'
  | 'road_drainage'
  | 'road_appurtenances';

interface RoadCalculatorFormsProps {
  tradeId: RoadTradeId;
  inputs: AnyTradeInputs;
  onChange: (next: AnyTradeInputs) => void;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function nextStationLabel(existing: string[], defaultSpanM = 250): string {
  // Try to parse the last station's ending chainage like "STA 0+250 – 0+500"
  let maxEndM = 0;
  for (const s of existing) {
    const matches = [...s.matchAll(/(\d+)\+(\d{3})/g)];
    for (const m of matches) {
      const meters = parseInt(m[1], 10) * 1000 + parseInt(m[2], 10);
      if (meters > maxEndM) maxEndM = meters;
    }
  }
  const fmt = (m: number) => {
    const km = Math.floor(m / 1000);
    const rem = String(Math.round(m % 1000)).padStart(3, '0');
    return `${km}+${rem}`;
  };
  return `STA ${fmt(maxEndM)} – ${fmt(maxEndM + defaultSpanM)}`;
}

function RoadNumField({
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
            if (!Number.isFinite(parsed)) onChange(0);
            else onChange(min >= 0 && parsed < 0 ? 0 : parsed);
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

function RoadSelectField<T extends string>({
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

function RoadToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onChange(!checked)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onChange(!checked);
        }
      }}
      className="flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-[#F5F5F7] px-3.5 py-2.5 ring-1 ring-black/[0.04] transition-colors hover:bg-[#EFEFF4]"
    >
      <div className="min-w-0">
        <div className="text-xs font-semibold text-[#1D1D1F]">{label}</div>
        {description && <div className="text-[11px] text-[#6E6E73]">{description}</div>}
      </div>
      <div onClick={(e) => e.stopPropagation()}>
        <AppleSwitch checked={checked} onChange={onChange} ariaLabel={label} />
      </div>
    </div>
  );
}

function StationSegmentCard({
  station,
  onChangeStation,
  summary,
  computedLabel,
  isOpen,
  onToggleOpen,
  canDelete,
  onDuplicate,
  onDelete,
  children,
}: {
  station: string;
  onChangeStation: (val: string) => void;
  summary: string;
  computedLabel: string;
  isOpen: boolean;
  onToggleOpen: () => void;
  canDelete: boolean;
  onDuplicate: () => void;
  onDelete: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-2xl bg-white ring-1 ring-black/[0.08] transition-shadow hover:ring-black/[0.14]">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FAFAFC] px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onClick={onToggleOpen}
            className="btn-press flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#6E6E73] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
            title={isOpen ? 'Collapse station row' : 'Expand station row'}
            aria-expanded={isOpen}
          >
            <AppleChevron isOpen={isOpen} className="h-3.5 w-3.5" />
          </button>
          <input
            type="text"
            value={station}
            onChange={(e) => onChangeStation(e.target.value)}
            placeholder="STA 0+000 – 0+250"
            className="apple-input w-44 max-w-full rounded-lg px-2.5 py-1 font-mono-num text-xs font-semibold text-[#0071E3] sm:w-52"
          />
          {!isOpen && (
            <button
              type="button"
              onClick={onToggleOpen}
              className="hidden min-w-0 flex-1 truncate text-left text-xs text-[#6E6E73] hover:text-[#1D1D1F] sm:block"
            >
              {summary}
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="font-mono-num text-[13px] font-medium text-[#1D1D1F]">
            {computedLabel}
          </span>
          <button
            type="button"
            onClick={onDuplicate}
            title="Duplicate segment"
            className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          {canDelete && (
            <button
              type="button"
              onClick={onDelete}
              title="Remove segment"
              className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-[#FFF0F0] hover:text-[#D70015]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
      <AppleDisclosure isOpen={isOpen}>
        <div className="border-t border-black/[0.06] p-3.5">{children}</div>
      </AppleDisclosure>
    </div>
  );
}

export const RoadCalculatorForms: React.FC<RoadCalculatorFormsProps> = ({
  tradeId,
  inputs,
  onChange,
}) => {
  const [openIds, setOpenIds] = useState<Set<string> | null>(null);

  const isRowOpen = (id: string, idx: number, allIds: string[]) => {
    if (openIds === null) return allIds.length <= 2 || idx === 0;
    return openIds.has(id);
  };

  const toggleRow = (id: string, allIds: string[]) => {
    setOpenIds((prev) => {
      const base =
        prev ?? new Set(allIds.length <= 2 ? allIds : allIds.slice(0, 1));
      const next = new Set(base);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const focusNewRow = (id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev ?? []);
      next.add(id);
      return next;
    });
  };

  // ============================================================
  // 1. PART A & B — ROAD GENERAL REQUIREMENTS
  // ============================================================
  if (tradeId === 'road_general') {
    const v = inputs as RoadGeneralInputs;
    const set = (patch: Partial<RoadGeneralInputs>) => onChange({ ...v, ...patch });

    return (
      <div className="space-y-4">
        <div className={`grid grid-cols-1 gap-3 ${v.includeMobDemob ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
          <RoadNumField
            label="Contract Duration"
            value={v.durationMonths}
            onChange={(durationMonths) => set({ durationMonths })}
            unit="mo"
            step={0.5}
            hint={`${Math.round((v.durationMonths || 0) * 30)} calendar days`}
          />
          <RoadNumField
            label="Project Billboards (Item B.5)"
            value={v.billboardCount}
            onChange={(billboardCount) => set({ billboardCount: Math.round(billboardCount) })}
            unit="ea"
            step={1}
            hint="Typical: 2 ea (DPWH + COA)"
          />
          {v.includeMobDemob && (
            <RoadNumField
              label="Mob / Demob Lots (Item B.9)"
              value={v.mobDemobLots}
              onChange={(mobDemobLots) => set({ mobDemobLots })}
              unit="lot"
              step={0.5}
              hint="Heavy equipment low-bed haul"
            />
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <RoadToggleRow
            label="Item A.1.1(8) — Field Office Rental"
            description="Engineer's field office & monthly utilities"
            checked={v.includeFieldOffice}
            onChange={(includeFieldOffice) => set({ includeFieldOffice })}
          />
          <RoadToggleRow
            label="Item B.7(2) — Occupational Safety & Health"
            description="PPE, safety officer, first aid & safety signage"
            checked={v.includeSafetyHealth}
            onChange={(includeSafetyHealth) => set({ includeSafetyHealth })}
          />
          <RoadToggleRow
            label="Item B.8(1) — Traffic Management"
            description="Roadway barricades, traffic cones, blinkers & flagmen"
            checked={v.includeTrafficMgmt}
            onChange={(includeTrafficMgmt) => set({ includeTrafficMgmt })}
          />
          <RoadToggleRow
            label="Item B.9 — Mobilization / Demobilization"
            description="Transport of grader, roller, paver & earthwork fleet"
            checked={v.includeMobDemob}
            onChange={(includeMobDemob) => set({ includeMobDemob })}
          />
        </div>
      </div>
    );
  }

  // ============================================================
  // 2. PART C — ROAD EARTHWORKS (Items 100–105)
  // ============================================================
  if (tradeId === 'road_earthworks') {
    const v = inputs as RoadEarthworksInputs;
    const entries = getRoadEarthworkEntries(v);
    const meta = ROAD_EARTHWORK_LABELS[v.workType];
    const isArea = meta.unit === 'm²';
    const set = (patch: Partial<RoadEarthworksInputs>) => onChange({ ...v, ...patch });
    const setEntries = (next: RoadEarthworkEntry[]) => set({ entries: next });
    const allIds = entries.map((e) => e.id);

    const addSeg = () => {
      const id = makeEntryId('rew');
      const last = entries[entries.length - 1];
      setEntries([
        ...entries,
        {
          id,
          station: nextStationLabel(entries.map((e) => e.station), last?.lengthM || 250),
          lengthM: last?.lengthM || 250,
          widthM: last?.widthM || 9.1,
          avgDepthM: last?.avgDepthM || 0.4,
        },
      ]);
      focusNewRow(id);
    };

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <RoadSelectField<RoadEarthworkType>
            label="DPWH Part C Pay Item"
            value={v.workType}
            onChange={(workType) => set({ workType })}
            options={[
              { value: 'clearing_grubbing', label: 'Item 100(1) — Clearing & Grubbing (m² / ha)' },
              { value: 'removal_pavement', label: 'Item 101(3)b — Removal of Existing Pavement (m²)' },
              { value: 'surplus_excavation', label: 'Item 102(2) — Surplus Common / Rock Excavation (m³)' },
              { value: 'embankment', label: 'Item 104(1)a / (2)a — Roadway Embankment (m³)' },
              { value: 'subgrade_prep', label: 'Item 105(1)a — Subgrade Preparation (m²)' },
            ]}
          />

          {v.workType === 'surplus_excavation' && (
            <RoadSelectField<'common' | 'soft_rock' | 'borrow_haul'>
              label="Excavation Soil Class"
              value={v.soilCondition === 'soft_rock' ? 'soft_rock' : 'common'}
              onChange={(soilCondition) => set({ soilCondition })}
              options={[
                { value: 'common', label: 'Item 102(2) — Common Soil (1.0×)' },
                { value: 'soft_rock', label: 'Item 102(3)a — Soft Rock / Ripping (1.55×)' },
              ]}
            />
          )}

          {v.workType === 'embankment' && (
            <RoadSelectField<'common' | 'soft_rock' | 'borrow_haul'>
              label="Embankment Fill Source"
              value={v.soilCondition === 'borrow_haul' ? 'borrow_haul' : 'common'}
              onChange={(soilCondition) => set({ soilCondition })}
              options={[
                { value: 'borrow_haul', label: 'Item 104(2)a — Imported Selected Borrow (w/ Fill Purchase)' },
                { value: 'common', label: 'Item 104(1)a — Reuse from Roadway Cut (Haul & Compact Only)' },
              ]}
            />
          )}
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="apple-caption text-[11px] font-semibold text-[#6E6E73]">
              Road Stationing Schedule ({entries.length} Segment{entries.length === 1 ? '' : 's'})
            </span>
            <button
              type="button"
              onClick={addSeg}
              className="btn-press inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold border border-black/10 bg-white text-[#1D1D1F] hover:bg-black/[0.03]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Station Segment
            </button>
          </div>

          {entries.map((row, idx) => {
            const qty = isArea ? row.lengthM * row.widthM : row.lengthM * row.widthM * row.avgDepthM;
            const patchRow = (p: Partial<RoadEarthworkEntry>) =>
              setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));
            return (
              <StationSegmentCard
                key={row.id}
                station={row.station}
                onChangeStation={(station) => patchRow({ station })}
                summary={
                  isArea
                    ? `L ${row.lengthM}m × W ${row.widthM}m`
                    : `L ${row.lengthM}m × W ${row.widthM}m × Avg Depth ${row.avgDepthM}m`
                }
                computedLabel={`${formatQty(r2(qty))} ${meta.unit}`}
                isOpen={isRowOpen(row.id, idx, allIds)}
                onToggleOpen={() => toggleRow(row.id, allIds)}
                canDelete={entries.length > 1}
                onDuplicate={() => {
                  const id = makeEntryId('rew');
                  setEntries([
                    ...entries,
                    {
                      ...row,
                      id,
                      station: nextStationLabel(entries.map((e) => e.station), row.lengthM || 250),
                    },
                  ]);
                  focusNewRow(id);
                }}
                onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
              >
                <div className={`grid grid-cols-2 gap-2.5 ${isArea ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
                  <RoadNumField
                    compact
                    label="Segment Length"
                    value={row.lengthM}
                    onChange={(lengthM) => patchRow({ lengthM })}
                    unit="m"
                    step={5}
                  />
                  <RoadNumField
                    compact
                    label="Roadway + Shoulder Width"
                    value={row.widthM}
                    onChange={(widthM) => patchRow({ widthM })}
                    unit="m"
                    step={0.1}
                  />
                  {!isArea && (
                    <RoadNumField
                      compact
                      label={v.workType === 'embankment' ? 'Avg Fill Depth' : 'Avg Cut Depth'}
                      value={row.avgDepthM}
                      onChange={(avgDepthM) => patchRow({ avgDepthM })}
                      unit="m"
                      step={0.05}
                    />
                  )}
                </div>
              </StationSegmentCard>
            );
          })}
        </div>

        {v.workType === 'embankment' && v.soilCondition === 'borrow_haul' && (
          <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-2">
            <RoadNumField
              label="Borrow Shrinkage / Compaction Factor"
              value={v.compactionFactor}
              onChange={(compactionFactor) => set({ compactionFactor })}
              unit="×"
              step={0.05}
              min={1}
              hint="DPWH typical: 1.20–1.25 loose m³ per compacted m³"
            />
          </div>
        )}
      </div>
    );
  }

  // ============================================================
  // 3. PART D — AGGREGATE SUBBASE & BASE COURSES (Items 200/201)
  // ============================================================
  if (tradeId === 'road_base') {
    const v = inputs as RoadBaseInputs;
    const entries = getRoadBaseEntries(v);
    const set = (patch: Partial<RoadBaseInputs>) => onChange({ ...v, ...patch });
    const setEntries = (next: RoadBaseEntry[]) => set({ entries: next });
    const allIds = entries.map((e) => e.id);

    const addSeg = () => {
      const id = makeEntryId('rb');
      const last = entries[entries.length - 1];
      setEntries([
        ...entries,
        {
          id,
          station: nextStationLabel(entries.map((e) => e.station), last?.lengthM || 250),
          lengthM: last?.lengthM || 250,
          widthM: last?.widthM || 9.1,
          thicknessM: last?.thicknessM || (v.courseType === 'item_200_subbase' ? 0.2 : 0.15),
        },
      ]);
      focusNewRow(id);
    };

    return (
      <div className="space-y-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[#1D1D1F]">DPWH Part D Course Layer</span>
          <AppleSegmentedControl<RoadBaseCourseType>
            ariaLabel="DPWH Part D Course Layer"
            value={v.courseType}
            onChange={(courseType) => set({ courseType })}
            options={[
              { value: 'item_200_subbase', label: 'Item 200(1) — Aggregate Subbase' },
              { value: 'item_201_base', label: 'Item 201(1) — Aggregate Base Course' },
            ]}
          />
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="apple-caption text-[11px] font-semibold text-[#6E6E73]">
              Station Segments — {ROAD_BASE_LABELS[v.courseType].short}
            </span>
            <button
              type="button"
              onClick={addSeg}
              className="btn-press inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold border border-black/10 bg-white text-[#1D1D1F] hover:bg-black/[0.03]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Station Segment
            </button>
          </div>

          {entries.map((row, idx) => {
            const vol = row.lengthM * row.widthM * row.thicknessM;
            const patchRow = (p: Partial<RoadBaseEntry>) =>
              setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));
            return (
              <StationSegmentCard
                key={row.id}
                station={row.station}
                onChangeStation={(station) => patchRow({ station })}
                summary={`L ${row.lengthM}m × W ${row.widthM}m × t ${row.thicknessM}m`}
                computedLabel={`${formatQty(r2(vol))} m³`}
                isOpen={isRowOpen(row.id, idx, allIds)}
                onToggleOpen={() => toggleRow(row.id, allIds)}
                canDelete={entries.length > 1}
                onDuplicate={() => {
                  const id = makeEntryId('rb');
                  setEntries([
                    ...entries,
                    {
                      ...row,
                      id,
                      station: nextStationLabel(entries.map((e) => e.station), row.lengthM || 250),
                    },
                  ]);
                  focusNewRow(id);
                }}
                onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
              >
                <div className="grid grid-cols-3 gap-2.5">
                  <RoadNumField
                    compact
                    label="Length"
                    value={row.lengthM}
                    onChange={(lengthM) => patchRow({ lengthM })}
                    unit="m"
                    step={5}
                  />
                  <RoadNumField
                    compact
                    label="Roadway Width"
                    value={row.widthM}
                    onChange={(widthM) => patchRow({ widthM })}
                    unit="m"
                    step={0.1}
                  />
                  <RoadNumField
                    compact
                    label="Compacted Thick"
                    value={row.thicknessM}
                    onChange={(thicknessM) => patchRow({ thicknessM })}
                    unit="m"
                    step={0.05}
                  />
                </div>
              </StationSegmentCard>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-2">
          <RoadNumField
            label="Loose-to-Compacted Factor"
            value={v.compactionFactor}
            onChange={(compactionFactor) => set({ compactionFactor })}
            unit="×"
            step={0.05}
            min={1}
            hint="DPWH DUPA standard: 1.25× loose delivery"
          />
          <RoadNumField
            label="Spillage / Waste Allowance"
            value={v.wastePct}
            onChange={(wastePct) => set({ wastePct })}
            unit="%"
            step={1}
          />
        </div>
      </div>
    );
  }

  // ============================================================
  // 4. PART E — PCCP (Item 311) & ASPHALT (Item 310 + 301/302)
  // ============================================================
  if (tradeId === 'road_pavement') {
    const v = inputs as RoadPavementInputs;
    const entries = getRoadPavementEntries(v);
    const set = (patch: Partial<RoadPavementInputs>) => onChange({ ...v, ...patch });
    const setEntries = (next: RoadPavementEntry[]) => set({ entries: next });
    const allIds = entries.map((e) => e.id);

    const addSeg = () => {
      const id = makeEntryId('rp');
      const last = entries[entries.length - 1];
      setEntries([
        ...entries,
        {
          id,
          station: nextStationLabel(entries.map((e) => e.station), last?.lengthM || 250),
          lengthM: last?.lengthM || 250,
          carriagewayWidthM: last?.carriagewayWidthM || 6.1,
          lanes: last?.lanes || 2,
        },
      ]);
      focusNewRow(id);
    };

    return (
      <div className="space-y-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[#1D1D1F]">Surface Course System</span>
          <AppleSegmentedControl<RoadPavementType>
            ariaLabel="Surface Course System"
            value={v.pavementType}
            onChange={(pavementType) => set({ pavementType })}
            options={[
              { value: 'pccp_311', label: 'Item 311 — Concrete Road (PCCP)' },
              { value: 'asphalt_310', label: 'Item 310 — Hot-Laid Asphalt' },
            ]}
          />
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="apple-caption text-[11px] font-semibold text-[#6E6E73]">
              Carriageway Station Segments ({entries.length})
            </span>
            <button
              type="button"
              onClick={addSeg}
              className="btn-press inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold border border-black/10 bg-white text-[#1D1D1F] hover:bg-black/[0.03]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Station Segment
            </button>
          </div>

          {entries.map((row, idx) => {
            const area = row.lengthM * row.carriagewayWidthM;
            const patchRow = (p: Partial<RoadPavementEntry>) =>
              setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));
            return (
              <StationSegmentCard
                key={row.id}
                station={row.station}
                onChangeStation={(station) => patchRow({ station })}
                summary={
                  v.pavementType === 'pccp_311'
                    ? `L ${row.lengthM}m × W ${row.carriagewayWidthM}m (${row.lanes}-Lane)`
                    : `L ${row.lengthM}m × W ${row.carriagewayWidthM}m`
                }
                computedLabel={`${formatQty(r2(area))} m²`}
                isOpen={isRowOpen(row.id, idx, allIds)}
                onToggleOpen={() => toggleRow(row.id, allIds)}
                canDelete={entries.length > 1}
                onDuplicate={() => {
                  const id = makeEntryId('rp');
                  setEntries([
                    ...entries,
                    {
                      ...row,
                      id,
                      station: nextStationLabel(entries.map((e) => e.station), row.lengthM || 250),
                    },
                  ]);
                  focusNewRow(id);
                }}
                onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
              >
                <div className={`grid gap-2.5 ${v.pavementType === 'pccp_311' ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  <RoadNumField
                    compact
                    label="Road Length"
                    value={row.lengthM}
                    onChange={(lengthM) => patchRow({ lengthM })}
                    unit="m"
                    step={5}
                  />
                  <RoadNumField
                    compact
                    label="Carriageway Width"
                    value={row.carriagewayWidthM}
                    onChange={(carriagewayWidthM) => patchRow({ carriagewayWidthM })}
                    unit="m"
                    step={0.1}
                  />
                  {v.pavementType === 'pccp_311' && (
                    <RoadNumField
                      compact
                      label="Traffic Lanes"
                      value={row.lanes}
                      onChange={(lanes) => patchRow({ lanes: Math.max(1, Math.round(lanes)) })}
                      unit="ln"
                      step={1}
                      min={1}
                    />
                  )}
                </div>
              </StationSegmentCard>
            );
          })}
        </div>

        {v.pavementType === 'pccp_311' ? (
          <div className="space-y-3 border-t border-black/[0.06] pt-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <RoadSelectField<string>
                label="PCCP Thickness (DPWH Item 311)"
                value={String(v.pccpThicknessM)}
                onChange={(val) => set({ pccpThicknessM: parseFloat(val) as PccpThicknessM })}
                options={[
                  { value: '0.15', label: '0.15m — Brgy / Alley (311(1)a)' },
                  { value: '0.2', label: '0.20m — Farm-to-Market (311(1)b)' },
                  { value: '0.23', label: '0.23m — Municipal / City (311(1)c)' },
                  { value: '0.25', label: '0.25m — Collector Road (311(1)d)' },
                  { value: '0.28', label: '0.28m — National Hwy (311(1)e)' },
                  { value: '0.3', label: '0.30m — Heavy Arterial (311(1)f)' },
                ]}
              />
              <RoadSelectField<string>
                label="Curing Spec (Flexural 550 psi)"
                value={String(v.curingDays)}
                onChange={(val) => set({ curingDays: (val === '7' ? 7 : 14) as 7 | 14 })}
                options={[
                  { value: '14', label: '14 Days Standard (9.5 bags/m³)' },
                  { value: '7', label: '7 Days Fast-Track (10.5 bags/m³)' },
                ]}
              />
              <RoadNumField
                label="Transverse Joint Spacing"
                value={v.jointSpacingM}
                onChange={(jointSpacingM) => set({ jointSpacingM })}
                unit="m"
                step={0.5}
                min={2.5}
                hint="Typical PCCP contraction bay length (4.5 m)"
              />
              <RoadNumField
                label="Concrete Waste Allowance"
                value={v.wastePct}
                onChange={(wastePct) => set({ wastePct })}
                unit="%"
                step={1}
                hint="Typical site batching / placement waste (5%)"
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <RoadToggleRow
                label="Ready-Mix Concrete (Class P)"
                description="Use transit-mix instead of site batching"
                checked={v.useReadyMix}
                onChange={(useReadyMix) => set({ useReadyMix })}
              />
              <RoadToggleRow
                label="Dowels & Tie Bars"
                description="Transverse Ø25–32mm + Ø16mm ties"
                checked={v.includeDowelsAndTies}
                onChange={(includeDowelsAndTies) => set({ includeDowelsAndTies })}
              />
              <RoadToggleRow
                label="Curing, Sealant & Steel Forms"
                description="Curing compound, joint sealant & side forms"
                checked={v.includeCuringAndSealant}
                onChange={(includeCuringAndSealant) => set({ includeCuringAndSealant })}
              />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-3">
            <RoadSelectField<string>
              label="Compacted Asphalt Thickness"
              value={String(v.asphaltThicknessMm)}
              onChange={(val) => set({ asphaltThicknessMm: parseInt(val, 10) as AsphaltThicknessMm })}
              options={[
                { value: '50', label: '50 mm — Overlay / Standard (310(1)c)' },
                { value: '75', label: '75 mm — Heavy Traffic (310(1)d)' },
                { value: '100', label: '100 mm — Full-Depth Arterial (310(1)e)' },
              ]}
            />
            <RoadSelectField<'none' | 'prime_301' | 'tack_302'>
              label="Bituminous Prime / Tack Coat"
              value={v.coatType}
              onChange={(coatType) => set({ coatType })}
              options={[
                { value: 'prime_301', label: 'Item 301(1)b — Prime Coat (1.2 L/m², on Base)' },
                { value: 'tack_302', label: 'Item 302(2) — Tack Coat (0.5 L/m², Overlay)' },
                { value: 'none', label: 'None (Asphalt Mix Only)' },
              ]}
            />
            <RoadNumField
              label="Mix Waste Allowance"
              value={v.wastePct}
              onChange={(wastePct) => set({ wastePct })}
              unit="%"
              step={1}
            />
          </div>
        )}
      </div>
    );
  }

  // ============================================================
  // 5. PART G — DRAINAGE & SLOPE PROTECTION (500, 505, 506)
  // ============================================================
  if (tradeId === 'road_drainage') {
    const v = inputs as RoadDrainageInputs;
    const entries = getRoadDrainageEntries(v);
    const isRcpc = v.drainageType === 'rcpc_500';
    const set = (patch: Partial<RoadDrainageInputs>) => onChange({ ...v, ...patch });
    const setEntries = (next: RoadDrainageEntry[]) => set({ entries: next });
    const allIds = entries.map((e) => e.id);

    const addSeg = () => {
      const id = makeEntryId('rd');
      const last = entries[entries.length - 1];
      setEntries([
        ...entries,
        {
          id,
          station: isRcpc
            ? `STA 0+${String((entries.length + 1) * 150).padStart(3, '0')} Cross Drain`
            : nextStationLabel(entries.map((e) => e.station), last?.lengthM || 100),
          lengthM: isRcpc ? last?.lengthM || 10 : last?.lengthM || 100,
          barrels: last?.barrels || 1,
          heightM: last?.heightM || 2.0,
          avgThicknessM: last?.avgThicknessM || 0.55,
        },
      ]);
      focusNewRow(id);
    };

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <RoadSelectField<RoadDrainageType>
            label="DPWH Part G Structure Type"
            value={v.drainageType}
            onChange={(drainageType) => set({ drainageType })}
            options={[
              { value: 'rcpc_500', label: 'Item 500(1) — RCPC Pipe Culvert (Class IV, l.m.)' },
              { value: 'grouted_riprap_505', label: 'Item 505(2)a — Grouted Riprap Class A (m³)' },
              { value: 'stone_masonry_506', label: 'Item 506(1) — Stone Masonry Slope Wall (m³)' },
            ]}
          />
          {isRcpc ? (
            <RoadSelectField<string>
              label="RCPC Pipe Diameter (Class IV)"
              value={String(v.rcpcDiameterMm)}
              onChange={(val) => set({ rcpcDiameterMm: parseInt(val, 10) as RcpcDiameterMm })}
              options={[
                { value: '610', label: '610 mm Ø (24") — Item 500(1)b1' },
                { value: '910', label: '910 mm Ø (36") — Item 500(1)b3 (Standard)' },
                { value: '1070', label: '1070 mm Ø (42") — Item 500(1)b4' },
                { value: '1220', label: '1220 mm Ø (48") — Item 500(1)b5' },
              ]}
            />
          ) : (
            <RoadNumField
              label="Material Waste Allowance"
              value={v.wastePct}
              onChange={(wastePct) => set({ wastePct })}
              unit="%"
              step={1}
            />
          )}
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="apple-caption text-[11px] font-semibold text-[#6E6E73]">
              {ROAD_DRAINAGE_LABELS[v.drainageType].short} Schedule ({entries.length})
            </span>
            <button
              type="button"
              onClick={addSeg}
              className="btn-press inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold border border-black/10 bg-white text-[#1D1D1F] hover:bg-black/[0.03]"
            >
              <Plus className="h-3.5 w-3.5" />
              {isRcpc ? 'Add Crossing' : 'Add Slope Segment'}
            </button>
          </div>

          {entries.map((row, idx) => {
            const qty = isRcpc
              ? row.lengthM * Math.max(1, row.barrels)
              : row.lengthM * row.heightM * row.avgThicknessM * Math.max(1, row.barrels);
            const patchRow = (p: Partial<RoadDrainageEntry>) =>
              setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));
            return (
              <StationSegmentCard
                key={row.id}
                station={row.station}
                onChangeStation={(station) => patchRow({ station })}
                summary={
                  isRcpc
                    ? `${row.barrels} barrel(s) × ${row.lengthM}m`
                    : `${row.barrels}× L ${row.lengthM}m × H ${row.heightM}m × t ${row.avgThicknessM}m`
                }
                computedLabel={`${formatQty(r2(qty))} ${ROAD_DRAINAGE_LABELS[v.drainageType].unit}`}
                isOpen={isRowOpen(row.id, idx, allIds)}
                onToggleOpen={() => toggleRow(row.id, allIds)}
                canDelete={entries.length > 1}
                onDuplicate={() => {
                  const id = makeEntryId('rd');
                  setEntries([...entries, { ...row, id, station: `${row.station} (Copy)` }]);
                  focusNewRow(id);
                }}
                onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
              >
                {isRcpc ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <RoadNumField
                      compact
                      label="Crossing Pipe Length"
                      value={row.lengthM}
                      onChange={(lengthM) => patchRow({ lengthM })}
                      unit="l.m."
                      step={1}
                    />
                    <RoadNumField
                      compact
                      label="Pipe Barrels"
                      value={row.barrels}
                      onChange={(barrels) => patchRow({ barrels: Math.max(1, Math.round(barrels)) })}
                      unit="lines"
                      step={1}
                      min={1}
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <RoadNumField
                      compact
                      label="Slope Length"
                      value={row.lengthM}
                      onChange={(lengthM) => patchRow({ lengthM })}
                      unit="m"
                      step={5}
                    />
                    <RoadNumField
                      compact
                      label="Slope Height"
                      value={row.heightM}
                      onChange={(heightM) => patchRow({ heightM })}
                      unit="m"
                      step={0.1}
                    />
                    <RoadNumField
                      compact
                      label="Avg Thickness"
                      value={row.avgThicknessM}
                      onChange={(avgThicknessM) => patchRow({ avgThicknessM })}
                      unit="m"
                      step={0.05}
                    />
                    <RoadNumField
                      compact
                      label="Sides"
                      value={row.barrels}
                      onChange={(barrels) => patchRow({ barrels: Math.max(1, Math.round(barrels)) })}
                      unit="nos"
                      step={1}
                      min={1}
                    />
                  </div>
                )}
              </StationSegmentCard>
            );
          })}
        </div>

        {isRcpc && (
          <div className="grid grid-cols-1 gap-2.5 border-t border-black/[0.06] pt-3.5 sm:grid-cols-2">
            <RoadToggleRow
              label="Include Trench Excavation & Bedding (Item 103)"
              description="Adds backhoe trenching, backfill & granular bedding"
              checked={v.includeTrenchExcavation}
              onChange={(includeTrenchExcavation) => set({ includeTrenchExcavation })}
            />
            <RoadToggleRow
              label="Include Concrete Headwall Pairs"
              description="Class A inlet/outlet headwall concrete allowance"
              checked={v.includeHeadwalls}
              onChange={(includeHeadwalls) => set({ includeHeadwalls })}
            />
          </div>
        )}
      </div>
    );
  }

  // ============================================================
  // 6. PART H — CURBS, SIDEWALKS, GUARDRAIL & MARKINGS (600–612)
  // ============================================================
  const v = inputs as RoadAppurtenancesInputs;
  const entries = getRoadAppurtenanceEntries(v);
  const meta = ROAD_APPURTENANCE_LABELS[v.appurtenanceType];
  const set = (patch: Partial<RoadAppurtenancesInputs>) => onChange({ ...v, ...patch });
  const setEntries = (next: RoadAppurtenanceEntry[]) => set({ entries: next });
  const allIds = entries.map((e) => e.id);

  const addSeg = () => {
    const id = makeEntryId('ra');
    const last = entries[entries.length - 1];
    setEntries([
      ...entries,
      {
        id,
        station: nextStationLabel(entries.map((e) => e.station), last?.lengthM || 250),
        lengthM: last?.lengthM || 250,
        sides: last?.sides || 2,
        widthM: last?.widthM || 1.2,
        directAreaSqm: 0,
      },
    ]);
    focusNewRow(id);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <RoadSelectField<RoadAppurtenanceType>
          label="DPWH Part H Miscellaneous Structure"
          value={v.appurtenanceType}
          onChange={(appurtenanceType) => set({ appurtenanceType })}
          options={[
            { value: 'curb_gutter_600', label: 'Item 600(4) — Concrete Curb & Gutter (l.m.)' },
            { value: 'sidewalk_601', label: 'Item 601(1) — Concrete Sidewalk (m²)' },
            { value: 'guardrail_603', label: 'Item 603(3)a1 — Metal Beam Guardrail (l.m.)' },
            { value: 'thermo_markings_612', label: 'Item 612(1)/(2) — Thermoplastic Markings (m²)' },
          ]}
        />

        {v.appurtenanceType === 'sidewalk_601' && (
          <RoadSelectField<string>
            label="Sidewalk Slab Thickness"
            value={String(v.sidewalkThicknessM)}
            onChange={(val) => set({ sidewalkThicknessM: (val === '0.15' ? 0.15 : 0.1) as 0.1 | 0.15 })}
            options={[
              { value: '0.1', label: '100 mm — Standard Pedestrian Sidewalk' },
              { value: '0.15', label: '150 mm — Heavy / Driveway Crossing' },
            ]}
          />
        )}

        {v.appurtenanceType === 'thermo_markings_612' && (
          <RoadSelectField<RoadMarkingPattern>
            label="Pavement Marking Pattern"
            value={v.markingPattern}
            onChange={(markingPattern) => set({ markingPattern })}
            options={(Object.keys(ROAD_MARKING_PATTERN_LABELS) as RoadMarkingPattern[]).map((k) => ({
              value: k,
              label: ROAD_MARKING_PATTERN_LABELS[k],
            }))}
          />
        )}
      </div>

      {v.appurtenanceType === 'thermo_markings_612' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <RoadSelectField<'white_612_1' | 'yellow_612_2' | 'both_white_yellow'>
            label="Thermoplastic Color Spec"
            value={v.markingColor}
            onChange={(markingColor) => set({ markingColor })}
            options={[
              { value: 'both_white_yellow', label: 'Item 612(1)/(2) — White Edge + Yellow Center (70/30)' },
              { value: 'white_612_1', label: 'Item 612(1) — All White Reflectorized' },
              { value: 'yellow_612_2', label: 'Item 612(2) — All Yellow Reflectorized' },
            ]}
          />
          <RoadNumField
            label="Material Waste Allowance"
            value={v.wastePct}
            onChange={(wastePct) => set({ wastePct })}
            unit="%"
            step={1}
          />
        </div>
      )}

      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="apple-caption text-[11px] font-semibold text-[#6E6E73]">
            {meta.short} Station Schedule ({entries.length})
          </span>
          <button
            type="button"
            onClick={addSeg}
            className="btn-press inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold border border-black/10 bg-white text-[#1D1D1F] hover:bg-black/[0.03]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Segment
          </button>
        </div>

        {entries.map((row, idx) => {
          let qty = 0;
          if (v.appurtenanceType === 'curb_gutter_600' || v.appurtenanceType === 'guardrail_603') {
            qty = row.lengthM * row.sides;
          } else if (v.appurtenanceType === 'sidewalk_601') {
            qty = row.lengthM * (row.widthM || 1.2) * row.sides;
          } else if (v.markingPattern === 'centerline_edge') {
            qty = row.lengthM * 0.4;
          } else if (v.markingPattern === 'centerline_only') {
            qty = row.lengthM * 0.15;
          } else if (v.markingPattern === 'pedestrian_crossing') {
            qty = row.directAreaSqm > 0 ? row.directAreaSqm : row.lengthM * (row.widthM || 3.0) * 0.5;
          } else {
            qty = row.directAreaSqm > 0 ? row.directAreaSqm : row.lengthM * (row.widthM || 0.15);
          }

          const patchRow = (p: Partial<RoadAppurtenanceEntry>) =>
            setEntries(entries.map((e) => (e.id === row.id ? { ...e, ...p } : e)));

          return (
            <StationSegmentCard
              key={row.id}
              station={row.station}
              onChangeStation={(station) => patchRow({ station })}
              summary={
                v.appurtenanceType === 'thermo_markings_612'
                  ? `L ${row.lengthM}m`
                  : `${row.sides} side(s) × L ${row.lengthM}m`
              }
              computedLabel={`${formatQty(r2(qty))} ${meta.unit}`}
              isOpen={isRowOpen(row.id, idx, allIds)}
              onToggleOpen={() => toggleRow(row.id, allIds)}
              canDelete={entries.length > 1}
              onDuplicate={() => {
                const id = makeEntryId('ra');
                setEntries([
                  ...entries,
                  {
                    ...row,
                    id,
                    station: nextStationLabel(entries.map((e) => e.station), row.lengthM || 250),
                  },
                ]);
                focusNewRow(id);
              }}
              onDelete={() => setEntries(entries.filter((e) => e.id !== row.id))}
            >
              {v.appurtenanceType === 'curb_gutter_600' || v.appurtenanceType === 'guardrail_603' ? (
                <div className="grid grid-cols-2 gap-2.5">
                  <RoadNumField
                    compact
                    label="Road Segment Length"
                    value={row.lengthM}
                    onChange={(lengthM) => patchRow({ lengthM })}
                    unit="m"
                    step={5}
                  />
                  <RoadSelectField<string>
                    compact
                    label="Road Sides"
                    value={String(row.sides)}
                    onChange={(val) => patchRow({ sides: val === '2' ? 2 : 1 })}
                    options={[
                      { value: '2', label: 'Both Sides (2×)' },
                      { value: '1', label: 'Single Side (1×)' },
                    ]}
                  />
                </div>
              ) : v.appurtenanceType === 'sidewalk_601' ? (
                <div className="grid grid-cols-3 gap-2.5">
                  <RoadNumField
                    compact
                    label="Length"
                    value={row.lengthM}
                    onChange={(lengthM) => patchRow({ lengthM })}
                    unit="m"
                    step={5}
                  />
                  <RoadNumField
                    compact
                    label="Sidewalk Width"
                    value={row.widthM}
                    onChange={(widthM) => patchRow({ widthM })}
                    unit="m"
                    step={0.1}
                  />
                  <RoadSelectField<string>
                    compact
                    label="Sides"
                    value={String(row.sides)}
                    onChange={(val) => patchRow({ sides: val === '2' ? 2 : 1 })}
                    options={[
                      { value: '2', label: 'Both (2×)' },
                      { value: '1', label: 'One (1×)' },
                    ]}
                  />
                </div>
              ) : v.markingPattern === 'centerline_edge' || v.markingPattern === 'centerline_only' ? (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <RoadNumField
                    compact
                    label="Marked Road Length"
                    value={row.lengthM}
                    onChange={(lengthM) => patchRow({ lengthM })}
                    unit="l.m."
                    step={10}
                  />
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2.5">
                  <RoadNumField
                    compact
                    label="Length"
                    value={row.lengthM}
                    onChange={(lengthM) => patchRow({ lengthM })}
                    unit="m"
                    step={1}
                  />
                  <RoadNumField
                    compact
                    label="Width"
                    value={row.widthM}
                    onChange={(widthM) => patchRow({ widthM })}
                    unit="m"
                    step={0.1}
                  />
                  <RoadNumField
                    compact
                    label="Or Direct Area"
                    value={row.directAreaSqm}
                    onChange={(directAreaSqm) => patchRow({ directAreaSqm })}
                    unit="m²"
                    step={1}
                  />
                </div>
              )}
            </StationSegmentCard>
          );
        })}
      </div>

      {v.appurtenanceType !== 'thermo_markings_612' && (
        <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3.5 sm:grid-cols-3">
          <RoadNumField
            label="Waste Allowance"
            value={v.wastePct}
            onChange={(wastePct) => set({ wastePct })}
            unit="%"
            step={1}
          />
        </div>
      )}
    </div>
  );
};
