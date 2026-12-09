import React, { useState } from 'react';
import {
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  Link2,
  Printer,
  Route,
  Scissors,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ALL_DIVISIONS, DIVISION_META } from '../data/tradesMeta';
import {
  MANUAL_CUTS_BOQ_ITEM_ID,
  type EvaluatedEstimateItem,
} from '../engine/projectSummary';
import type {
  CSADivision,
  DpwhMarkupConfig,
  EstimationMode,
  PrivateMarkupConfig,
  ProjectCostSummary,
  ProjectEstimate,
} from '../types/estimator';
import { exportBoqCsv } from '../utils/exporters';
import { formatPHP, formatQty } from '../utils/formatters';
import {
  AppleChevron,
  AppleDisclosure,
  AppleSegmentedControl,
  AppleSwitch,
} from './ApplePrimitives';

interface EstimateBoqViewProps {
  project: ProjectEstimate;
  evaluatedItems: EvaluatedEstimateItem[];
  summary: ProjectCostSummary;
  onChangeMode: (mode: EstimationMode) => void;
  onUpdatePrivateConfig: (patch: Partial<PrivateMarkupConfig>) => void;
  onUpdateDpwhConfig: (patch: Partial<DpwhMarkupConfig>) => void;
  onEditItem?: (itemId: string) => void;
  onDuplicateItem: (itemId: string) => void;
  onDeleteItem: (itemId: string) => void;
  onLoadSampleProject: () => void;
  onLoadSampleRoadProject?: () => void;
  onJumpToCalculators?: () => void;
  onAddFromPriceBook?: () => void;
  onJumpToCuttingList?: () => void;
  onNotify: (msg: string) => void;
}

const DIVISIONS: CSADivision[] = ALL_DIVISIONS;

function SmallPctInput({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] font-medium text-[#6E6E73]">{label}</span>
      <div className="relative flex items-center">
        <input
          type="number"
          min={0}
          max={100}
          step={0.5}
          disabled={disabled}
          value={Number.isFinite(value) ? value : 0}
          onChange={(e) => {
            const p = parseFloat(e.target.value);
            onChange(Number.isFinite(p) ? Math.max(0, p) : 0);
          }}
          className="apple-input w-full rounded-xl px-2.5 py-1.5 pr-7 font-mono-num text-xs font-medium disabled:bg-[#F2F2F7] disabled:text-[#86868B]"
        />
        <span className="pointer-events-none absolute right-2.5 text-[11px] text-[#86868B]">%</span>
      </div>
    </label>
  );
}

export const EstimateBoqView: React.FC<EstimateBoqViewProps> = ({
  project,
  evaluatedItems,
  summary,
  onChangeMode,
  onUpdatePrivateConfig,
  onUpdateDpwhConfig,
  onEditItem,
  onDuplicateItem,
  onDeleteItem,
  onLoadSampleProject,
  onLoadSampleRoadProject,
  onJumpToCalculators,
  onAddFromPriceBook,
  onJumpToCuttingList,
  onNotify,
}) => {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const isDpwh = project.mode === 'dpwh';

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const hasSyncedRebar = (ev: EvaluatedEstimateItem) =>
    ev.takeoff.materials.some(
      (m) => String(m.priceId ?? '').startsWith('rebar_') && m.note?.startsWith('Cutting List synced')
    );

  const renderExpandedDetails = (ev: EvaluatedEstimateItem) => (
    <div className="px-4 py-3.5 sm:px-6">
      {ev.takeoff.markBreakdown.length > 0 && (
        <div className="mb-3 rounded-xl bg-white p-3 ring-1 ring-black/[0.06]">
          <div className="apple-caption mb-1.5 text-[10px] font-semibold uppercase text-[#6E6E73]">
            Structure Marks Breakdown ({ev.takeoff.markBreakdown.length})
          </div>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {ev.takeoff.markBreakdown.map((mb) => (
              <div
                key={mb.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-[#F5F5F7] px-2.5 py-1.5 text-[11px]"
              >
                <span className="truncate text-[#515154]">
                  <strong className="font-mono-num text-[#0071E3]">{mb.mark}</strong>{' '}
                  ({mb.elementLabel}: {mb.detail})
                </span>
                <span className="shrink-0 font-mono-num font-semibold text-[#1D1D1F]">
                  {formatQty(mb.qty)} {mb.unit}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <div className="apple-caption mb-1.5 text-[10px] font-semibold uppercase text-[#6E6E73]">
            Materials
          </div>
          {ev.takeoff.materials.length === 0 ? (
            <div className="text-[11px] text-[#86868B]">None</div>
          ) : (
            <ul className="space-y-1 text-[11px]">
              {ev.takeoff.materials.map((m, idx) => (
                <li key={idx} className="flex justify-between gap-2 text-[#515154]">
                  <div>
                    <span>
                      {m.name} ({formatQty(m.orderQty)} {m.unit})
                    </span>
                    {m.note && String(m.priceId ?? '').startsWith('rebar_') && (
                      <div className="text-[10px] text-[#1D8348]">{m.note}</div>
                    )}
                  </div>
                  <span className="shrink-0 font-mono-num font-medium text-[#1D1D1F]">
                    {formatPHP(m.total)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <div className="apple-caption mb-1.5 text-[10px] font-semibold uppercase text-[#6E6E73]">
            Labor &amp; Equipment
          </div>
          <ul className="space-y-1 text-[11px]">
            {ev.takeoff.labor.map((l, idx) => (
              <li key={idx} className="flex justify-between gap-2 text-[#515154]">
                <span>{l.role}</span>
                <span className="shrink-0 font-mono-num font-medium text-[#1D1D1F]">
                  {formatPHP(l.total)}
                </span>
              </li>
            ))}
            {ev.takeoff.equipment.map((eq, idx) => (
              <li key={idx} className="flex justify-between gap-2 text-[#6E6E73]">
                <span>{eq.name}</span>
                <span className="shrink-0 font-mono-num font-medium text-[#1D1D1F]">
                  {formatPHP(eq.total)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );

  const renderItemActions = (ev: EvaluatedEstimateItem) => {
    if (ev.item.id === MANUAL_CUTS_BOQ_ITEM_ID) {
      if (!onJumpToCuttingList) return null;
      return (
        <button
          type="button"
          onClick={onJumpToCuttingList}
          className="btn-press inline-flex items-center gap-1 rounded-full bg-[#EDF9F1] px-2.5 py-1 text-[11px] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20 hover:bg-[#DEF5E6]"
          title="Edit custom bars in Cutting List"
        >
          <Scissors className="h-3 w-3" />
          Cutting List
        </button>
      );
    }

    return (
      <div className="inline-flex items-center gap-0.5">
        {onEditItem && (
          <button
            type="button"
            onClick={() => onEditItem(ev.item.id)}
            className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-black/[0.06] hover:text-[#0071E3]"
            title="Edit in calculator"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => onDuplicateItem(ev.item.id)}
          className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
          title="Duplicate item"
        >
          <Copy className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onDeleteItem(ev.item.id)}
          className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-[#FF3B30]/10 hover:text-[#D70015]"
          title="Remove item (can be undone)"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  };

  const matShare =
    summary.totalDirectCost > 0
      ? Math.round((summary.totalMaterial / summary.totalDirectCost) * 100)
      : 0;
  const labShare =
    summary.totalDirectCost > 0
      ? Math.round((summary.totalLabor / summary.totalDirectCost) * 100)
      : 0;
  const eqShare = Math.max(0, 100 - matShare - labShare);

  return (
    <div className="space-y-5">
      {/* KPI Summary Row */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <div className="print-flat apple-card rounded-2xl p-4 sm:p-5">
          <div className="apple-caption text-[10.5px] font-semibold uppercase text-[#6E6E73]">
            {isDpwh ? 'Estimated Direct Cost (EDC)' : 'Total Direct Cost'}
          </div>
          <div className="apple-display mt-1.5 text-[22px] font-bold text-[#1D1D1F]">
            {formatPHP(summary.totalDirectCost)}
          </div>
          <div className="mt-3 flex h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06]">
            <div
              style={{ width: `${matShare}%` }}
              className="bg-[#0071E3] transition-all duration-300"
              title={`Materials ${matShare}%`}
            />
            <div
              style={{ width: `${labShare}%` }}
              className="bg-[#D95D08] transition-all duration-300"
              title={`Labor ${labShare}%`}
            />
            <div
              style={{ width: `${eqShare}%` }}
              className="bg-[#1D8348] transition-all duration-300"
              title={`Equipment ${eqShare}%`}
            />
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] font-medium text-[#6E6E73]">
            <span>Mat {matShare}%</span>
            <span>Lab {labShare}%</span>
            <span>Equip {eqShare}%</span>
          </div>
        </div>

        <div className="print-flat apple-card rounded-2xl p-4 sm:p-5">
          <div className="apple-caption text-[10.5px] font-semibold uppercase text-[#6E6E73]">
            {isDpwh ? 'Indirect (OCM + CP) & VAT' : 'Indirect Markups & VAT'}
          </div>
          <div className="apple-display mt-1.5 text-[22px] font-bold text-[#1D1D1F]">
            {formatPHP(summary.totalIndirectBeforeVat + summary.vatAmount)}
          </div>
          <div className="mt-2 text-xs text-[#6E6E73]">
            Indirect:{' '}
            <span className="font-mono-num font-semibold text-[#1D1D1F]">
              {formatPHP(summary.totalIndirectBeforeVat)}
            </span>
            {' · '}
            VAT:{' '}
            <span className="font-mono-num font-semibold text-[#1D1D1F]">
              {formatPHP(summary.vatAmount)}
            </span>
          </div>
        </div>

        <div className="print-flat apple-hero-obsidian rounded-2xl p-4 text-white sm:p-5">
          <div className="apple-caption text-[10.5px] font-semibold uppercase text-white/60">
            {isDpwh ? 'Total ABC / Project Cost' : 'Grand Total Contract Estimate'}
          </div>
          <div className="apple-display mt-1.5 text-[24px] font-bold text-white">
            {formatPHP(summary.grandTotal)}
          </div>
          <div className="mt-2 text-xs text-white/65">
            {evaluatedItems.length} CSA item{evaluatedItems.length === 1 ? '' : 's'} ·{' '}
            {isDpwh ? 'DPWH DUPA' : 'Private Contractor'}
          </div>
        </div>

        <div className="print-flat apple-card rounded-2xl p-4 sm:p-5">
          <div className="apple-caption text-[10.5px] font-semibold uppercase text-[#6E6E73]">
            Benchmark Cost per m²
          </div>
          <div className="apple-display mt-1.5 text-[22px] font-bold text-[#1D1D1F]">
            {summary.costPerSqm != null ? `${formatPHP(summary.costPerSqm)}/m²` : '—'}
          </div>
          <div className="mt-2 text-xs text-[#6E6E73]">
            {project.floorAreaSqm > 0
              ? `Based on ${formatQty(project.floorAreaSqm)} m² floor area`
              : 'Set project floor area to compute ₱/m²'}
          </div>
        </div>
      </div>

      {/* Hybrid Mode & Markup Settings Panel */}
      <section className="no-print apple-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] pb-3.5">
          <div>
            <h3 className="apple-headline text-sm font-semibold text-[#1D1D1F]">
              Hybrid Estimation Basis — Private Contractor vs. DPWH DUPA
            </h3>
            <p className="mt-0.5 text-xs text-[#6E6E73]">
              Switch anytime without losing your takeoffs; indirect markups and VAT update live.
            </p>
          </div>
          <AppleSegmentedControl<EstimationMode>
            size="sm"
            ariaLabel="BOQ Estimation Mode"
            value={project.mode}
            onChange={onChangeMode}
            options={[
              { value: 'private', label: 'Private Contractor' },
              {
                value: 'dpwh',
                label: 'DPWH DUPA Standard',
                activeThumbClass: 'bg-[#D95D08] shadow-[0_1px_4px_rgba(217,93,8,0.35)]',
                activeTextClass: 'text-white',
              },
            ]}
          />
        </div>

        {!isDpwh ? (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
            <SmallPctInput
              label="Mobilization"
              value={project.privateConfig.mobilizationPct}
              onChange={(mobilizationPct) => onUpdatePrivateConfig({ mobilizationPct })}
            />
            <SmallPctInput
              label="Overhead"
              value={project.privateConfig.overheadPct}
              onChange={(overheadPct) => onUpdatePrivateConfig({ overheadPct })}
            />
            <SmallPctInput
              label="Profit"
              value={project.privateConfig.profitPct}
              onChange={(profitPct) => onUpdatePrivateConfig({ profitPct })}
            />
            <SmallPctInput
              label="Contingency"
              value={project.privateConfig.contingencyPct}
              onChange={(contingencyPct) => onUpdatePrivateConfig({ contingencyPct })}
            />
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[#6E6E73]">
                {project.privateConfig.vatPct}% VAT
              </span>
              <div
                onClick={() =>
                  onUpdatePrivateConfig({ vatEnabled: !project.privateConfig.vatEnabled })
                }
                className="apple-inset-group flex h-[34px] cursor-pointer select-none items-center justify-between gap-2 rounded-xl px-2.5"
              >
                <span className="text-[11px] font-semibold text-[#1D1D1F]">
                  {project.privateConfig.vatEnabled ? 'VAT-Inc' : 'Excl.'}
                </span>
                <div onClick={(e) => e.stopPropagation()}>
                  <AppleSwitch
                    checked={project.privateConfig.vatEnabled}
                    onChange={(vatEnabled) => onUpdatePrivateConfig({ vatEnabled })}
                    ariaLabel="Include VAT"
                  />
                </div>
              </div>
            </div>
            <div className="col-span-2 flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[#6E6E73]">
                Labor Calculation Basis
              </span>
              <div className="flex items-center gap-2">
                <select
                  value={project.privateConfig.laborMode}
                  onChange={(e) =>
                    onUpdatePrivateConfig({
                      laborMode: e.target.value as PrivateMarkupConfig['laborMode'],
                    })
                  }
                  className="apple-input flex-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
                >
                  <option value="crew_rates">Unit Crew Rates (PH Baseline)</option>
                  <option value="pct_of_material">% of Material Cost (Pakyaw)</option>
                </select>
                {project.privateConfig.laborMode === 'pct_of_material' && (
                  <div className="relative w-20">
                    <input
                      type="number"
                      min={10}
                      max={100}
                      value={project.privateConfig.laborPctOfMaterial}
                      onChange={(e) => {
                        const parsed = parseFloat(e.target.value);
                        onUpdatePrivateConfig({
                          laborPctOfMaterial: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                        });
                      }}
                      className="apple-input w-full rounded-xl px-2.5 py-1.5 pr-6 font-mono-num text-xs font-medium"
                    />
                    <span className="pointer-events-none absolute right-2 top-1.5 text-[11px] text-[#86868B]">
                      %
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div
              onClick={() => onUpdateDpwhConfig({ autoBracket: !project.dpwhConfig.autoBracket })}
              className="apple-inset-group flex cursor-pointer select-none items-center justify-between gap-2 rounded-xl px-3.5 py-2.5"
            >
              <div>
                <div className="text-xs font-semibold text-[#1D1D1F]">Auto DPWH D.O. 197</div>
                <div className="text-[11px] text-[#6E6E73]">≤₱5M: 15% OCM / 10% CP</div>
              </div>
              <div onClick={(e) => e.stopPropagation()}>
                <AppleSwitch
                  accent="orange"
                  checked={project.dpwhConfig.autoBracket}
                  onChange={(autoBracket) => onUpdateDpwhConfig({ autoBracket })}
                  ariaLabel="Auto DPWH D.O. 197 bracket"
                />
              </div>
            </div>
            <SmallPctInput
              label="OCM %"
              value={
                project.dpwhConfig.autoBracket
                  ? (summary.effectiveOcmPct ?? project.dpwhConfig.ocmPct)
                  : project.dpwhConfig.ocmPct
              }
              disabled={project.dpwhConfig.autoBracket}
              onChange={(ocmPct) => onUpdateDpwhConfig({ ocmPct })}
            />
            <SmallPctInput
              label="Contractor's Profit (CP) %"
              value={
                project.dpwhConfig.autoBracket
                  ? (summary.effectiveProfitPct ?? project.dpwhConfig.profitPct)
                  : project.dpwhConfig.profitPct
              }
              disabled={project.dpwhConfig.autoBracket}
              onChange={(profitPct) => onUpdateDpwhConfig({ profitPct })}
            />
            <SmallPctInput
              label="DPWH VAT % (Std 5%)"
              value={project.dpwhConfig.vatPct}
              onChange={(vatPct) => onUpdateDpwhConfig({ vatPct })}
            />
          </div>
        )}
      </section>

      {/* Action Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2 px-0.5">
        <h3 className="apple-headline text-[15px] font-semibold text-[#1D1D1F]">
          Itemized CSA Bill of Quantities ({evaluatedItems.length})
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          {onAddFromPriceBook && (
            <button
              type="button"
              onClick={onAddFromPriceBook}
              className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#EDF9F1] px-3.5 py-1.5 text-xs font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20 hover:bg-[#DEF5E6]"
            >
              <Link2 className="h-3.5 w-3.5" />
              + From Price Book
            </button>
          )}
          <button
            type="button"
            onClick={onLoadSampleProject}
            className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#FFF4EB] px-3.5 py-1.5 text-xs font-semibold text-[#D95D08] hover:bg-[#FFE8D6]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Sample House
          </button>
          {onLoadSampleRoadProject && (
            <button
              type="button"
              onClick={onLoadSampleRoadProject}
              className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#EEF5FF] px-3.5 py-1.5 text-xs font-semibold text-[#0071E3] hover:bg-[#DCEBFF]"
            >
              <Route className="h-3.5 w-3.5" />
              Sample DPWH Road
            </button>
          )}
          <button
            type="button"
            disabled={evaluatedItems.length === 0}
            onClick={() => {
              exportBoqCsv(project, evaluatedItems, summary);
              onNotify('Exported BOQ CSV (Excel-ready with PHP formatting)');
            }}
            className="btn-press inline-flex items-center gap-1.5 rounded-full border border-black/[0.09] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1D1D1F] shadow-2xs hover:bg-[#FAFAFC] disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5 text-[#6E6E73]" />
            Export BOQ (.csv)
          </button>
          <button
            type="button"
            disabled={evaluatedItems.length === 0}
            onClick={() => window.print()}
            className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_2px_8px_rgba(0,113,227,0.28)] hover:bg-[#0062C4] disabled:opacity-45"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / PDF
          </button>
        </div>
      </div>

      {/* Empty State or Grouped BOQ Tables */}
      {evaluatedItems.length === 0 ? (
        <div className="apple-card rounded-2xl px-6 py-14 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F5F5F7]">
            <FileSpreadsheet className="h-6 w-6 text-[#86868B]" />
          </div>
          <h4 className="apple-headline mt-3.5 text-base font-semibold text-[#1D1D1F]">
            No CSA Takeoff Items Yet
          </h4>
          <p className="mx-auto mt-1 max-w-md text-xs text-[#6E6E73]">
            Use any of the 15 KiLIFE V2 Building (Vertical) &amp; Road (Horizontal) Calculators and click{' '}
            <strong className="text-[#1D1D1F]">Add to Project BOQ</strong> — or load a sample Philippine house or DPWH road project.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            {onJumpToCalculators && (
              <button
                type="button"
                onClick={onJumpToCalculators}
                className="btn-press rounded-full bg-[#0071E3] px-4 py-2 text-xs font-semibold text-white shadow-[0_2px_10px_rgba(0,113,227,0.28)] hover:bg-[#0062C4]"
              >
                Open Calculators
              </button>
            )}
            {onAddFromPriceBook && (
              <button
                type="button"
                onClick={onAddFromPriceBook}
                className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#EDF9F1] px-4 py-2 text-xs font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20 hover:bg-[#DEF5E6]"
              >
                <Link2 className="h-3.5 w-3.5" />
                Add From Price Book
              </button>
            )}
            <button
              type="button"
              onClick={onLoadSampleProject}
              className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#FFF4EB] px-4 py-2 text-xs font-semibold text-[#D95D08] hover:bg-[#FFE8D6]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Sample 2-Storey House (120 m²)
            </button>
            {onLoadSampleRoadProject && (
              <button
                type="button"
                onClick={onLoadSampleRoadProject}
                className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#EEF5FF] px-4 py-2 text-xs font-semibold text-[#0071E3] hover:bg-[#DCEBFF]"
              >
                <Route className="h-3.5 w-3.5" />
                Sample DPWH Road (500m PCCP)
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {DIVISIONS.map((div) => {
            const divItems = evaluatedItems.filter((e) => e.takeoff.division === div);
            if (divItems.length === 0) return null;
            const divMeta = DIVISION_META[div];
            const divDirectTotal = divItems.reduce((s, e) => s + e.takeoff.directCost, 0);
            const divMarkedTotal = divItems.reduce((s, e) => s + e.markedUpTotal, 0);

            return (
              <div key={div} className="print-flat apple-card overflow-hidden rounded-2xl">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-[#FAFAFC] px-5 py-3">
                  <div className="flex items-center gap-2">
                    <span
                      className={`apple-caption rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${divMeta.badgeClass}`}
                    >
                      {divMeta.short}
                    </span>
                    <span className="text-xs font-semibold text-[#1D1D1F]">
                      {divMeta.label} ({divItems.length})
                    </span>
                  </div>
                  <div className="font-mono-num text-xs font-semibold text-[#515154]">
                    Direct: {formatPHP(divDirectTotal)}
                    <span className="mx-2 text-black/20">·</span>
                    <span className="text-[#0071E3]">Total: {formatPHP(divMarkedTotal)}</span>
                  </div>
                </div>

                {/* Narrow / Mobile Card Layout (< md): roomy descriptions, zero sideways scroll */}
                <div className="divide-y divide-black/[0.06] md:hidden print:hidden">
                  {divItems.map((ev) => {
                    const expanded = expandedIds.has(ev.item.id);
                    const rebarSynced = hasSyncedRebar(ev);
                    return (
                      <div key={ev.item.id} className="bg-white">
                        <div className="p-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-start gap-2">
                              <button
                                type="button"
                                onClick={() => toggleExpand(ev.item.id)}
                                className="btn-press mt-0.5 shrink-0 rounded-full p-1 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
                                title="Inspect material & labor lines"
                                aria-expanded={expanded}
                              >
                                <AppleChevron
                                  isOpen={expanded}
                                  className="h-3.5 w-3.5 text-[#6E6E73]"
                                />
                              </button>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {isDpwh && (
                                    <span className="rounded-md bg-[#FFF4EB] px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-[#D95D08]">
                                      {ev.takeoff.dpwhItemCode}
                                    </span>
                                  )}
                                  {(ev.item.structureMark || ev.takeoff.marksSummary) && (
                                    <span className="rounded-md bg-[#0071E3]/10 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#0071E3]">
                                      {ev.item.structureMark || ev.takeoff.marksSummary}
                                    </span>
                                  )}
                                  <span className="text-[13px] font-semibold leading-snug text-[#1D1D1F]">
                                    {ev.item.title}
                                  </span>
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#6E6E73]">
                                  <span>
                                    {ev.takeoff.summaryBadge}
                                    {ev.item.notes ? ` — ${ev.item.notes}` : ''}
                                  </span>
                                  {rebarSynced &&
                                    (onJumpToCuttingList ? (
                                      <button
                                        type="button"
                                        onClick={onJumpToCuttingList}
                                        className="inline-flex items-center gap-1 rounded-full bg-[#EDF9F1] px-2 py-0.5 text-[10px] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20"
                                      >
                                        <Scissors className="h-2.5 w-2.5" />
                                        Cutting List Synced
                                      </button>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-[#EDF9F1] px-2 py-0.5 text-[10px] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20">
                                        <Scissors className="h-2.5 w-2.5" />
                                        Cutting List Synced
                                      </span>
                                    ))}
                                </div>
                              </div>
                            </div>
                            <div className="no-print shrink-0">{renderItemActions(ev)}</div>
                          </div>

                          <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-[#FAFAFC] p-2.5 ring-1 ring-black/[0.05]">
                            <div>
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#86868B]">
                                Qty
                              </div>
                              <div className="mt-0.5 font-mono-num text-xs font-semibold text-[#1D1D1F]">
                                {formatQty(ev.takeoff.primaryQty)}{' '}
                                <span className="font-normal text-[#86868B]">
                                  {ev.takeoff.primaryUnit}
                                </span>
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#86868B]">
                                Direct Cost
                              </div>
                              <div className="mt-0.5 font-mono-num text-xs font-semibold text-[#1D1D1F]">
                                {formatPHP(ev.takeoff.directCost)}
                              </div>
                              <div className="font-mono-num text-[10px] text-[#86868B]">
                                M {formatPHP(ev.takeoff.materialCost)}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#86868B]">
                                {isDpwh ? 'ABC Total' : 'Bid Total'}
                              </div>
                              <div className="mt-0.5 font-mono-num text-xs font-bold text-[#0071E3]">
                                {formatPHP(ev.markedUpTotal)}
                              </div>
                              <div className="font-mono-num text-[10px] text-[#6E6E73]">
                                {formatPHP(ev.markedUpUnitCost)}/{ev.takeoff.primaryUnit}
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="bg-[#F7F7FA]/90">
                          <AppleDisclosure isOpen={expanded}>
                            {renderExpandedDetails(ev)}
                          </AppleDisclosure>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Medium & Wide Desktop Table (md+ and Print): progressive columns prevent cramped wrapping */}
                <div className="hidden overflow-x-auto md:block print:block">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-black/[0.06] bg-white text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                        <th className="w-9 px-3 py-2.5 no-print"></th>
                        {isDpwh && (
                          <th className="hidden whitespace-nowrap px-3 py-2.5 lg:table-cell print:table-cell">
                            DPWH Item
                          </th>
                        )}
                        <th className="min-w-[230px] px-3 py-2.5">Scope Description</th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-right">Qty</th>
                        <th className="hidden whitespace-nowrap px-3 py-2.5 text-right xl:table-cell print:table-cell">
                          Material
                        </th>
                        <th className="hidden whitespace-nowrap px-3 py-2.5 text-right xl:table-cell print:table-cell">
                          Labor + Eq
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-right">Direct Cost</th>
                        <th className="hidden whitespace-nowrap px-3 py-2.5 text-right xl:table-cell print:table-cell">
                          Unit Rate
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-right">
                          Total ({isDpwh ? 'ABC' : 'Bid'})
                        </th>
                        <th className="w-24 whitespace-nowrap px-3 py-2.5 text-right no-print">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05]">
                      {divItems.map((ev) => {
                        const expanded = expandedIds.has(ev.item.id);
                        const rebarSynced = hasSyncedRebar(ev);
                        return (
                          <React.Fragment key={ev.item.id}>
                            <tr className="transition-colors hover:bg-[#F7F7FA]">
                              <td className="px-3 py-3 align-top no-print">
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(ev.item.id)}
                                  className="btn-press rounded-full p-1 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
                                  title="Inspect material & labor lines"
                                  aria-expanded={expanded}
                                >
                                  <AppleChevron
                                    isOpen={expanded}
                                    className="h-3.5 w-3.5 text-[#6E6E73]"
                                  />
                                </button>
                              </td>
                              {isDpwh && (
                                <td className="hidden whitespace-nowrap px-3 py-3 align-top font-mono-num text-[11px] font-semibold text-[#D95D08] lg:table-cell print:table-cell">
                                  {ev.takeoff.dpwhItemCode}
                                </td>
                              )}
                              <td className="min-w-[230px] px-3 py-3 align-top">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {isDpwh && (
                                    <span className="rounded-md bg-[#FFF4EB] px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-[#D95D08] lg:hidden print:hidden">
                                      {ev.takeoff.dpwhItemCode}
                                    </span>
                                  )}
                                  {(ev.item.structureMark || ev.takeoff.marksSummary) && (
                                    <span className="rounded-md bg-[#0071E3]/10 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#0071E3]">
                                      {ev.item.structureMark || ev.takeoff.marksSummary}
                                    </span>
                                  )}
                                  <span className="font-semibold text-[#1D1D1F]">
                                    {ev.item.title}
                                  </span>
                                  {rebarSynced &&
                                    (onJumpToCuttingList ? (
                                      <button
                                        type="button"
                                        onClick={onJumpToCuttingList}
                                        className="no-print inline-flex items-center gap-1 rounded-full bg-[#EDF9F1] px-2 py-0.5 text-[10px] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20 hover:bg-[#DEF5E6]"
                                        title="Rebar quantities & costs synced with 1D Cutting List"
                                      >
                                        <Scissors className="h-2.5 w-2.5" />
                                        Synced
                                      </button>
                                    ) : (
                                      <span className="no-print inline-flex items-center gap-1 rounded-full bg-[#EDF9F1] px-2 py-0.5 text-[10px] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20">
                                        <Scissors className="h-2.5 w-2.5" />
                                        Synced
                                      </span>
                                    ))}
                                </div>
                                <div className="mt-0.5 text-[11px] text-[#6E6E73]">
                                  {ev.takeoff.summaryBadge}
                                  {ev.item.notes ? ` — ${ev.item.notes}` : ''}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 align-top text-right font-mono-num text-[#1D1D1F]">
                                {formatQty(ev.takeoff.primaryQty)}{' '}
                                <span className="text-[#86868B]">{ev.takeoff.primaryUnit}</span>
                              </td>
                              <td className="hidden whitespace-nowrap px-3 py-3 align-top text-right font-mono-num text-[#515154] xl:table-cell print:table-cell">
                                {formatPHP(ev.takeoff.materialCost)}
                              </td>
                              <td className="hidden whitespace-nowrap px-3 py-3 align-top text-right font-mono-num text-[#515154] xl:table-cell print:table-cell">
                                {formatPHP(ev.takeoff.laborCost + ev.takeoff.equipmentCost)}
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 align-top text-right font-mono-num">
                                <div className="font-medium text-[#1D1D1F]">
                                  {formatPHP(ev.takeoff.directCost)}
                                </div>
                                <div className="mt-0.5 text-[10px] text-[#86868B] xl:hidden print:hidden">
                                  Mat {formatPHP(ev.takeoff.materialCost)} · Lab{' '}
                                  {formatPHP(ev.takeoff.laborCost + ev.takeoff.equipmentCost)}
                                </div>
                              </td>
                              <td className="hidden whitespace-nowrap px-3 py-3 align-top text-right font-mono-num text-[#6E6E73] xl:table-cell print:table-cell">
                                {formatPHP(ev.markedUpUnitCost)}
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 align-top text-right font-mono-num">
                                <div className="font-semibold text-[#0071E3]">
                                  {formatPHP(ev.markedUpTotal)}
                                </div>
                                <div className="mt-0.5 text-[10px] text-[#6E6E73] xl:hidden print:hidden">
                                  {formatPHP(ev.markedUpUnitCost)}/{ev.takeoff.primaryUnit}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 align-top text-right no-print">
                                {renderItemActions(ev)}
                              </td>
                            </tr>
                            <tr className="bg-[#F7F7FA]/90 no-print">
                              <td colSpan={isDpwh ? 10 : 9} className="p-0">
                                <AppleDisclosure isOpen={expanded}>
                                  {renderExpandedDetails(ev)}
                                </AppleDisclosure>
                              </td>
                            </tr>
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}

          {/* Cost Waterfall Summary Card */}
          <div className="print-flat apple-card ml-auto max-w-xl rounded-2xl p-5 sm:p-6">
            <h4 className="apple-caption mb-3.5 text-[11px] font-semibold uppercase text-[#6E6E73]">
              {isDpwh ? 'DPWH DUPA Cost Summary' : 'Private Contractor Cost Summary'}
            </h4>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between text-[#515154]">
                <span>Materials Subtotal</span>
                <span className="font-mono-num font-medium text-[#1D1D1F]">
                  {formatPHP(summary.totalMaterial)}
                </span>
              </div>
              <div className="flex justify-between text-[#515154]">
                <span>Labor Subtotal ({project.region})</span>
                <span className="font-mono-num font-medium text-[#1D1D1F]">
                  {formatPHP(summary.totalLabor)}
                </span>
              </div>
              <div className="flex justify-between text-[#515154]">
                <span>Equipment Subtotal</span>
                <span className="font-mono-num font-medium text-[#1D1D1F]">
                  {formatPHP(summary.totalEquipment)}
                </span>
              </div>
              <div className="flex justify-between border-t border-black/[0.07] pt-2.5 font-semibold text-[#1D1D1F]">
                <span>{isDpwh ? 'Estimated Direct Cost (EDC)' : 'Total Direct Cost'}</span>
                <span className="font-mono-num">{formatPHP(summary.totalDirectCost)}</span>
              </div>
              {summary.indirectBreakdown.map((ind) => (
                <div key={ind.label} className="flex justify-between text-[#515154]">
                  <span>
                    {ind.label} ({ind.pct}%)
                  </span>
                  <span className="font-mono-num">{formatPHP(ind.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between text-[#515154]">
                <span>{summary.vatLabel}</span>
                <span className="font-mono-num">{formatPHP(summary.vatAmount)}</span>
              </div>
              <div className="flex items-baseline justify-between border-t border-black/[0.12] pt-3 text-base font-bold text-[#1D1D1F]">
                <span className="apple-headline text-sm">
                  {isDpwh ? 'TOTAL ABC / PROJECT COST' : 'GRAND TOTAL ESTIMATE'}
                </span>
                <span className="apple-display text-xl text-[#0071E3]">
                  {formatPHP(summary.grandTotal)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
