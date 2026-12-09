import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Info,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  checkBeamNscp,
  checkColumnNscp,
  checkFootingNscp,
  checkSlabNscp,
  checkWallFootingNscp,
  type NscpCheckItem,
  type NscpMemberAuditGroup,
  type NscpProjectAudit,
  type NscpSeismicCategory,
  type NscpStatus,
} from '../engine/nscpChecker';
import type {
  ConcreteStrengthMpa,
  ProjectEstimate,
  RebarEntry,
  SlabTypeMode,
  SteelGrade,
} from '../types/estimator';
import { AppleChevron, AppleDisclosure, AppleSegmentedControl } from './ApplePrimitives';
import { SlabRebarPreviewSvg, WallFootingRebarPreviewSvg } from './RebarPreviewSvg';

interface NscpCheckerViewProps {
  project: ProjectEstimate;
  audit: NscpProjectAudit;
  seismicCategory: NscpSeismicCategory;
  onChangeSeismicCategory: (next: NscpSeismicCategory) => void;
  onEditBoqItem?: (itemId: string) => void;
  onJumpToCalculators?: () => void;
  onLoadSampleProject: () => void;
}

type CheckerMode = 'project' | 'quick';
type QuickMemberType = 'slab' | 'column' | 'beam' | 'footing' | 'wall_footing';
type StatusFilter = 'all' | 'fail' | 'warn' | 'pass';

const BAR_SIZE_OPTIONS = [10, 12, 16, 20, 25, 28, 32] as const;

function StatusPill({ status, compact = false }: { status: NscpStatus; compact?: boolean }) {
  if (status === 'pass') {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full bg-[#EDF9F1] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20 ${
          compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'
        }`}
      >
        <CheckCircle2 className="h-3 w-3 shrink-0" />
        OK
      </span>
    );
  }
  if (status === 'warn') {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full bg-[#FFF7E6] font-semibold text-[#B85000] ring-1 ring-[#D97706]/25 ${
          compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'
        }`}
      >
        <AlertTriangle className="h-3 w-3 shrink-0" />
        Review
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full bg-[#FFF0F0] font-semibold text-[#D70015] ring-1 ring-[#D70015]/20 ${
        compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'
      }`}
    >
      <XCircle className="h-3 w-3 shrink-0" />
      Fail
    </span>
  );
}

function QuickNum({
  label,
  value,
  onChange,
  unit,
  step = 'any',
  min = 0,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  unit?: string;
  step?: number | string;
  min?: number;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="truncate text-[11px] leading-4 font-medium text-[#6E6E73]" title={label}>
        {label}
      </span>
      <div className="relative flex items-center">
        <input
          type="number"
          value={Number.isFinite(value) ? value : 0}
          min={min}
          step={step}
          onChange={(e) => {
            const p = parseFloat(e.target.value);
            onChange(Number.isFinite(p) ? Math.max(min, p) : 0);
          }}
          className="apple-input h-[34px] w-full rounded-xl px-2.5 pr-10 font-mono-num text-xs leading-4 font-medium"
        />
        {unit && (
          <span className="pointer-events-none absolute right-2.5 text-[10.5px] font-medium text-[#86868B]">
            {unit}
          </span>
        )}
      </div>
    </label>
  );
}

function CheckRowsList({ checks }: { checks: NscpCheckItem[] }) {
  return (
    <div className="divide-y divide-black/[0.05]">
      {checks.map((chk) => (
        <div
          key={chk.id}
          className={`flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4 ${
            chk.status === 'fail'
              ? 'bg-[#FFF5F5]/60'
              : chk.status === 'warn'
                ? 'bg-[#FFFBF2]/60'
                : 'bg-white'
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#1D1D1F]">{chk.title}</span>
              <span className="rounded-md bg-black/[0.045] px-1.5 py-0.5 font-mono-num text-[10px] font-medium text-[#515154]">
                {chk.section}
              </span>
            </div>
            <p className="mt-0.5 text-[11.5px] leading-snug text-[#515154]">{chk.message}</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono-num text-[11px]">
              <span className="text-[#1D1D1F]">
                <span className="text-[#86868B]">Actual:</span> <strong>{chk.actual}</strong>
              </span>
              <span className="text-[#6E6E73]">
                <span className="text-[#86868B]">Limit:</span> {chk.limit}
              </span>
            </div>
          </div>
          <div className="shrink-0 sm:pt-0.5">
            <StatusPill status={chk.status} compact />
          </div>
        </div>
      ))}
    </div>
  );
}

export const NscpCheckerView: React.FC<NscpCheckerViewProps> = ({
  project,
  audit,
  seismicCategory,
  onChangeSeismicCategory,
  onEditBoqItem,
  onJumpToCalculators,
  onLoadSampleProject,
}) => {
  const [checkerMode, setCheckerMode] = useState<CheckerMode>(() =>
    audit.checkedMemberCount > 0 ? 'project' : 'quick'
  );
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(new Set());

  // --- Quick Member Checker Sandbox State ---
  const [quickMember, setQuickMember] = useState<QuickMemberType>('slab');
  const [quickConcreteMpa, setQuickConcreteMpa] = useState<ConcreteStrengthMpa>(audit.concreteMpa);
  const [quickSteelGrade, setQuickSteelGrade] = useState<SteelGrade>(audit.steelGrade);

  // Quick Slab
  const [slabL, setSlabL] = useState(6.0);
  const [slabW, setSlabW] = useState(2.5);
  const [slabT, setSlabT] = useState(120);
  const [slabMainMm, setSlabMainMm] = useState<10 | 12 | 16 | 20 | 25 | 28 | 32>(12);
  const [slabMainSpace, setSlabMainSpace] = useState(150);
  const [slabTempMm, setSlabTempMm] = useState<10 | 12 | 16 | 20 | 25 | 28 | 32>(10);
  const [slabTempSpace, setSlabTempSpace] = useState(250);
  const [slabMode, setSlabMode] = useState<SlabTypeMode>('auto');

  // Quick Column
  const [colW, setColW] = useState(350);
  const [colD, setColD] = useState(350);
  const [colHt, setColHt] = useState(3.2);
  const [colCov, setColCov] = useState(40);
  const [colBars, setColBars] = useState(8);
  const [colBarMm, setColBarMm] = useState(16);
  const [colTieMm, setColTieMm] = useState(10);
  const [colEndS, setColEndS] = useState(100);
  const [colMidS, setColMidS] = useState(150);

  // Quick Beam
  const [beamW, setBeamW] = useState(250);
  const [beamD, setBeamD] = useState(450);
  const [beamSpan, setBeamSpan] = useState(5.0);
  const [beamBars, setBeamBars] = useState(6);
  const [beamBarMm, setBeamBarMm] = useState(16);
  const [beamTieMm, setBeamTieMm] = useState(10);
  const [beamEndS, setBeamEndS] = useState(100);
  const [beamMidS, setBeamMidS] = useState(175);

  // Quick Footing
  const [ftgL, setFtgL] = useState(1.6);
  const [ftgW, setFtgW] = useState(1.6);
  const [ftgT, setFtgT] = useState(350);
  const [ftgBarMm, setFtgBarMm] = useState(16);
  const [ftgSX, setFtgSX] = useState(150);
  const [ftgSY, setFtgSY] = useState(150);

  // Quick Continuous Wall Footing
  const [wfL, setWfL] = useState(20);
  const [wfW, setWfW] = useState(450);
  const [wfT, setWfT] = useState(250);
  const [wfLongBars, setWfLongBars] = useState(3);
  const [wfLongMm, setWfLongMm] = useState<10 | 12 | 16 | 20 | 25 | 28 | 32>(12);
  const [wfTransMm, setWfTransMm] = useState<10 | 12 | 16 | 20 | 25 | 28 | 32>(10);
  const [wfTransSpace, setWfTransSpace] = useState(200);
  const [wfLayers, setWfLayers] = useState<1 | 2>(1);

  const quickResult: NscpMemberAuditGroup = useMemo(() => {
    if (quickMember === 'slab') {
      return checkSlabNscp({
        mark: 'S1',
        lengthM: slabL,
        widthM: slabW,
        thicknessMm: slabT,
        mainBarMm: slabMainMm,
        mainSpacingMm: slabMainSpace,
        tempBarMm: slabTempMm,
        tempSpacingMm: slabTempSpace,
        steelGrade: quickSteelGrade,
        slabTypeMode: slabMode,
      });
    }
    if (quickMember === 'column') {
      return checkColumnNscp({
        mark: 'C1',
        widthMm: colW,
        depthMm: colD,
        clearHeightM: colHt,
        coverMm: colCov,
        mainBarCount: colBars,
        mainBarMm: colBarMm,
        tieBarMm: colTieMm,
        endTieSpacingMm: colEndS,
        midTieSpacingMm: colMidS,
        firstOffsetMm: 50,
        seismicCategory,
      });
    }
    if (quickMember === 'beam') {
      return checkBeamNscp({
        mark: 'B1',
        widthMm: beamW,
        depthMm: beamD,
        clearSpanM: beamSpan,
        coverMm: 40,
        totalMainBars: beamBars,
        mainBarMm: beamBarMm,
        stirrupBarMm: beamTieMm,
        endStirrupSpacingMm: beamEndS,
        midStirrupSpacingMm: beamMidS,
        firstOffsetMm: 50,
        concreteMpa: quickConcreteMpa,
        steelGrade: quickSteelGrade,
        seismicCategory,
      });
    }
    if (quickMember === 'wall_footing') {
      return checkWallFootingNscp({
        mark: 'WF1',
        continuousLengthM: wfL,
        widthMm: wfW,
        thicknessMm: wfT,
        coverMm: 75,
        longBarCount: wfLongBars,
        longBarMm: wfLongMm,
        transBarMm: wfTransMm,
        transSpacingMm: wfTransSpace,
        layers: wfLayers,
        steelGrade: quickSteelGrade,
      });
    }
    return checkFootingNscp({
      mark: 'F1',
      lengthM: ftgL,
      widthM: ftgW,
      thicknessMm: ftgT,
      barMm: ftgBarMm,
      spacingXMm: ftgSX,
      spacingYMm: ftgSY,
      steelGrade: quickSteelGrade,
    });
  }, [
    quickMember,
    slabL,
    slabW,
    slabT,
    slabMainMm,
    slabMainSpace,
    slabTempMm,
    slabTempSpace,
    slabMode,
    colW,
    colD,
    colHt,
    colCov,
    colBars,
    colBarMm,
    colTieMm,
    colEndS,
    colMidS,
    beamW,
    beamD,
    beamSpan,
    beamBars,
    beamBarMm,
    beamTieMm,
    beamEndS,
    beamMidS,
    ftgL,
    ftgW,
    ftgT,
    ftgBarMm,
    ftgSX,
    ftgSY,
    wfL,
    wfW,
    wfT,
    wfLongBars,
    wfLongMm,
    wfTransMm,
    wfTransSpace,
    wfLayers,
    quickConcreteMpa,
    quickSteelGrade,
    seismicCategory,
  ]);

  const quickWallFootingPreviewEntry: RebarEntry = useMemo(
    () => ({
      id: 'quick_wf',
      mark: 'WF1',
      elementType: 'wall_footing',
      mode: 'wall_footing',
      length: wfL,
      width: wfW / 1000,
      spacingX: wfTransSpace / 1000,
      spacingY: wfTransSpace / 1000,
      layers: wfLayers,
      clearCoverMm: 75,
      barSizeMm: wfLongMm,
      secondaryBarSizeMm: wfTransMm,
      memberLength: wfL,
      memberCount: 1,
      mainBarCount: wfLongBars,
      coreWidth: 0.2,
      coreDepth: 0.2,
      stirrupSpacing: 0.15,
      stirrupSizeMm: 10,
      cutLength: 6,
      cutCount: 10,
    }),
    [wfL, wfW, wfTransSpace, wfLayers, wfLongMm, wfTransMm, wfLongBars]
  );

  const quickSlabPreviewEntry: RebarEntry = useMemo(() => {
    const shortIsW = slabW <= slabL;
    return {
      id: 'quick_slab',
      mark: 'S1',
      elementType: 'slab',
      mode: 'slab_mesh',
      length: slabL,
      width: slabW,
      spacingX: (shortIsW ? slabMainSpace : slabTempSpace) / 1000,
      spacingY: (shortIsW ? slabTempSpace : slabMainSpace) / 1000,
      layers: 2,
      slabTypeMode: slabMode,
      slabDetailing: 'cut_top_bars',
      topBarCutoffRatio: 0.25,
      barSizeMm: slabMainMm,
      secondaryBarSizeMm: slabTempMm,
      memberLength: 3.2,
      memberCount: 1,
      mainBarCount: 4,
      coreWidth: 0.2,
      coreDepth: 0.2,
      stirrupSpacing: 0.15,
      stirrupSizeMm: 10,
      cutLength: 6,
      cutCount: 10,
    };
  }, [slabL, slabW, slabMainSpace, slabTempSpace, slabMode, slabMainMm, slabTempMm]);

  const filteredGroups = useMemo(() => {
    if (statusFilter === 'all') return audit.groups;
    return audit.groups
      .map((g) => ({
        ...g,
        checks: g.checks.filter((c) => c.status === statusFilter),
      }))
      .filter((g) => g.checks.length > 0);
  }, [audit.groups, statusFilter]);

  const toggleGroup = (key: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="space-y-5">
      {/* Header + Mode Switch + Seismic Framing Basis */}
      <section className="apple-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4 sm:p-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF5FF] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#005CC5] ring-1 ring-[#0071E3]/20">
              <ShieldCheck className="h-3 w-3" />
              NSCP 2015 · 7th Ed. Vol. 1
            </span>
            <span className="font-mono-num text-[11px] text-[#6E6E73]">
              Active Project: <strong className="text-[#1D1D1F]">{project.name}</strong>
            </span>
          </div>
          <h2 className="apple-title mt-1 text-[20px] font-semibold text-[#1D1D1F]">
            NSCP Code Compliance Pre-Checker
          </h2>
          <p className="mt-0.5 text-xs text-[#6E6E73]">
            Checks dimensional minimums, One-Way / Two-Way slab rules, steel ratios (ρ), clear cover, and Zone 4 seismic tie detailing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <AppleSegmentedControl<NscpSeismicCategory>
            size="xs"
            ariaLabel="NSCP Seismic Framing Category"
            value={seismicCategory}
            onChange={onChangeSeismicCategory}
            options={[
              { value: 'smf', label: 'Zone 4 SMF (PH Std)' },
              { value: 'omf', label: 'Ordinary Frame (OMF)' },
            ]}
          />
          <AppleSegmentedControl<CheckerMode>
            size="xs"
            ariaLabel="Checker Mode"
            value={checkerMode}
            onChange={setCheckerMode}
            options={[
              {
                value: 'project',
                label: `Project Audit (${audit.checkedMemberCount})`,
              },
              { value: 'quick', label: 'Quick Member Checker' },
            ]}
          />
        </div>
      </section>

      {checkerMode === 'project' ? (
        <div className="space-y-4">
          {/* Overall Verdict Hero Banner */}
          <section
            className={`apple-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5 ring-1 ${
              audit.checkedMemberCount === 0
                ? 'bg-white ring-black/[0.06]'
                : audit.overallStatus === 'fail'
                  ? 'bg-[#FFF5F5] ring-[#D70015]/20'
                  : audit.overallStatus === 'warn'
                    ? 'bg-[#FFFBF2] ring-[#D97706]/25'
                    : 'bg-[#F2FBF5] ring-[#1D8348]/20'
            }`}
          >
            <div className="flex items-start gap-3.5">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                  audit.checkedMemberCount === 0
                    ? 'bg-[#F2F2F7] text-[#6E6E73]'
                    : audit.overallStatus === 'fail'
                      ? 'bg-[#D70015] text-white'
                      : audit.overallStatus === 'warn'
                        ? 'bg-[#D97706] text-white'
                        : 'bg-[#1D8348] text-white'
                }`}
              >
                {audit.overallStatus === 'fail' ? (
                  <ShieldAlert className="h-5 w-5" />
                ) : (
                  <ShieldCheck className="h-5 w-5" />
                )}
              </div>
              <div>
                <h3 className="apple-headline text-base font-bold text-[#1D1D1F]">
                  {audit.verdictLabel}
                </h3>
                <p className="mt-0.5 text-xs text-[#515154]">{audit.verdictSubtitle}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`btn-press rounded-full px-3 py-1.5 font-mono-num text-xs font-semibold transition-colors ${
                  statusFilter === 'all'
                    ? 'bg-[#1D1D1F] text-white'
                    : 'bg-white text-[#515154] ring-1 ring-black/[0.08] hover:text-[#1D1D1F]'
                }`}
              >
                All ({audit.counts.total})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('fail')}
                className={`btn-press rounded-full px-3 py-1.5 font-mono-num text-xs font-semibold transition-colors ${
                  statusFilter === 'fail'
                    ? 'bg-[#D70015] text-white'
                    : 'bg-white text-[#D70015] ring-1 ring-[#D70015]/25 hover:bg-[#FFF0F0]'
                }`}
              >
                Fail ({audit.counts.fail})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('warn')}
                className={`btn-press rounded-full px-3 py-1.5 font-mono-num text-xs font-semibold transition-colors ${
                  statusFilter === 'warn'
                    ? 'bg-[#D97706] text-white'
                    : 'bg-white text-[#B85000] ring-1 ring-[#D97706]/25 hover:bg-[#FFF7E6]'
                }`}
              >
                Review ({audit.counts.warn})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('pass')}
                className={`btn-press rounded-full px-3 py-1.5 font-mono-num text-xs font-semibold transition-colors ${
                  statusFilter === 'pass'
                    ? 'bg-[#1D8348] text-white'
                    : 'bg-white text-[#1D8348] ring-1 ring-[#1D8348]/25 hover:bg-[#EDF9F1]'
                }`}
              >
                OK ({audit.counts.pass})
              </button>
            </div>
          </section>

          {audit.checkedMemberCount === 0 && (
            <div className="apple-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4">
              <div className="text-xs text-[#515154]">
                No structural building members (Columns, Beams, Slabs, Footings, CHB) in this project BOQ yet. Test any member immediately in the{' '}
                <strong className="text-[#1D1D1F]">Quick Member Checker</strong> or load the Sample 2-Storey House.
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCheckerMode('quick')}
                  className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0062C4]"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Open Quick Checker
                </button>
                <button
                  type="button"
                  onClick={onLoadSampleProject}
                  className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#FFF4EB] px-3.5 py-1.5 text-xs font-semibold text-[#D95D08] hover:bg-[#FFE8D6]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Load Sample House
                </button>
                {onJumpToCalculators && (
                  <button
                    type="button"
                    onClick={onJumpToCalculators}
                    className="btn-press rounded-full bg-[#F2F2F7] px-3.5 py-1.5 text-xs font-semibold text-[#1D1D1F] hover:bg-black/[0.08]"
                  >
                    Go to Calculators
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Member Audit Cards */}
          <div className="space-y-3">
            {filteredGroups.map((group) => {
              const isOpen = !collapsedKeys.has(group.key);
              const failCnt = group.checks.filter((c) => c.status === 'fail').length;
              const warnCnt = group.checks.filter((c) => c.status === 'warn').length;

              return (
                <div
                  key={group.key}
                  className="apple-card overflow-hidden rounded-2xl ring-1 ring-black/[0.06]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FAFAFC] px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.key)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <AppleChevron
                        isOpen={isOpen}
                        className="h-4 w-4 shrink-0 text-[#6E6E73]"
                      />
                      <span className="rounded-lg bg-[#EEF5FF] px-2 py-0.5 font-mono-num text-xs font-bold text-[#005CC5]">
                        {group.mark}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-[#1D1D1F]">
                            {group.memberLabel}
                          </span>
                          <span className="font-mono-num text-[11px] text-[#6E6E73]">
                            {group.dimensionsText}
                          </span>
                        </div>
                        {group.rebarText && (
                          <div className="font-mono-num text-[10.5px] text-[#86868B]">
                            {group.rebarText}
                          </div>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-2">
                      {failCnt > 0 && (
                        <span className="font-mono-num text-[11px] font-semibold text-[#D70015]">
                          {failCnt} fail
                        </span>
                      )}
                      {warnCnt > 0 && (
                        <span className="font-mono-num text-[11px] font-semibold text-[#B85000]">
                          {warnCnt} review
                        </span>
                      )}
                      <StatusPill status={group.overallStatus} compact />
                      {group.sourceItemId && onEditBoqItem && (
                        <button
                          type="button"
                          onClick={() => onEditBoqItem(group.sourceItemId!)}
                          className="btn-press inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0071E3] ring-1 ring-[#0071E3]/25 hover:bg-[#EEF5FF]"
                          title="Edit this member in Calculators"
                        >
                          <Edit3 className="h-3 w-3" />
                          Fix
                        </button>
                      )}
                    </div>
                  </div>

                  <AppleDisclosure isOpen={isOpen}>
                    <div className="border-t border-black/[0.06]">
                      <CheckRowsList checks={group.checks} />
                    </div>
                  </AppleDisclosure>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* QUICK SINGLE-MEMBER NSCP CHECKER SANDBOX */
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
          {/* Left: Quick Member Inputs */}
          <div className="apple-card space-y-4 rounded-2xl p-5 xl:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="apple-caption text-[11px] font-semibold uppercase text-[#6E6E73]">
                Select Structural Member
              </span>
              <AppleSegmentedControl<QuickMemberType>
                size="xs"
                ariaLabel="Quick Check Member Type"
                value={quickMember}
                onChange={setQuickMember}
                options={[
                  { value: 'slab', label: 'Slab' },
                  { value: 'column', label: 'Column' },
                  { value: 'beam', label: 'Beam' },
                  { value: 'footing', label: 'Footing' },
                  { value: 'wall_footing', label: 'Wall Ftg' },
                ]}
              />
            </div>

            {/* Common Material Specs */}
            <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-[#F5F5F7] p-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#6E6E73]">Concrete f&apos;c</span>
                <select
                  value={quickConcreteMpa}
                  onChange={(e) => setQuickConcreteMpa(Number(e.target.value) as ConcreteStrengthMpa)}
                  className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                >
                  <option value={17}>17 MPa (2,500 psi)</option>
                  <option value={21}>21 MPa (3,000 psi · SMF Min)</option>
                  <option value={24}>24 MPa (3,500 psi)</option>
                  <option value={28}>28 MPa (4,000 psi)</option>
                  <option value={35}>35 MPa (5,000 psi)</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#6E6E73]">Steel Grade (fy)</span>
                <select
                  value={quickSteelGrade}
                  onChange={(e) => setQuickSteelGrade(e.target.value as SteelGrade)}
                  className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                >
                  <option value="grade40">Grade 40 (275 MPa)</option>
                  <option value="grade60">Grade 60 (415 MPa)</option>
                </select>
              </label>
            </div>

            {quickMember === 'slab' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <QuickNum label="Length (L)" value={slabL} onChange={setSlabL} unit="m" step={0.1} />
                  <QuickNum label="Width (W)" value={slabW} onChange={setSlabW} unit="m" step={0.1} />
                  <QuickNum label="Thickness (h)" value={slabT} onChange={setSlabT} unit="mm" step={5} />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E6E73]">Main Bar (Short Span)</span>
                    <select
                      value={slabMainMm}
                      onChange={(e) => setSlabMainMm(Number(e.target.value) as typeof slabMainMm)}
                      className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                    >
                      {BAR_SIZE_OPTIONS.map((mm) => (
                        <option key={mm} value={mm}>Ø{mm} mm</option>
                      ))}
                    </select>
                  </label>
                  <QuickNum label="Main Spacing" value={slabMainSpace} onChange={setSlabMainSpace} unit="mm" step={25} />
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E6E73]">Temp / Long Bar</span>
                    <select
                      value={slabTempMm}
                      onChange={(e) => setSlabTempMm(Number(e.target.value) as typeof slabTempMm)}
                      className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                    >
                      {BAR_SIZE_OPTIONS.map((mm) => (
                        <option key={mm} value={mm}>Ø{mm} mm</option>
                      ))}
                    </select>
                  </label>
                  <QuickNum label="Temp / Long Spacing" value={slabTempSpace} onChange={setSlabTempSpace} unit="mm" step={25} />
                </div>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E6E73]">Slab Span Mode</span>
                  <select
                    value={slabMode}
                    onChange={(e) => setSlabMode(e.target.value as SlabTypeMode)}
                    className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                  >
                    <option value="auto">Auto Detect (NSCP L/S ≥ 2.0)</option>
                    <option value="one_way">Force One-Way Slab</option>
                    <option value="two_way">Force Two-Way Slab</option>
                  </select>
                </label>
                <SlabRebarPreviewSvg entry={quickSlabPreviewEntry} />
              </div>
            )}

            {quickMember === 'column' && (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <QuickNum label="Width (b)" value={colW} onChange={setColW} unit="mm" step={25} />
                <QuickNum label="Depth (h)" value={colD} onChange={setColD} unit="mm" step={25} />
                <QuickNum label="Clear Height" value={colHt} onChange={setColHt} unit="m" step={0.1} />
                <QuickNum label="Main Bars" value={colBars} onChange={(v) => setColBars(Math.round(v))} unit="pcs" step={2} min={4} />
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E6E73]">Main Bar Ø</span>
                  <select
                    value={colBarMm}
                    onChange={(e) => setColBarMm(Number(e.target.value))}
                    className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                  >
                    {BAR_SIZE_OPTIONS.map((mm) => (
                      <option key={mm} value={mm}>Ø{mm} mm</option>
                    ))}
                  </select>
                </label>
                <QuickNum label="Cover" value={colCov} onChange={setColCov} unit="mm" step={5} />
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E6E73]">Tie Ø</span>
                  <select
                    value={colTieMm}
                    onChange={(e) => setColTieMm(Number(e.target.value))}
                    className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                  >
                    <option value={10}>Ø10 mm</option>
                    <option value={12}>Ø12 mm</option>
                  </select>
                </label>
                <QuickNum label="End Tie O.C." value={colEndS} onChange={setColEndS} unit="mm" step={25} />
                <QuickNum label="Mid Tie O.C." value={colMidS} onChange={setColMidS} unit="mm" step={25} />
              </div>
            )}

            {quickMember === 'beam' && (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <QuickNum label="Width (bw)" value={beamW} onChange={setBeamW} unit="mm" step={25} />
                <QuickNum label="Depth (h)" value={beamD} onChange={setBeamD} unit="mm" step={25} />
                <QuickNum label="Clear Span" value={beamSpan} onChange={setBeamSpan} unit="m" step={0.25} />
                <QuickNum label="Total Main Bars" value={beamBars} onChange={(v) => setBeamBars(Math.round(v))} unit="pcs" step={1} min={2} />
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E6E73]">Main Bar Ø</span>
                  <select
                    value={beamBarMm}
                    onChange={(e) => setBeamBarMm(Number(e.target.value))}
                    className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                  >
                    {BAR_SIZE_OPTIONS.map((mm) => (
                      <option key={mm} value={mm}>Ø{mm} mm</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E6E73]">Stirrup Ø</span>
                  <select
                    value={beamTieMm}
                    onChange={(e) => setBeamTieMm(Number(e.target.value))}
                    className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                  >
                    <option value={10}>Ø10 mm</option>
                    <option value={12}>Ø12 mm</option>
                  </select>
                </label>
                <QuickNum label="End Hoop O.C." value={beamEndS} onChange={setBeamEndS} unit="mm" step={25} />
                <QuickNum label="Mid Stirrup O.C." value={beamMidS} onChange={setBeamMidS} unit="mm" step={25} />
              </div>
            )}

            {quickMember === 'footing' && (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <QuickNum label="Length (L)" value={ftgL} onChange={setFtgL} unit="m" step={0.1} />
                <QuickNum label="Width (W)" value={ftgW} onChange={setFtgW} unit="m" step={0.1} />
                <QuickNum label="Thickness (h)" value={ftgT} onChange={setFtgT} unit="mm" step={25} />
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E6E73]">Bar Ø</span>
                  <select
                    value={ftgBarMm}
                    onChange={(e) => setFtgBarMm(Number(e.target.value))}
                    className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                  >
                    {BAR_SIZE_OPTIONS.map((mm) => (
                      <option key={mm} value={mm}>Ø{mm} mm</option>
                    ))}
                  </select>
                </label>
                <QuickNum label="Spacing X" value={ftgSX} onChange={setFtgSX} unit="mm" step={25} />
                <QuickNum label="Spacing Y" value={ftgSY} onChange={setFtgSY} unit="mm" step={25} />
              </div>
            )}

            {quickMember === 'wall_footing' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <QuickNum label="Cont. Length (L)" value={wfL} onChange={setWfL} unit="m" step={1} />
                  <QuickNum label="Width (W)" value={wfW} onChange={setWfW} unit="mm" step={50} />
                  <QuickNum label="Thickness (h)" value={wfT} onChange={setWfT} unit="mm" step={25} />
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <QuickNum
                    label="Long. Bars"
                    value={wfLongBars}
                    onChange={(v) => setWfLongBars(Math.max(2, Math.round(v)))}
                    unit="bars"
                    step={1}
                    min={2}
                  />
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E6E73]">Long. Bar Ø</span>
                    <select
                      value={wfLongMm}
                      onChange={(e) => setWfLongMm(Number(e.target.value) as typeof wfLongMm)}
                      className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                    >
                      {BAR_SIZE_OPTIONS.map((mm) => (
                        <option key={mm} value={mm}>Ø{mm} mm</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E6E73]">Trans. Bar Ø</span>
                    <select
                      value={wfTransMm}
                      onChange={(e) => setWfTransMm(Number(e.target.value) as typeof wfTransMm)}
                      className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                    >
                      {BAR_SIZE_OPTIONS.map((mm) => (
                        <option key={mm} value={mm}>Ø{mm} mm</option>
                      ))}
                    </select>
                  </label>
                  <QuickNum label="Trans. O.C." value={wfTransSpace} onChange={setWfTransSpace} unit="mm" step={25} />
                  <label className="col-span-1 flex flex-col gap-1 sm:col-span-2">
                    <span className="text-[11px] font-medium text-[#6E6E73]">Layers</span>
                    <select
                      value={wfLayers}
                      onChange={(e) => setWfLayers(Number(e.target.value) as 1 | 2)}
                      className="apple-input h-[34px] w-full rounded-xl px-2.5 text-xs leading-4 font-medium"
                    >
                      <option value={1}>1 Layer (Bottom — Standard CHB)</option>
                      <option value={2}>2 Layers (Top &amp; Bottom — Heavy)</option>
                    </select>
                  </label>
                </div>
                <WallFootingRebarPreviewSvg entry={quickWallFootingPreviewEntry} />
              </div>
            )}
          </div>

          {/* Right: Live Instant NSCP Result Card */}
          <div className="apple-card overflow-hidden rounded-2xl xl:col-span-7">
            <div
              className={`flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] px-5 py-4 ${
                quickResult.overallStatus === 'fail'
                  ? 'bg-[#FFF5F5]'
                  : quickResult.overallStatus === 'warn'
                    ? 'bg-[#FFFBF2]'
                    : 'bg-[#F2FBF5]'
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-[#1D1D1F]">
                    {quickResult.memberLabel} — {quickResult.dimensionsText}
                  </span>
                </div>
                {quickResult.rebarText && (
                  <div className="mt-0.5 font-mono-num text-xs text-[#6E6E73]">
                    {quickResult.rebarText}
                  </div>
                )}
              </div>
              <StatusPill status={quickResult.overallStatus} />
            </div>
            <CheckRowsList checks={quickResult.checks} />
          </div>
        </div>
      )}

      {/* Professional Engineering Scope Notice */}
      <div className="flex items-start gap-2.5 rounded-2xl bg-white/80 px-4 py-3 text-[11.5px] text-[#6E6E73] ring-1 ring-black/[0.06]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0071E3]" />
        <p>
          <strong className="text-[#1D1D1F]">Engineering Scope Note:</strong> This NSCP 2015 7th Ed. Vol. 1 checker verifies dimensional limits, One-Way/Two-Way slab classification, minimum/maximum reinforcement ratios (ρ), cover, and seismic detailing rules. It does not replace full factored-load structural analysis (moment, shear, torsion, punching shear, soil bearing, or seismic drift) signed &amp; sealed by a licensed Philippine Civil / Structural Engineer.
        </p>
      </div>
    </div>
  );
};
