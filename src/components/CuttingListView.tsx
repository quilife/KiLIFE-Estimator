import React, { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Download,
  Plus,
  Printer,
  Scissors,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  type CuttingPattern,
  type DiameterCuttingPlan,
  type ProjectCuttingPlan,
} from '../engine/cuttingList';
import { formatSteelGradeFull } from '../data/phPriceBook';
import { BAR_BEND_SHAPE_LABELS } from '../engine/rebarDetailing';
import type {
  BarBendShape,
  CommercialStockLength,
  ConcreteStrengthMpa,
  CuttingListSettings,
  ManualBarCut,
  ProjectEstimate,
  SteelGrade,
} from '../types/estimator';
import { APPLE_REDUCED_TRANSITION, APPLE_SPRING_SNAPPY } from '../utils/applePhysics';
import { exportCuttingListCsv } from '../utils/exporters';
import { formatPHP, formatQty } from '../utils/formatters';
import { AppleChevron, AppleDisclosure, AppleSwitch } from './ApplePrimitives';

interface CuttingListViewProps {
  project: ProjectEstimate;
  plan: ProjectCuttingPlan;
  onUpdateCuttingConfig: (patch: Partial<CuttingListSettings>) => void;
  onSetDiameterStockLength: (barSizeMm: number, stockLen: CommercialStockLength) => void;
  onAddManualCut: (cut: ManualBarCut) => void;
  onDeleteManualCut: (id: string) => void;
  onLoadSampleProject: () => void;
  onJumpToRebarCalc?: () => void;
  onNotify: (msg: string) => void;
}

const ROLE_SEGMENT_CLASS: Record<string, string> = {
  main: 'bg-[#0071E3] text-white',
  mesh: 'bg-[#0F766E] text-white',
  stirrup: 'bg-[#D95D08] text-white',
  dowel: 'bg-[#5856D6] text-white',
  chb: 'bg-[#636366] text-white',
};

function PatternVisualBar({ pattern }: { pattern: CuttingPattern }) {
  const remainderPct = (pattern.remainderM / pattern.stockLengthM) * 100;
  return (
    <div className="rounded-xl bg-[#FAFAFC] p-3 ring-1 ring-black/[0.06]">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-[#1D1D1F] px-2.5 py-0.5 font-mono-num text-[11px] font-semibold text-white">
            {pattern.repeatCount}× bar{pattern.repeatCount > 1 ? 's' : ''}
          </span>
          <span className="font-mono-num text-[11px] text-[#6E6E73]">
            {pattern.stockLengthM}m stock → {pattern.usedLengthM.toFixed(2)}m used
          </span>
        </div>
        <div className="flex items-center gap-2 font-mono-num text-[11px]">
          <span className="font-semibold text-[#1D1D1F]">
            {pattern.utilizationPct.toFixed(1)}% util
          </span>
          {pattern.remainderM <= 0.005 ? (
            <span className="rounded-full bg-[#EDF9F1] px-2 py-0.5 text-[10px] font-semibold text-[#1D8348]">
              Zero scrap
            </span>
          ) : pattern.isReusableOffcut ? (
            <span className="rounded-full bg-[#FFF4EB] px-2 py-0.5 text-[10px] font-semibold text-[#B85000]">
              {pattern.remainderM.toFixed(2)}m reusable offcut
            </span>
          ) : (
            <span className="rounded-full bg-[#FFF0F0] px-2 py-0.5 text-[10px] font-semibold text-[#D70015]">
              {pattern.remainderM.toFixed(2)}m scrap
            </span>
          )}
        </div>
      </div>

      {/* Proportional Visual Cutting Bar */}
      <div className="flex h-7 w-full overflow-hidden rounded-lg bg-[#EAEAEF] ring-1 ring-black/[0.08]">
        {pattern.cuts.map((c, idx) => {
          const widthPct = (c.lengthM / pattern.stockLengthM) * 100;
          const colorCls = ROLE_SEGMENT_CLASS[c.role] ?? 'bg-[#0071E3] text-white';
          return (
            <div
              key={`${c.mark}-${idx}`}
              style={{ width: `${Math.max(widthPct, 2)}%` }}
              title={`${c.mark} (${c.label}): ${c.lengthM.toFixed(2)} m`}
              className={`flex items-center justify-center overflow-hidden border-r border-white/30 px-1 font-mono-num text-[10px] font-semibold whitespace-nowrap ${colorCls}`}
            >
              {widthPct >= 14
                ? `${c.mark} ${c.lengthM.toFixed(2)}m`
                : widthPct >= 8
                  ? `${c.lengthM.toFixed(1)}m`
                  : ''}
            </div>
          );
        })}
        {remainderPct > 0.4 && (
          <div
            style={{ width: `${remainderPct}%` }}
            title={
              pattern.isReusableOffcut
                ? `Reusable offcut: ${pattern.remainderM.toFixed(2)} m`
                : `Scrap: ${pattern.remainderM.toFixed(2)} m`
            }
            className={`flex items-center justify-center overflow-hidden px-1 font-mono-num text-[10px] font-medium whitespace-nowrap ${pattern.isReusableOffcut
                ? 'bg-[#FFE8CC] text-[#9A3F00]'
                : 'bg-[#FFD6D6] text-[#B00012]'
              }`}
          >
            {remainderPct >= 10 ? `${pattern.remainderM.toFixed(2)}m` : ''}
          </div>
        )}
      </div>

      {/* Exact Cut Text Breakdown (super clear for site steelman & print) */}
      <div className="mt-2 flex flex-wrap gap-1 text-[10px] text-[#515154]">
        {pattern.cuts.map((c, idx) => (
          <span
            key={idx}
            className="rounded-md bg-white px-2 py-0.5 font-mono-num ring-1 ring-black/[0.06]"
          >
            <strong className="text-[#1D1D1F]">{c.mark}</strong> {c.lengthM.toFixed(2)}m
          </span>
        ))}
      </div>
    </div>
  );
}

function NscpToggleCard({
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
      className="apple-inset-group flex cursor-pointer select-none items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 transition-colors hover:bg-[#EFEFF4]"
    >
      <div className="min-w-0">
        <div className="text-xs font-semibold text-[#1D1D1F]">{label}</div>
        <div className="text-[10.5px] text-[#6E6E73]">{description}</div>
      </div>
      <div onClick={(e) => e.stopPropagation()}>
        <AppleSwitch checked={checked} onChange={onChange} ariaLabel={label} />
      </div>
    </div>
  );
}

export const CuttingListView: React.FC<CuttingListViewProps> = ({
  project,
  plan,
  onUpdateCuttingConfig,
  onSetDiameterStockLength,
  onAddManualCut,
  onDeleteManualCut,
  onLoadSampleProject,
  onJumpToRebarCalc,
  onNotify,
}) => {
  const prefersReduced = useReducedMotion();
  const [selectedMm, setSelectedMm] = useState<number | 'all'>('all');
  const [showManualForm, setShowManualForm] = useState(false);
  const [showAdvancedNscp, setShowAdvancedNscp] = useState(false);

  // Manual cut draft state
  const [mMark, setMMark] = useState('ST1');
  const [mDesc, setMDesc] = useState('Stair Waist Slab Main Bars');
  const [mSize, setMSize] = useState<ManualBarCut['barSizeMm']>(12);
  const [mLen, setMLen] = useState(4.2);
  const [mLegB, setMLegB] = useState(0.27);
  const [mQty, setMQty] = useState(12);
  const [mShape, setMShape] = useState<BarBendShape>('u_hook_90');
  const [mRole, setMRole] = useState<ManualBarCut['memberRole']>('main');

  const s = plan.settings;
  const effectiveSelectedMm: number | 'all' =
    selectedMm === 'all' || plan.byDiameter.some((d) => d.barSizeMm === selectedMm)
      ? selectedMm
      : 'all';

  const visibleDiameters: DiameterCuttingPlan[] = useMemo(() => {
    if (effectiveSelectedMm === 'all') return plan.byDiameter;
    return plan.byDiameter.filter((d) => d.barSizeMm === effectiveSelectedMm);
  }, [plan.byDiameter, effectiveSelectedMm]);

  const handleAddManual = (e: React.FormEvent) => {
    e.preventDefault();
    if (mLen <= 0 || mQty <= 0) {
      onNotify('Enter a valid cut length (> 0 m) and quantity (≥ 1 pc).');
      return;
    }
    onAddManualCut({
      id: `mc_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      mark: mMark.trim() || 'CUSTOM',
      description: mDesc.trim() || 'Custom Bar Cut',
      barSizeMm: mSize,
      cutLengthM: mLen,
      legBM: mShape === 'closed_tie_135' ? mLegB : undefined,
      qty: Math.round(mQty),
      hasEndHooks: mShape === 'u_hook_90' || mShape === 'l_hook_90',
      bendShape: mShape,
      memberRole:
        mShape === 'closed_tie_135' || mShape === 'crosstie_90_135' ? 'stirrup' : mRole,
    });
    onNotify(`Added manual cut ${mMark} (${mSize}mm × ${mLen}m × ${mQty} pcs)`);
  };

  return (
    <div className="space-y-5">
      {/* Header & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        <div>
          <h2 className="apple-title text-[20px] font-semibold text-[#1D1D1F]">
            Rebar Cutting List, BBS &amp; 1D Stock Optimizer
          </h2>
          <p className="mt-0.5 text-xs text-[#6E6E73]">
            Applies NSCP 2015 minimum lap splices (≥300 mm), 50/50 staggered splices, 90° standard end hooks (12d), and 135° seismic stirrup hooks. Commercial bar orders &amp; offcuts sync live to BOQ and Material BOM.
          </p>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowManualForm((v) => !v)}
            className={`btn-press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${showManualForm
                ? 'bg-[#EEF5FF] text-[#0071E3] ring-1 ring-[#0071E3]/25'
                : 'border border-black/[0.09] bg-white text-[#1D1D1F] shadow-2xs hover:bg-[#FAFAFC]'
              }`}
          >
            <Plus className="h-3.5 w-3.5" />
            Custom Cut ({project.manualBarCuts?.length ?? 0})
          </button>
          <button
            type="button"
            disabled={plan.byDiameter.length === 0}
            onClick={() => {
              exportCuttingListCsv(project, plan);
              onNotify('Exported Rebar Cutting List & BBS (.csv)');
            }}
            className="btn-press inline-flex items-center gap-1.5 rounded-full border border-black/[0.09] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1D1D1F] shadow-2xs hover:bg-[#FAFAFC] disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5 text-[#6E6E73]" />
            Export (.csv)
          </button>
          <button
            type="button"
            disabled={plan.byDiameter.length === 0}
            onClick={() => window.print()}
            className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_2px_8px_rgba(0,113,227,0.28)] hover:bg-[#0062C4] disabled:opacity-45"
          >
            <Printer className="h-3.5 w-3.5" />
            Print Steelman Sheet
          </button>
        </div>
      </div>

      {/* NSCP 2015 Stock & Splice Configuration Card */}
      <section className="no-print apple-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="apple-caption flex items-center gap-2 text-[11px] font-semibold uppercase text-[#1D1D1F]">
            <ShieldCheck className="h-4 w-4 text-[#D95D08]" />
            NSCP 2015 Stock &amp; Splice Basis
          </div>
          <button
            type="button"
            onClick={() => setShowAdvancedNscp((v) => !v)}
            aria-expanded={showAdvancedNscp}
            className={`btn-press inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${showAdvancedNscp
                ? 'bg-[#EEF5FF] text-[#0071E3]'
                : 'bg-[#F2F2F7] text-[#515154] hover:bg-black/[0.08] hover:text-[#1D1D1F]'
              }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Advanced NSCP Settings</span>
            <AppleChevron
              isOpen={showAdvancedNscp}
              className={`h-3.5 w-3.5 ${showAdvancedNscp ? 'text-[#0071E3]' : 'text-[#86868B]'}`}
            />
          </button>
        </div>

        {/* Essential 3 Controls + Live Summary Pill */}
        <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1">
            <span className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#6E6E73]">
              <span>Commercial Stock Length</span>
              {Object.keys(s.perDiameterStockLength).length > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    onUpdateCuttingConfig({
                      autoOptimizeStockLength: true,
                      perDiameterStockLength: {},
                    });
                    onNotify('Reset all bar sizes to Auto-Optimal stock length');
                  }}
                  className="text-[10px] font-semibold text-[#0071E3] hover:underline"
                >
                  Reset to Auto
                </button>
              )}
            </span>
            <select
              value={s.autoOptimizeStockLength !== false ? 'auto' : String(s.stockLengthM)}
              onChange={(e) => {
                if (e.target.value === 'auto') {
                  onUpdateCuttingConfig({
                    autoOptimizeStockLength: true,
                    perDiameterStockLength: {},
                  });
                  onNotify('Auto-Optimal enabled: cheapest / lowest-waste bar length per size');
                } else {
                  const fixedLen = Number(e.target.value) as CommercialStockLength;
                  onUpdateCuttingConfig({
                    autoOptimizeStockLength: false,
                    stockLengthM: fixedLen,
                    perDiameterStockLength: {},
                  });
                  onNotify(`Set all rebar sizes to fixed ${fixedLen}m commercial stock`);
                }
              }}
              className="apple-input rounded-xl px-3 py-1.5 font-mono-num text-xs font-semibold"
            >
              <option value="auto">Auto-Optimal (Cheapest / Lowest Waste)</option>
              <option value="6">Fixed 6.0 m (PH Retail)</option>
              <option value="7.5">Fixed 7.5 m</option>
              <option value="9">Fixed 9.0 m</option>
              <option value="12">Fixed 12.0 m (Project)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[#6E6E73]">Rebar Grade (fy)</span>
            <select
              value={s.steelGrade}
              onChange={(e) =>
                onUpdateCuttingConfig({ steelGrade: e.target.value as SteelGrade })
              }
              className="apple-input rounded-xl px-3 py-1.5 text-xs font-medium"
            >
              <option value="grade40">Grade 40 (275 MPa)</option>
              <option value="grade60">Grade 60 (415 MPa)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[#6E6E73]">Concrete (f&apos;c)</span>
            <select
              value={String(s.concreteMpa)}
              onChange={(e) =>
                onUpdateCuttingConfig({
                  concreteMpa: Number(e.target.value) as ConcreteStrengthMpa,
                })
              }
              className="apple-input rounded-xl px-3 py-1.5 text-xs font-medium"
            >
              <option value="17">17 MPa (2500 psi / Class B)</option>
              <option value="21">21 MPa (3000 psi / Class A)</option>
              <option value="24">24 MPa (3500 psi)</option>
              <option value="28">28 MPa (4000 psi / Class AA)</option>
              <option value="35">35 MPa (5000 psi)</option>
            </select>
          </label>

          <div className="flex flex-col justify-end">
            <div className="apple-inset-group rounded-xl px-3.5 py-2 text-[11px] text-[#6E6E73]">
              <div className="font-semibold text-[#1D1D1F]">
                {s.spliceClass === 'tension_B'
                  ? 'Class B Tension (1.3·ld)'
                  : s.spliceClass === 'tension_A'
                    ? 'Class A Tension (1.0·ld)'
                    : s.spliceClass === 'compression'
                      ? 'Compression (425.5.5.1)'
                      : `Custom (${s.customSpliceD}d)`}
              </div>
              <div className="truncate text-[10.5px] text-[#6E6E73]">
                {s.staggerSplices ? '50/50 Staggered' : 'Unstaggered'} ·{' '}
                {s.includeEndHooks ? '90° Hooks' : 'No Hooks'} ·{' '}
                {s.applyBendDeduction ? 'Bend Ded.' : 'Gross'}
              </div>
            </div>
          </div>
        </div>

        {/* Interruptible Spring Disclosure: Advanced NSCP Settings */}
        <AppleDisclosure isOpen={showAdvancedNscp}>
          <div className="mt-4 space-y-3.5 border-t border-black/[0.06] pt-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#6E6E73]">
                  Lap Splice Basis (NSCP 425.5)
                </span>
                <div className="flex gap-1.5">
                  <select
                    value={s.spliceClass}
                    onChange={(e) =>
                      onUpdateCuttingConfig({
                        spliceClass: e.target.value as CuttingListSettings['spliceClass'],
                      })
                    }
                    className="apple-input min-w-0 flex-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
                  >
                    <option value="tension_B">Class B Tension (1.3·ld)</option>
                    <option value="tension_A">Class A Tension (1.0·ld)</option>
                    <option value="compression">Compression (425.5.5.1)</option>
                    <option value="custom">Custom ×d</option>
                  </select>
                  {s.spliceClass === 'custom' && (
                    <input
                      type="number"
                      min={20}
                      max={80}
                      value={s.customSpliceD}
                      onChange={(e) =>
                        onUpdateCuttingConfig({ customSpliceD: parseFloat(e.target.value) || 40 })
                      }
                      className="apple-input w-16 rounded-xl px-2 py-1.5 font-mono-num text-xs font-semibold"
                      title="Custom splice multiplier (×d)"
                    />
                  )}
                </div>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#6E6E73]">Saw Kerf (mm)</span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={1}
                  value={s.kerfMm}
                  onChange={(e) =>
                    onUpdateCuttingConfig({ kerfMm: Math.max(0, parseFloat(e.target.value) || 0) })
                  }
                  className="apple-input rounded-xl px-3 py-1.5 font-mono-num text-xs font-medium"
                  title="0mm for hydraulic bar cutter; 3mm for abrasive cut-off disc"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#6E6E73]">
                  Min Reusable Offcut (m)
                </span>
                <input
                  type="number"
                  min={0.2}
                  max={3}
                  step={0.1}
                  value={s.minReusableOffcutM}
                  onChange={(e) =>
                    onUpdateCuttingConfig({
                      minReusableOffcutM: Math.max(0.1, parseFloat(e.target.value) || 0.6),
                    })
                  }
                  className="apple-input rounded-xl px-3 py-1.5 font-mono-num text-xs font-medium"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              <NscpToggleCard
                label="50/50 Staggered"
                description="Offset ≥ 1.3×Ls"
                checked={s.staggerSplices}
                onChange={(staggerSplices) => onUpdateCuttingConfig({ staggerSplices })}
              />
              <NscpToggleCard
                label="90° End Hooks"
                description="12d at member ends"
                checked={s.includeEndHooks}
                onChange={(includeEndHooks) => onUpdateCuttingConfig({ includeEndHooks })}
              />
              <NscpToggleCard
                label="Bend Deduction"
                description="NSCP Pin Ø (4d/6d–8d)"
                checked={s.applyBendDeduction}
                onChange={(applyBendDeduction) => onUpdateCuttingConfig({ applyBendDeduction })}
              />
              <NscpToggleCard
                label="Top Bar (1.3×)"
                description="Deep beams (>300mm)"
                checked={s.topBarFactor}
                onChange={(topBarFactor) => onUpdateCuttingConfig({ topBarFactor })}
              />
              <NscpToggleCard
                label="Include CHB 10mm"
                description="Pull from Masonry"
                checked={s.includeChbRebar}
                onChange={(includeChbRebar) => onUpdateCuttingConfig({ includeChbRebar })}
              />
            </div>
          </div>
        </AppleDisclosure>
      </section>

      {/* Interruptible Spring Disclosure: Manual Custom Cuts Panel */}
      <AppleDisclosure isOpen={showManualForm} className="no-print">
        <section className="rounded-2xl bg-[#EEF5FF]/80 p-5 ring-1 ring-[#0071E3]/18">
          <h3 className="apple-caption mb-3 text-[11px] font-semibold uppercase text-[#005CC5]">
            Add Custom Manual Bar Cuts (Stairs, Lintels, Footing Dowels)
          </h3>
          <form onSubmit={handleAddManual} className="grid grid-cols-2 gap-2.5 sm:grid-cols-12">
            <input
              type="text"
              value={mMark}
              onChange={(e) => setMMark(e.target.value)}
              placeholder="Mark (ST1)"
              className="apple-input col-span-1 rounded-xl px-3 py-2 font-mono-num text-xs font-bold text-[#0071E3] sm:col-span-2"
            />
            <input
              type="text"
              value={mDesc}
              onChange={(e) => setMDesc(e.target.value)}
              placeholder="Description"
              className="apple-input col-span-1 rounded-xl px-3 py-2 text-xs sm:col-span-3"
            />
            <select
              value={String(mSize)}
              onChange={(e) => setMSize(Number(e.target.value) as ManualBarCut['barSizeMm'])}
              className="apple-input rounded-xl px-2.5 py-2 font-mono-num text-xs font-semibold sm:col-span-2"
            >
              {[10, 12, 16, 20, 25, 28, 32].map((mm) => (
                <option key={mm} value={mm}>
                  {mm} mm
                </option>
              ))}
            </select>
            <select
              value={mShape}
              onChange={(e) => {
                const nextShape = e.target.value as BarBendShape;
                setMShape(nextShape);
                if (nextShape === 'closed_tie_135' || nextShape === 'crosstie_90_135') {
                  setMRole('stirrup');
                }
              }}
              className="apple-input col-span-2 rounded-xl px-2.5 py-2 text-xs font-medium sm:col-span-5"
            >
              {(Object.keys(BAR_BEND_SHAPE_LABELS) as BarBendShape[]).map((k) => (
                <option key={k} value={k}>
                  {BAR_BEND_SHAPE_LABELS[k]}
                </option>
              ))}
            </select>
            <label className="col-span-1 flex flex-col gap-1 sm:col-span-3">
              <span className="text-[10.5px] font-medium text-[#515154]">
                {mShape === 'closed_tie_135' ? 'Outer Width A (m)' : 'Outer Run Length (m)'}
              </span>
              <input
                type="number"
                step={0.02}
                min={0.1}
                value={mLen}
                onChange={(e) => setMLen(parseFloat(e.target.value) || 0)}
                className="apple-input rounded-xl px-3 py-1.5 font-mono-num text-xs font-medium"
              />
            </label>
            {mShape === 'closed_tie_135' && (
              <label className="col-span-1 flex flex-col gap-1 sm:col-span-3">
                <span className="text-[10.5px] font-medium text-[#515154]">Outer Depth B (m)</span>
                <input
                  type="number"
                  step={0.02}
                  min={0.1}
                  value={mLegB}
                  onChange={(e) => setMLegB(parseFloat(e.target.value) || 0)}
                  className="apple-input rounded-xl px-3 py-1.5 font-mono-num text-xs font-medium"
                />
              </label>
            )}
            <label className="col-span-1 flex flex-col gap-1 sm:col-span-2">
              <span className="text-[10.5px] font-medium text-[#515154]">Qty (pcs)</span>
              <input
                type="number"
                step={1}
                min={1}
                value={mQty}
                onChange={(e) => setMQty(parseInt(e.target.value, 10) || 1)}
                className="apple-input rounded-xl px-3 py-1.5 font-mono-num text-xs font-medium"
              />
            </label>
            <label className="col-span-1 flex flex-col gap-1 sm:col-span-2">
              <span className="text-[10.5px] font-medium text-[#515154]">Role</span>
              <select
                value={mRole}
                onChange={(e) => setMRole(e.target.value as ManualBarCut['memberRole'])}
                className="apple-input rounded-xl px-2.5 py-1.5 text-xs font-medium"
              >
                <option value="main">Main Bar</option>
                <option value="mesh">Mesh / Slab</option>
                <option value="stirrup">Stirrup / Tie</option>
                <option value="dowel">Dowel</option>
              </select>
            </label>
            <div className="col-span-2 flex items-end sm:col-span-2">
              <button
                type="submit"
                className="btn-press w-full rounded-full bg-[#0071E3] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_2px_8px_rgba(0,113,227,0.28)] hover:bg-[#0062C4]"
              >
                Add Cut Row
              </button>
            </div>
          </form>

          {(project.manualBarCuts?.length ?? 0) > 0 && (
            <div className="mt-3.5 divide-y divide-black/[0.06] overflow-hidden rounded-xl bg-white ring-1 ring-black/[0.06]">
              {project.manualBarCuts!.map((c) => {
                const shp = c.bendShape ?? (c.hasEndHooks ? 'u_hook_90' : 'straight');
                return (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs"
                  >
                    <span>
                      <strong className="font-mono-num text-[#0071E3]">{c.mark}</strong> —{' '}
                      <span className="font-medium text-[#1D1D1F]">{c.description}</span>{' '}
                      <span className="font-mono-num text-[#6E6E73]">
                        ({c.barSizeMm}mm · {BAR_BEND_SHAPE_LABELS[shp]} · {c.cutLengthM}m
                        {c.legBM ? `×${c.legBM}m` : ''} × {c.qty} pcs)
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteManualCut(c.id)}
                      className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-[#FF3B30]/10 hover:text-[#D70015]"
                      title="Remove cut (can be undone)"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </AppleDisclosure>

      {/* NSCP Warnings */}
      {plan.warnings.length > 0 && (
        <div className="rounded-2xl bg-[#FFF4EB] p-4 text-xs text-[#9A3F00] ring-1 ring-[#D95D08]/25">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 text-[#D95D08]" />
            NSCP 2015 Detailing Advisory
          </div>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-6">
            {plan.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Empty State */}
      {plan.byDiameter.length === 0 ? (
        <div className="apple-card rounded-2xl px-6 py-14 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F5F5F7]">
            <Scissors className="h-6 w-6 text-[#86868B]" />
          </div>
          <h4 className="apple-headline mt-3.5 text-base font-semibold text-[#1D1D1F]">
            No Rebar Schedule in Project Yet
          </h4>
          <p className="mx-auto mt-1 max-w-md text-xs text-[#6E6E73]">
            Add a <strong className="text-[#1D1D1F]">Rebar</strong> or{' '}
            <strong className="text-[#1D1D1F]">CHB Masonry (w/ Rebar)</strong> item to your Project BOQ, add a Custom Cut Row above, or load the Sample 2-Storey House.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            {onJumpToRebarCalc && (
              <button
                type="button"
                onClick={onJumpToRebarCalc}
                className="btn-press rounded-full bg-[#0071E3] px-4 py-2 text-xs font-semibold text-white shadow-[0_2px_10px_rgba(0,113,227,0.28)] hover:bg-[#0062C4]"
              >
                Open Rebar Calculator
              </button>
            )}
            <button
              type="button"
              onClick={onLoadSampleProject}
              className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#FFF4EB] px-4 py-2 text-xs font-semibold text-[#D95D08] hover:bg-[#FFE8D6]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Load Sample 2-Storey House
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
            <div className="print-flat apple-hero-obsidian rounded-2xl p-4 text-white sm:p-5">
              <div className="apple-caption text-[10.5px] font-semibold uppercase text-white/60">
                Commercial Bars to Order
              </div>
              <div className="apple-display mt-1.5 text-[26px] font-bold text-white">
                {formatQty(plan.totals.totalBarsToOrder)}{' '}
                <span className="text-base font-medium text-white/70">pcs</span>
              </div>
              <div className="mt-1.5 text-xs text-white/65">
                {plan.byDiameter.length} size{plan.byDiameter.length > 1 ? 's' : ''} (
                {plan.byDiameter.map((d) => `${d.barSizeMm}mm`).join(', ')})
              </div>
            </div>

            <div className="print-flat apple-card rounded-2xl p-4 sm:p-5">
              <div className="apple-caption text-[10.5px] font-semibold uppercase text-[#6E6E73]">
                Ordered Steel Weight &amp; Cost
              </div>
              <div className="apple-display mt-1.5 text-[22px] font-bold text-[#1D1D1F]">
                {formatQty(plan.totals.totalOrderedWeightKg)} kg
              </div>
              <div className="mt-1.5 font-mono-num text-xs text-[#6E6E73]">
                Est. {formatPHP(plan.totals.totalOrderedCost)} (Net:{' '}
                {formatQty(plan.totals.totalNetWeightKg)} kg)
              </div>
            </div>

            <div className="print-flat apple-card rounded-2xl p-4 sm:p-5">
              <div className="apple-caption text-[10.5px] font-semibold uppercase text-[#6E6E73]">
                Proper Lap Splices
              </div>
              <div className="apple-display mt-1.5 text-[22px] font-bold text-[#1D1D1F]">
                {formatQty(plan.totals.totalSplices)} splices
              </div>
              <div className="mt-1.5 text-xs text-[#6E6E73]">
                {s.staggerSplices ? '50/50 staggered (≥1.3×Ls)' : 'Standard unstaggered'} · min 300mm
              </div>
            </div>

            <div className="print-flat apple-card rounded-2xl p-4 sm:p-5">
              <div className="apple-caption text-[10.5px] font-semibold uppercase text-[#6E6E73]">
                Waste &amp; Reusable Offcuts
              </div>
              <div className="apple-display mt-1.5 text-[22px] font-bold text-[#1D1D1F]">
                {plan.totals.overallWastePct}% offcut
              </div>
              <div className="mt-1.5 font-mono-num text-xs text-[#6E6E73]">
                Reusable:{' '}
                <span className="font-semibold text-[#B85000]">
                  {formatQty(plan.totals.totalReusableOffcutKg)} kg
                </span>{' '}
                · Scrap:{' '}
                <span className="font-semibold text-[#D70015]">
                  {formatQty(plan.totals.totalScrapKg)} kg
                </span>
              </div>
            </div>
          </div>

          {/* Fluid Sliding Diameter Filter Pills */}
          <div className="no-print flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedMm('all')}
              className={`btn-press relative z-10 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${effectiveSelectedMm === 'all'
                  ? 'text-white'
                  : 'bg-white text-[#515154] ring-1 ring-black/[0.08] hover:text-[#1D1D1F]'
                }`}
            >
              {effectiveSelectedMm === 'all' && (
                <motion.span
                  layoutId="cutting-dia-pill"
                  transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
                  className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-[#1D1D1F] shadow-xs"
                />
              )}
              All Bar Sizes ({plan.totals.totalBarsToOrder} pcs)
            </button>
            {plan.byDiameter.map((d) => (
              <button
                key={d.barSizeMm}
                type="button"
                onClick={() => setSelectedMm(d.barSizeMm)}
                className={`btn-press relative z-10 rounded-full px-3.5 py-1.5 font-mono-num text-xs font-semibold transition-colors ${effectiveSelectedMm === d.barSizeMm
                    ? 'text-white'
                    : 'bg-white text-[#515154] ring-1 ring-black/[0.08] hover:text-[#1D1D1F]'
                  }`}
              >
                {effectiveSelectedMm === d.barSizeMm && (
                  <motion.span
                    layoutId="cutting-dia-pill"
                    transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
                    className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-[#1D1D1F] shadow-xs"
                  />
                )}
                Ø{d.barSizeMm}mm — {d.barsToOrder} pcs @ {d.stockLengthM}m ({d.wastePct}%)
              </button>
            ))}
          </div>

          {/* Per-Diameter Cutting Plan Cards */}
          <div className="space-y-6">
            {visibleDiameters.map((d) => (
              <section key={d.barSizeMm} className="print-flat apple-card overflow-hidden rounded-2xl">
                {/* Diameter Header */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] bg-[#FAFAFC] px-5 py-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[#0071E3] px-3 py-0.5 font-mono-num text-sm font-bold text-white">
                        Ø {d.barSizeMm} mm
                      </span>
                      <span className="apple-headline text-sm font-semibold text-[#1D1D1F]">
                        Deformed Steel Bar · {formatSteelGradeFull(s.steelGrade)} ({d.unitWeightKgM} kg/m)
                      </span>
                      {s.perDiameterStockLength[d.barSizeMm] != null ? (
                        <span className="rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[10.5px] font-semibold text-[#005CC5] ring-1 ring-[#0071E3]/20">
                          Custom {d.stockLengthM}m
                        </span>
                      ) : s.autoOptimizeStockLength !== false ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#EDF9F1] px-2 py-0.5 text-[10.5px] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20">
                          <Sparkles className="h-2.5 w-2.5" />
                          Auto-Optimal {d.stockLengthM}m
                        </span>
                      ) : null}
                      <span className="rounded-full bg-[#FFF4EB] px-2.5 py-0.5 font-mono-num text-[11px] font-semibold text-[#D95D08] ring-1 ring-[#D95D08]/20">
                        Lap Splice: {d.spliceSpec.lapLengthM.toFixed(2)}m ({d.spliceSpec.multiplierD}d)
                      </span>
                    </div>
                    <div className="mt-1.5 text-[11px] text-[#6E6E73]">
                      {d.spliceSpec.basisLabel} · Tension ld: {d.spliceSpec.ldTensionM.toFixed(2)}m · Hook ldh (425.4.3.1): {d.spliceSpec.ldhHookM.toFixed(2)}m · 90° Hook Cut: +{d.spliceSpec.hook90AllowanceM.toFixed(2)}m (Pin Ø{d.spliceSpec.mainPinDiameterMm}mm) · Tie Pin Ø{d.spliceSpec.tiePinDiameterMm}mm
                    </div>
                  </div>
                  <div className="text-right font-mono-num">
                    <div className="text-base font-bold text-[#0071E3]">
                      Order {d.barsToOrder} pcs @ {d.stockLengthM}m
                    </div>
                    <div className="text-xs text-[#6E6E73]">
                      {formatQty(d.totalOrderedWeightKg)} kg · {formatPHP(d.estimatedMaterialCost)} · {d.wastePct}% offcut
                    </div>
                  </div>
                </div>

                <div className="space-y-5 p-5">
                  {/* Commercial Stock Length Optimizer Comparison */}
                  <div className="no-print">
                    <div className="apple-caption mb-2 text-[10.5px] font-semibold uppercase text-[#6E6E73]">
                      Commercial Stock Length Comparison (click to switch Ø{d.barSizeMm}mm stock)
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      {d.comparisons.map((comp) => {
                        const isActive = comp.stockLengthM === d.stockLengthM;
                        return (
                          <button
                            key={comp.stockLengthM}
                            type="button"
                            onClick={() =>
                              onSetDiameterStockLength(d.barSizeMm, comp.stockLengthM)
                            }
                            className={`btn-press rounded-2xl p-3 text-left transition-all ${isActive
                                ? 'bg-[#EEF5FF] ring-2 ring-[#0071E3]'
                                : 'bg-[#F7F7FA] ring-1 ring-black/[0.06] hover:bg-white hover:ring-[#0071E3]/40'
                              }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono-num text-xs font-bold text-[#1D1D1F]">
                                {comp.stockLengthM}m Stock
                              </span>
                              {comp.isRecommended && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#EDF9F1] px-2 py-0.5 text-[9.5px] font-bold text-[#1D8348]">
                                  <Award className="h-2.5 w-2.5" />
                                  Best
                                </span>
                              )}
                            </div>
                            <div className="mt-1 font-mono-num text-sm font-bold text-[#0071E3]">
                              {comp.barsNeeded} pcs
                            </div>
                            <div className="mt-0.5 font-mono-num text-[10.5px] text-[#6E6E73]">
                              {formatQty(comp.totalOrderedWeightKg)} kg · {comp.wastePct}% offcut
                            </div>
                            <div className="font-mono-num text-[10px] text-[#86868B]">
                              {comp.totalSplices} splice{comp.totalSplices === 1 ? '' : 's'}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Visual Grouped Cutting Patterns */}
                  <div>
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <h4 className="apple-caption text-[10.5px] font-semibold uppercase text-[#6E6E73]">
                        Optimized 1D Cutting Patterns ({d.patterns.length} unique → {d.barsToOrder} stock bars)
                      </h4>
                      <div className="flex flex-wrap items-center gap-2.5 text-[10.5px] text-[#6E6E73]">
                        <span className="inline-flex items-center gap-1">
                          <i className="h-2 w-2 rounded-full bg-[#0071E3]" />
                          Main
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <i className="h-2 w-2 rounded-full bg-[#0F766E]" />
                          Mesh
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <i className="h-2 w-2 rounded-full bg-[#D95D08]" />
                          Ties
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <i className="h-2 w-2 rounded-full bg-[#636366]" />
                          CHB
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <i className="h-2 w-2 rounded-full bg-[#FFCC80]" />
                          Reusable (≥{s.minReusableOffcutM}m)
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <i className="h-2 w-2 rounded-full bg-[#FFA8A8]" />
                          Scrap
                        </span>
                      </div>
                    </div>
                    <div className="space-y-2.5">
                      {d.patterns.map((p) => (
                        <PatternVisualBar key={p.patternKey} pattern={p} />
                      ))}
                    </div>
                  </div>

                  {/* Detailed Bar Bending Schedule (BBS) Table */}
                  <div>
                    <h4 className="apple-caption mb-2 text-[10.5px] font-semibold uppercase text-[#6E6E73]">
                      Bar Bending &amp; Cut Schedule — Ø{d.barSizeMm}mm ({d.totalCutPieces} pieces)
                    </h4>
                    <div className="overflow-x-auto rounded-xl ring-1 ring-black/[0.06]">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-black/[0.06] bg-[#FAFAFC] text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                            <th className="px-3.5 py-2.5">Mark</th>
                            <th className="px-3.5 py-2.5">Element / Detailing &amp; Splice Zone</th>
                            <th className="px-3.5 py-2.5 text-right">Cut Len</th>
                            <th className="px-3.5 py-2.5 text-right">Qty</th>
                            <th className="px-3.5 py-2.5 text-right">Total Len</th>
                            <th className="px-3.5 py-2.5 text-right">Weight</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/[0.05]">
                          {d.bbsRows.map((row) => (
                            <tr key={row.id} className="transition-colors hover:bg-[#F7F7FA]">
                              <td className="whitespace-nowrap px-3.5 py-2.5">
                                <span className="rounded-md bg-[#0071E3]/10 px-2 py-0.5 font-mono-num text-[11px] font-bold text-[#0071E3]">
                                  {row.mark}
                                </span>
                              </td>
                              <td className="px-3.5 py-2.5">
                                <div className="font-semibold text-[#1D1D1F]">{row.elementLabel}</div>
                                <div className="text-[11px] text-[#6E6E73]">{row.detailNote}</div>
                                <div className="text-[10.5px] font-medium text-[#D95D08]">
                                  {row.spliceZoneNote}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-mono-num font-semibold text-[#1D1D1F]">
                                {row.cutLengthM.toFixed(2)} m
                              </td>
                              <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-mono-num font-bold text-[#0071E3]">
                                {row.qty} pcs
                              </td>
                              <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-mono-num text-[#515154]">
                                {formatQty(row.totalLengthM)} m
                              </td>
                              <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-mono-num text-[#515154]">
                                {formatQty(row.totalWeightKg)} kg
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </section>
            ))}
          </div>

          {/* Roofing Steel C-Purlin 6.0m 1D Cutting Plan */}
          {plan.purlinPlan && (
            <section className="print-flat apple-card overflow-hidden rounded-2xl">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-[#FAFAFC] px-5 py-3.5">
                <div>
                  <h3 className="apple-headline text-sm font-semibold text-[#1D1D1F]">
                    Roofing Steel C-Purlins (6.0m Stock) — 1D Cutting List
                  </h3>
                  <p className="text-[11px] text-[#6E6E73]">
                    Auto-extracted from Roofing marks ({plan.purlinPlan.marks.join(', ')}) with 200mm welded lap allowance over rafters.
                  </p>
                </div>
                <div className="text-right font-mono-num text-xs">
                  <div className="font-bold text-[#0071E3]">
                    Order {plan.purlinPlan.barsToOrder} pcs (6.0m C-Purlin)
                  </div>
                  <div className="text-[#6E6E73]">
                    {plan.purlinPlan.totalPiecesNeeded} cut pieces · {plan.purlinPlan.wastePct}% offcut
                  </div>
                </div>
              </div>
              <div className="space-y-2.5 p-5">
                {plan.purlinPlan.patterns.map((p) => (
                  <PatternVisualBar key={p.patternKey} pattern={p} />
                ))}
              </div>
            </section>
          )}

          {/* NSCP 2015 7th Ed. Vol. 1 Verified Field Checklist */}
          <section className="print-flat rounded-2xl bg-[#EEF5FF]/70 p-5 ring-1 ring-[#0071E3]/15">
            <div className="apple-caption mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase text-[#005CC5]">
              <CheckCircle2 className="h-4 w-4 text-[#1D8348]" />
              NSCP 2015 (7th Ed. Vol. 1) Verified Splice, Confinement &amp; Cover Field Guide
            </div>
            <div className="grid grid-cols-1 gap-3 text-[11px] text-[#515154] sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl bg-white p-3.5 ring-1 ring-black/[0.05]">
                <div className="font-semibold text-[#1D1D1F]">SMF Columns (Sec. 418.7)</div>
                <p className="mt-1 leading-relaxed">
                  Tension lap splices <strong className="text-[#1D1D1F]">only in center half</strong> (418.7.4.3). Confine end length <strong className="text-[#1D1D1F]">l₀ ≥ max(h, L/6, 450mm)</strong> (418.7.5.1); SMF mid-height spacing ≤ min(6d, 150mm) (418.7.5.5). Extend ties ≥ 300mm into footings (418.7.5.6b).
                </p>
              </div>
              <div className="rounded-xl bg-white p-3.5 ring-1 ring-black/[0.05]">
                <div className="font-semibold text-[#1D1D1F]">SMF Beams (Sec. 418.6)</div>
                <p className="mt-1 leading-relaxed">
                  No lap splices in joints or within <strong className="text-[#1D1D1F]">2h</strong> of joint face; splice hoops ≤ min(d/4, 100mm) (418.6.3.3). 1st hoop ≤ <strong className="text-[#1D1D1F]">50mm</strong> from column face; 2h zone ≤ min(d/4, 6d, 150mm) (418.6.4.4); rest ≤ d/2.
                </p>
              </div>
              <div className="rounded-xl bg-white p-3.5 ring-1 ring-black/[0.05]">
                <div className="font-semibold text-[#1D1D1F]">Hooks, Bends &amp; Splices (425)</div>
                <p className="mt-1 leading-relaxed">
                  Min lap <strong className="text-[#1D1D1F]">300mm</strong> (425.5.2.1); no lap splices &gt; <strong className="text-[#1D1D1F]">36mm Ø</strong> (425.5.1.1). Pins: <strong className="text-[#1D1D1F]">4d</strong> ties (10–16mm), <strong className="text-[#1D1D1F]">6d</strong> main (10–25mm), <strong className="text-[#1D1D1F]">8d</strong> main (28–36mm). 135° seismic ext. ≥ max(6d, 75mm) (Table 425.3.2).
                </p>
              </div>
              <div className="rounded-xl bg-white p-3.5 ring-1 ring-black/[0.05]">
                <div className="font-semibold text-[#1D1D1F]">Concrete Cover (Table 420.6.1.3.1)</div>
                <p className="mt-1 leading-relaxed">
                  Cast against earth (Footings): <strong className="text-[#1D1D1F]">75mm</strong>. Exposed to weather/earth: <strong className="text-[#1D1D1F]">50mm</strong> (≥20mm) / <strong className="text-[#1D1D1F]">40mm</strong> (≤16mm). Interior Beams &amp; Columns: <strong className="text-[#1D1D1F]">40mm</strong>. Interior Slabs &amp; Walls: <strong className="text-[#1D1D1F]">20mm</strong>.
                </p>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
