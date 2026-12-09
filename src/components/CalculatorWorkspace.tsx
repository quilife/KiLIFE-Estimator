import React, { useEffect, useMemo, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Building2,
  Check,
  Info,
  Layers,
  Link2,
  ListTree,
  Plus,
  RotateCcw,
  Route,
  Split,
  Wrench,
  X,
} from 'lucide-react';
import { DIVISION_META, SECTOR_META, TRADES_BY_ID, TRADES_META } from '../data/tradesMeta';
import { calculateTrade, calculateTradeRaw } from '../engine/csaCalculators';
import { buildCalcContext } from '../engine/projectSummary';
import type {
  AnyTradeInputs,
  ConcreteInputs,
  CustomBoqInputs,
  PriceItem,
  ProjectEstimate,
  TradeId,
  WorkSector,
} from '../types/estimator';
import { APPLE_REDUCED_TRANSITION, APPLE_SPRING_SNAPPY } from '../utils/applePhysics';
import { formatPHP, formatQty } from '../utils/formatters';
import { CalculatorForms } from './CalculatorForms';
import { LineAdjustments, TemplatesBar } from './LineAdjustments';

interface CalculatorWorkspaceProps {
  project: ProjectEstimate;
  priceBook: PriceItem[];
  priceMap: Record<string, PriceItem>;
  activeTrade: TradeId;
  onSelectTrade: (trade: TradeId) => void;
  inputs: AnyTradeInputs;
  onChangeInputs: (next: AnyTradeInputs) => void;
  itemTitle: string;
  onChangeItemTitle: (title: string) => void;
  itemMark: string;
  onChangeItemMark: (mark: string) => void;
  itemNotes: string;
  onChangeItemNotes: (notes: string) => void;
  editingItemId: string | null;
  onCancelEdit: () => void;
  onCommitItem: (autoMark: string) => void;
  onCommitSplitItems: () => void;
  onResetTradeDefaults: () => void;
  concreteDraft: ConcreteInputs;
  onSyncFromConcrete: () => void;
  onAddCustomPriceItem?: (item: Omit<PriceItem, 'id' | 'isCustom'>) => PriceItem;
}

export const CalculatorWorkspace: React.FC<CalculatorWorkspaceProps> = ({
  project,
  priceBook,
  priceMap,
  activeTrade,
  onSelectTrade,
  inputs,
  onChangeInputs,
  itemTitle,
  onChangeItemTitle,
  itemMark,
  onChangeItemMark,
  itemNotes,
  onChangeItemNotes,
  editingItemId,
  onCancelEdit,
  onCommitItem,
  onCommitSplitItems,
  onResetTradeDefaults,
  concreteDraft,
  onSyncFromConcrete,
  onAddCustomPriceItem,
}) => {
  const prefersReduced = useReducedMotion();
  const tradeMeta = TRADES_BY_ID[activeTrade];
  const isCustomBoq = activeTrade === 'custom_boq';
  const effectiveDivision = isCustomBoq
    ? ((inputs as CustomBoqInputs).division || 'architectural')
    : tradeMeta.division;
  const divMeta = DIVISION_META[effectiveDivision];
  const activeSector: WorkSector = tradeMeta.sector;
  const isHorizontal = activeSector === 'horizontal';

  const lastTradeBySectorRef = useRef<Record<WorkSector, TradeId>>({
    vertical: 'concrete',
    horizontal: 'road_pavement',
  });

  useEffect(() => {
    if (activeTrade !== 'custom_boq') {
      lastTradeBySectorRef.current[tradeMeta.sector] = activeTrade;
    }
  }, [activeTrade, tradeMeta.sector]);

  const handleSwitchSector = (nextSector: WorkSector) => {
    if (nextSector === activeSector && !isCustomBoq) return;
    onSelectTrade(lastTradeBySectorRef.current[nextSector]);
  };

  const takeoff = useMemo(() => {
    const ctx = buildCalcContext(project, priceMap);
    return calculateTrade(activeTrade, inputs, ctx);
  }, [activeTrade, inputs, project, priceMap]);
  const rawTakeoff = useMemo(() => {
    const ctx = buildCalcContext(project, priceMap);
    return calculateTradeRaw(activeTrade, inputs, { ...ctx, laborPctOverride: null });
  }, [activeTrade, inputs, project, priceMap]);

  const markCount = takeoff.markBreakdown.filter((m) => !m.id.startsWith('wb_')).length;
  const canSplit = markCount > 1 && activeTrade !== 'road_general';
  const matPct =
    takeoff.directCost > 0 ? Math.round((takeoff.materialCost / takeoff.directCost) * 100) : 0;
  const labPct =
    takeoff.directCost > 0 ? Math.round((takeoff.laborCost / takeoff.directCost) * 100) : 0;
  const eqPct = Math.max(0, 100 - matPct - labPct);

  const visibleDivisions = SECTOR_META[activeSector].divisions;

  return (
    <div className="space-y-5">
      {/* Work Category Switch (Vertical Buildings vs Horizontal Roads vs Price Book / Custom BOQ) */}
      <section className="apple-card space-y-4 rounded-2xl p-4">
        <div
          className={`flex flex-wrap items-center justify-between gap-3 ${
            isCustomBoq ? '' : 'border-b border-black/[0.06] pb-3.5'
          }`}
        >
          <div className="inline-flex flex-wrap items-center gap-1 rounded-2xl bg-[#F2F2F7] p-1">
            {(['vertical', 'horizontal'] as WorkSector[]).map((sec) => {
              const sm = SECTOR_META[sec];
              const isSel = !isCustomBoq && sec === activeSector;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => handleSwitchSector(sec)}
                  className={`btn-press relative z-10 inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-left transition-colors ${
                    isSel ? 'text-[#1D1D1F]' : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  {isSel && (
                    <motion.span
                      layoutId="work-sector-pill"
                      transition={
                        prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY
                      }
                      className="pointer-events-none absolute inset-0 -z-10 rounded-xl bg-white shadow-[0_1px_4px_rgba(0,0,0,0.1)] ring-1 ring-black/[0.05]"
                    />
                  )}
                  <span className={isSel ? 'text-[#0071E3]' : 'text-[#86868B]'}>
                    {sec === 'vertical' ? (
                      <Building2 className="h-4 w-4" />
                    ) : (
                      <Route className="h-4 w-4" />
                    )}
                  </span>
                  <span className="flex flex-col leading-tight">
                    <span className="text-xs font-semibold">{sm.label}</span>
                    <span className="text-[10px] font-medium text-[#86868B]">
                      {sm.shortLabel} · {sm.dpwhVolume}
                    </span>
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => onSelectTrade('custom_boq')}
              className={`btn-press relative z-10 inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-left transition-colors ${
                isCustomBoq ? 'text-[#1D1D1F]' : 'text-[#6E6E73] hover:text-[#1D1D1F]'
              }`}
            >
              {isCustomBoq && (
                <motion.span
                  layoutId="work-sector-pill"
                  transition={
                    prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY
                  }
                  className="pointer-events-none absolute inset-0 -z-10 rounded-xl bg-white shadow-[0_1px_4px_rgba(0,0,0,0.1)] ring-1 ring-black/[0.05]"
                />
              )}
              <span className={isCustomBoq ? 'text-[#0071E3]' : 'text-[#86868B]'}>
                <Link2 className="h-4 w-4" />
              </span>
              <span className="flex flex-col leading-tight">
                <span className="text-xs font-semibold">Price Book / Custom</span>
                <span className="text-[10px] font-medium text-[#86868B]">
                  Live BOQ Link · Any Division
                </span>
              </span>
            </button>
          </div>
          <div className="text-xs text-[#6E6E73]">
            {isCustomBoq ? (
              <>
                <span className="font-medium text-[#1D1D1F]">Live Price Book Link:</span>{' '}
                Combine any manual or PH baseline material, labor &amp; equipment rates into a BOQ line
              </>
            ) : (
              <>
                <span className="font-medium text-[#1D1D1F]">
                  {SECTOR_META[activeSector].dpwhVolume}:
                </span>{' '}
                {SECTOR_META[activeSector].subtitle}
              </>
            )}
          </div>
        </div>

        {!isCustomBoq && activeSector === 'vertical' ? (
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
            {visibleDivisions.map((div) => {
              const trades = TRADES_META.filter(
                (t) => t.division === div && t.id !== 'custom_boq'
              );
              const meta = DIVISION_META[div];
              const colSpan =
                div === 'civil'
                  ? 'lg:col-span-2'
                  : div === 'structural'
                    ? 'lg:col-span-4'
                    : 'lg:col-span-6';
              return (
                <div key={div} className={colSpan}>
                  <div
                    className={`apple-caption mb-2 text-[10px] font-semibold ${meta.colorClass}`}
                  >
                    {meta.label}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {trades.map((t) => {
                      const isActive = t.id === activeTrade;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onSelectTrade(t.id)}
                          className={`btn-press relative z-10 select-none rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                            isActive
                              ? 'text-white'
                              : 'bg-[#F2F2F7] text-[#3A3A3C] hover:bg-black/[0.08] hover:text-[#1D1D1F]'
                          }`}
                        >
                          {isActive && (
                            <motion.span
                              layoutId="trade-selector-pill"
                              transition={
                                prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY
                              }
                              className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-[#1D1D1F] shadow-[0_2px_8px_rgba(0,0,0,0.2)]"
                            />
                          )}
                          <span className="relative z-10">{t.shortName}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : !isCustomBoq ? (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {visibleDivisions.map((div) => {
              const t = TRADES_META.find((item) => item.division === div);
              if (!t) return null;
              const meta = DIVISION_META[div];
              const isActive = t.id === activeTrade;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSelectTrade(t.id)}
                  className={`btn-press relative z-10 flex flex-col items-start rounded-xl px-3 py-2 text-left transition-colors ${
                    isActive
                      ? 'text-white'
                      : 'bg-[#F5F5F7] text-[#1D1D1F] hover:bg-black/[0.07]'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="trade-selector-pill"
                      transition={
                        prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY
                      }
                      className="pointer-events-none absolute inset-0 -z-10 rounded-xl bg-[#1D1D1F] shadow-[0_2px_8px_rgba(0,0,0,0.22)]"
                    />
                  )}
                  <span
                    className={`relative z-10 text-[10px] font-semibold ${
 isActive ?'text-white/75': meta.colorClass
 }`}
                  >
                    {meta.short}
                  </span>
                  <span className="relative z-10 mt-0.5 text-xs font-semibold leading-snug">
                    {t.shortName}
                  </span>
                  <span
                    className={`relative z-10 mt-0.5 font-mono-num text-[10px] ${
                      isActive ? 'text-white/65' : 'text-[#86868B]'
                    }`}
                  >
                    {t.dpwhCode}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </section>

      {/* Main Split: Inputs (left) + Live Takeoff Inspector (right) */}
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        {/* Left: Input Form & Add-to-Project Card */}
        <div className="space-y-4 xl:col-span-7">
          <div className="apple-card rounded-2xl p-5 sm:p-6">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-black/[0.06] pb-4">
              <div>
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <span
                    className={`apple-caption rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${divMeta.badgeClass}`}
                  >
                    {divMeta.short}
                  </span>
                  {project.mode === 'dpwh' && (
                    <span className="rounded-full border border-[#D95D08]/25 bg-[#FFF4EB] px-2.5 py-0.5 font-mono-num text-[10px] font-semibold text-[#D95D08]">
                      DPWH {takeoff.dpwhItemCode}
                    </span>
                  )}
                  {editingItemId && (
                    <span className="rounded-full bg-[#FFF4CC] px-2.5 py-0.5 text-[10px] font-semibold text-[#8A5A00]">
                      Editing Saved BOQ Item
                    </span>
                  )}
                </div>
                <h2 className="apple-title text-[20px] font-semibold text-[#1D1D1F]">
                  {tradeMeta.name}
                </h2>
                <p className="mt-0.5 text-xs text-[#6E6E73]">{tradeMeta.tagline}</p>
              </div>
              <button
                type="button"
                onClick={onResetTradeDefaults}
                className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#F2F2F7] px-3 py-1.5 text-xs font-semibold text-[#6E6E73] hover:bg-black/[0.08] hover:text-[#1D1D1F]"
                title="Reset trade schedule to PH baseline defaults"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            </div>

            <CalculatorForms
              tradeId={activeTrade}
              inputs={inputs}
              onChange={onChangeInputs}
              concreteDraft={concreteDraft}
              onSyncFromConcrete={onSyncFromConcrete}
              priceBook={priceBook}
              laborRegionMultiplier={project.laborRegionMultiplier}
              onAddCustomPriceItem={onAddCustomPriceItem}
            />
            {!isCustomBoq && (
              <div className="mt-4 space-y-2.5 border-t border-black/[0.06] pt-4">
                <TemplatesBar tradeId={activeTrade} tradeName={tradeMeta.name} inputs={inputs} onChange={onChangeInputs} />
                <LineAdjustments key={activeTrade} inputs={inputs} onChange={onChangeInputs} rawTakeoff={rawTakeoff} priceBook={priceBook} />
              </div>
            )}
          </div>

          {/* Add to Project Estimate Card */}
          <div className="rounded-2xl bg-[#EEF5FF]/75 p-5 ring-1 ring-[#0071E3]/15">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#0071E3]" />
                <span className="apple-caption text-[11px] font-semibold text-[#0071E3]">
                  {editingItemId ? 'Update Project BOQ Item' : 'Commit Takeoff to Project BOQ'}
                </span>
              </div>
              {editingItemId && (
                <button
                  type="button"
                  onClick={onCancelEdit}
                  className="btn-press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[#6E6E73] hover:bg-black/[0.05] hover:text-[#1D1D1F]"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel edit
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <input
                  type="text"
                  value={itemMark}
                  onChange={(e) => onChangeItemMark(e.target.value)}
                  placeholder={takeoff.marksSummary || (isHorizontal ? 'e.g. STA 0+000 – 0+250' : 'e.g. C1, B1')}
                  title={isHorizontal ? 'Road Station / Segment Tag (auto-fills from schedule if left blank)' : 'Structure Mark / Tag (auto-fills from schedule if left blank)'}
                  className="apple-input h-9 w-full rounded-xl px-3 font-mono-num text-xs leading-4 font-semibold text-[#0071E3] placeholder:font-normal placeholder:text-[#86868B]"
                />
              </div>
              <div className="sm:col-span-5">
                <input
                  type="text"
                  value={itemTitle}
                  onChange={(e) => onChangeItemTitle(e.target.value)}
                  placeholder={`e.g. ${tradeMeta.shortName} (${takeoff.marksSummary || (isHorizontal ? 'STA 0+000' : 'GF')})`}
                  className="apple-input h-9 w-full rounded-xl px-3 text-xs leading-4 font-medium placeholder:font-normal placeholder:text-[#86868B]"
                />
              </div>
              <div className="sm:col-span-4">
                <input
                  type="text"
                  value={itemNotes}
                  onChange={(e) => onChangeItemNotes(e.target.value)}
                  placeholder={isHorizontal ? 'Optional note (2-Lane, Both Sides)' : 'Optional note (Grid A–C)'}
                  className="apple-input h-9 w-full rounded-xl px-3 text-xs leading-4 font-medium placeholder:font-normal placeholder:text-[#86868B]"
                />
              </div>
            </div>
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-[#515154]">
                {canSplit
                  ? `${markCount} ${isHorizontal ? 'station segments' : 'marks'} (${takeoff.marksSummary}) — save combined or split per ${isHorizontal ? 'segment' : 'mark'}.`
                  : 'Inputs stay live — editing Price Book rates recalculates this item automatically.'}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {!editingItemId && canSplit && (
                  <button
                    type="button"
                    onClick={onCommitSplitItems}
                    disabled={takeoff.primaryQty <= 0}
                    className="btn-press inline-flex items-center gap-1.5 rounded-full border border-[#0071E3]/30 bg-white px-3.5 py-2 text-xs font-semibold text-[#0071E3] shadow-2xs hover:bg-[#F5F9FF] disabled:cursor-not-allowed disabled:opacity-45"
                    title={
                      isHorizontal
                        ? 'Adds each road station segment as its own separate BOQ line item'
                        : 'Adds each schedule row (C1, C2, B1, B2) as its own separate BOQ line item'
                    }
                  >
                    <Split className="h-3.5 w-3.5" />
                    {isHorizontal ? `Split by Segment (${markCount})` : `Split by Mark (${markCount})`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onCommitItem(takeoff.marksSummary)}
                  disabled={takeoff.primaryQty <= 0}
                  className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-4 py-2 text-[13px] font-semibold text-white shadow-[0_2px_10px_rgba(0,113,227,0.3)] hover:bg-[#0062C4] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {editingItemId ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  {editingItemId
                    ? 'Save Changes'
                    : canSplit
                      ? 'Add Combined to BOQ'
                      : 'Add to Project BOQ'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Sticky Live Takeoff Inspector */}
        <div className="space-y-4 xl:sticky xl:top-[116px] xl:col-span-5">
          <div className="apple-card overflow-hidden rounded-2xl">
            {/* Pro Obsidian Hero Cost Panel */}
            <div className="apple-hero-obsidian px-5 py-5 text-white">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="apple-caption text-[10px] font-semibold text-white/60">
                  Live Takeoff Direct Cost
                </span>
                <span className="rounded-full bg-white/12 px-2.5 py-0.5 font-mono-num text-[11px] font-medium text-white/95">
                  {takeoff.summaryBadge}
                </span>
              </div>
              <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-2">
                <div className="apple-display text-[28px] font-bold text-white sm:text-[32px]">
                  {formatPHP(takeoff.directCost)}
                </div>
                <div className="font-mono-num text-xs text-white/70">
                  {formatPHP(takeoff.unitDirectCost)} / {takeoff.primaryUnit}
                </div>
              </div>

              {/* Material / Labor / Equipment Proportion Bar */}
              <div className="mt-3.5 flex h-1.5 w-full overflow-hidden rounded-full bg-white/12">
                <div
                  style={{ width: `${matPct}%` }}
                  className="bg-[#0A84FF] transition-all duration-300"
                  title={`Materials ${matPct}%`}
                />
                <div
                  style={{ width: `${labPct}%` }}
                  className="bg-[#FF9F0A] transition-all duration-300"
                  title={`Labor ${labPct}%`}
                />
                <div
                  style={{ width: `${eqPct}%` }}
                  className="bg-[#30D158] transition-all duration-300"
                  title={`Equipment ${eqPct}%`}
                />
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 pt-1 text-xs">
                <div>
                  <div className="flex items-center gap-1.5 text-[10px] font-medium text-white/55">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#0A84FF]" />
                    Materials
                  </div>
                  <div className="mt-0.5 font-mono-num font-semibold text-white">
                    {formatPHP(takeoff.materialCost)}
                  </div>
                </div>
                <div>
                  <div className="flex items-center gap-1.5 text-[10px] font-medium text-white/55">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#FF9F0A]" />
                    Labor
                  </div>
                  <div className="mt-0.5 font-mono-num font-semibold text-white">
                    {formatPHP(takeoff.laborCost)}
                  </div>
                </div>
                <div>
                  <div className="flex items-center gap-1.5 text-[10px] font-medium text-white/55">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#30D158]" />
                    Equipment
                  </div>
                  <div className="mt-0.5 font-mono-num font-semibold text-white">
                    {formatPHP(takeoff.equipmentCost)}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-4 p-4 sm:p-5">
              {/* Per-Mark Breakdown Summary */}
              {takeoff.markBreakdown.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center justify-between px-0.5">
                    <h3 className="apple-caption flex items-center gap-1.5 text-[10.5px] font-semibold text-[#6E6E73]">
                      <ListTree className="h-3.5 w-3.5 text-[#0071E3]" />
                      Schedule Summary by Mark
                    </h3>
                    <span className="font-mono-num text-[11px] font-semibold text-[#0071E3]">
                      {formatQty(takeoff.primaryQty)} {takeoff.primaryUnit}
                    </span>
                  </div>
                  <div className="apple-inset-group divide-y divide-black/[0.05] overflow-hidden rounded-xl">
                    {takeoff.markBreakdown.map((mb) => (
                      <div
                        key={mb.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 mark-tag">
                            {mb.mark}
                          </span>
                          <div
                            className="min-w-0 truncate text-[11px] text-[#6E6E73]"
                            title={`${mb.elementLabel}: ${mb.detail}`}
                          >
                            <span className="font-medium text-[#1D1D1F]">{mb.elementLabel}</span>
                            <span className="text-black/25"> · </span>
                            <span>{mb.detail}</span>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono-num text-xs font-semibold text-[#1D1D1F]">
                          {formatQty(mb.qty)}{' '}
                          <span className="font-normal text-[#86868B]">{mb.unit}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Materials Table */}
              <div>
                <div className="mb-2 flex items-center justify-between px-0.5">
                  <h3 className="apple-caption text-[10.5px] font-semibold text-[#6E6E73]">
                    Material Takeoff (Order Qty)
                  </h3>
                  <span className="text-[11px] text-[#86868B]">
                    {takeoff.materials.length} line{takeoff.materials.length === 1 ? '' : 's'}
                  </span>
                </div>
                {takeoff.materials.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-black/[0.12] bg-[#F7F7FA] px-3.5 py-3 text-xs text-[#6E6E73]">
                    No direct materials required for this scope (labor/equipment scope).
                  </div>
                ) : (
                  <div className="divide-y divide-black/[0.05] overflow-hidden rounded-xl border border-black/[0.06] bg-white">
                    {takeoff.materials.map((m) => (
                      <div
                        key={`${m.priceId}-${m.note}`}
                        className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[#1D1D1F]">{m.name}</div>
                          {m.note && (
                            <div className="mt-0.5 text-[11px] text-[#6E6E73]">{m.note}</div>
                          )}
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-mono-num font-semibold text-[#1D1D1F]">
                            {formatQty(m.orderQty)}{' '}
                            <span className="font-normal text-[#86868B]">{m.unit}</span>
                          </div>
                          <div className="font-mono-num text-[11px] text-[#6E6E73]">
                            {formatPHP(m.total)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Labor & Equipment */}
              <div>
                <h3 className="apple-caption mb-2 flex items-center gap-1.5 px-0.5 text-[10.5px] font-semibold text-[#6E6E73]">
                  <Wrench className="h-3.5 w-3.5 text-[#86868B]" />
                  Labor &amp; Equipment ({project.region} · {project.laborRegionMultiplier.toFixed(2)}×)
                </h3>
                <div className="divide-y divide-black/[0.05] overflow-hidden rounded-xl border border-black/[0.06] bg-white">
                  {takeoff.labor.map((l, i) => (
                    <div
                      key={`${l.priceId}-${i}`}
                      className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[#1D1D1F]">{l.role}</div>
                        {l.note && (
                          <div className="text-[11px] text-[#6E6E73]">{l.note}</div>
                        )}
                      </div>
                      <div className="shrink-0 text-right font-mono-num">
                        <div className="font-semibold text-[#1D1D1F]">{formatPHP(l.total)}</div>
                        <div className="text-[11px] text-[#6E6E73]">
                          {formatQty(l.qty)} {l.unit} × {formatPHP(l.rate)}
                        </div>
                      </div>
                    </div>
                  ))}
                  {takeoff.equipment.map((eq, i) => (
                    <div
                      key={`${eq.priceId}-${i}`}
                      className="flex items-start justify-between gap-3 bg-[#F7F7FA] px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[#1D1D1F]">{eq.name}</div>
                        {eq.note && (
                          <div className="text-[11px] text-[#6E6E73]">{eq.note}</div>
                        )}
                      </div>
                      <div className="shrink-0 text-right font-mono-num">
                        <div className="font-semibold text-[#1D1D1F]">{formatPHP(eq.total)}</div>
                        <div className="text-[11px] text-[#6E6E73]">
                          {formatQty(eq.qty)} {eq.unit} × {formatPHP(eq.rate)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Formula Audit Trail */}
              <div className="apple-inset-group rounded-xl p-3.5">
                <div className="apple-caption mb-1.5 flex items-center gap-1.5 text-[10.5px] font-semibold text-[#6E6E73]">
                  <Info className="h-3.5 w-3.5 text-[#0071E3]" />
                  Engineering Basis &amp; Formula Audit
                </div>
                <ul className="space-y-1 text-[11px] leading-relaxed text-[#515154]">
                  {takeoff.formulaNotes.map((note, idx) => (
                    <li key={idx}>· {note}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
