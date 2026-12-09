import type {
  ConcreteEntry,
  ConcreteInputs,
  ConcreteStrengthMpa,
  MasonryInputs,
  ProjectEstimate,
  RebarEntry,
  RebarInputs,
  SteelGrade,
} from '../types/estimator';
import { getConcreteEntries, getMasonryEntries, getRebarEntries } from './csaCalculators';
import { resolveCuttingSettings } from './cuttingList';
import {
  calcSlabRebarDetailing,
  calcStirrupsPerMember,
  calcWallFootingRebarDetailing,
  classifySlabBehavior,
  getResolvedStirrupZones,
  resolveRebarModeForElement,
} from './rebarDetailing';

export type NscpStatus = 'pass' | 'warn' | 'fail';
export type NscpSeismicCategory = 'smf' | 'omf';
export type NscpMemberCategory =
  | 'materials'
  | 'column'
  | 'beam'
  | 'slab'
  | 'footing'
  | 'masonry';

export interface NscpCheckItem {
  id: string;
  category: NscpMemberCategory;
  mark: string;
  memberLabel: string;
  title: string;
  section: string;
  status: NscpStatus;
  actual: string;
  limit: string;
  message: string;
  sourceItemId?: string;
}

export interface NscpMemberAuditGroup {
  key: string;
  category: NscpMemberCategory;
  mark: string;
  memberLabel: string;
  dimensionsText: string;
  rebarText?: string;
  overallStatus: NscpStatus;
  checks: NscpCheckItem[];
  sourceItemId?: string;
}

export interface NscpProjectAudit {
  seismicCategory: NscpSeismicCategory;
  concreteMpa: ConcreteStrengthMpa;
  steelGrade: SteelGrade;
  overallStatus: NscpStatus;
  verdictLabel: string;
  verdictSubtitle: string;
  counts: {
    pass: number;
    warn: number;
    fail: number;
    total: number;
  };
  groups: NscpMemberAuditGroup[];
  checkedMemberCount: number;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pos(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}

function barAreaMm2(mm: number): number {
  return (Math.PI / 4) * mm * mm;
}

function normalizeMark(mark: string): string {
  return mark.trim().toUpperCase();
}

function worstStatus(statuses: NscpStatus[]): NscpStatus {
  if (statuses.includes('fail')) return 'fail';
  if (statuses.includes('warn')) return 'warn';
  return 'pass';
}

function minShrinkageRatio(steelGrade: SteelGrade): number {
  // NSCP 2015 Table 424.4.3.2: 0.0020 for Grade 40 (fy < 420 MPa), 0.0018 for Grade 60 (fy = 415/420 MPa)
  return steelGrade === 'grade60' ? 0.0018 : 0.002;
}

function concreteMixMpa(mixClass: ConcreteInputs['mixClass']): {
  mpa: number;
  psi: number;
  label: string;
} {
  switch (mixClass) {
    case 'AA':
      return { mpa: 28, psi: 4000, label: 'Class AA (28 MPa / 4,000 psi)' };
    case 'A':
      return { mpa: 21, psi: 3000, label: 'Class A (21 MPa / 3,000 psi)' };
    case 'B':
      return { mpa: 17, psi: 2500, label: 'Class B (17 MPa / 2,500 psi)' };
    case 'C':
      return { mpa: 14, psi: 2000, label: 'Class C (14 MPa / 2,000 psi)' };
  }
}

// ============================================================
// INDIVIDUAL MEMBER CHECKERS (shared by Project Audit & Quick Checker)
// ============================================================

export interface QuickSlabCheckInput {
  mark?: string;
  lengthM: number;
  widthM: number;
  thicknessMm: number;
  mainBarMm: number;
  mainSpacingMm: number;
  tempBarMm: number;
  tempSpacingMm: number;
  steelGrade: SteelGrade;
  slabTypeMode?: 'auto' | 'one_way' | 'two_way';
}

export function checkSlabNscp(
  input: QuickSlabCheckInput,
  sourceItemId?: string
): NscpMemberAuditGroup {
  const mark = input.mark?.trim() || 'S1';
  const L = pos(input.lengthM);
  const W = pos(input.widthM);
  const hMm = pos(input.thicknessMm);
  const cls = classifySlabBehavior(L, W, input.slabTypeMode ?? 'auto');
  const isOneWay = cls.behavior === 'one_way';
  const rhoMin = minShrinkageRatio(input.steelGrade);
  const fyMpa = input.steelGrade === 'grade60' ? 415 : 275;

  const checks: NscpCheckItem[] = [];

  // 1. Slab Action Classification (informational pass)
  checks.push({
    id: `${mark}_slab_type`,
    category: 'slab',
    mark,
    memberLabel: cls.label,
    title: 'Slab Span Classification (One-Way vs. Two-Way)',
    section: 'NSCP 407 / 408',
    status: 'pass',
    actual: `${cls.label} (L/S = ${cls.aspectRatio.toFixed(2)}, m = ${cls.mRatio.toFixed(2)})`,
    limit: 'L/S ≥ 2.0 One-Way · < 2.0 Two-Way',
    message: cls.summary,
    sourceItemId,
  });

  // 2. Minimum Thickness for Deflection Control (NSCP Table 407.3.1.1 / Sec. 408.3.1.1)
  if (hMm > 0) {
    const absMinMm = 100;
    const status: NscpStatus =
      hMm < absMinMm ? 'fail' : hMm < cls.minThicknessMm ? 'warn' : 'pass';
    checks.push({
      id: `${mark}_slab_thick`,
      category: 'slab',
      mark,
      memberLabel: cls.label,
      title: 'Minimum Slab Thickness (Deflection Control)',
      section: isOneWay ? 'NSCP Table 407.3.1.1' : 'NSCP Sec. 408.3.1.1',
      status,
      actual: `${Math.round(hMm)} mm`,
      limit: `≥ ${cls.minThicknessMm} mm (${isOneWay ? 'L_short / 24' : 'Perim / 180'}, min 100mm)`,
      message:
        status === 'fail'
          ? `Slab thickness (${Math.round(hMm)} mm) is below the 100 mm structural suspended slab minimum.`
          : status === 'warn'
            ? `Thickness (${Math.round(hMm)} mm) is thinner than NSCP deflection-control guide (${cls.minThicknessMm} mm); deflection calculation required.`
            : `OK — ${Math.round(hMm)} mm meets NSCP deflection-control minimum (${cls.minThicknessMm} mm).`,
      sourceItemId,
    });
  }

  // 3. Main Flexural Steel Ratio & Max Spacing (Short Span)
  const mainMm = pos(input.mainBarMm);
  const mainSMm = pos(input.mainSpacingMm);
  if (mainMm > 0 && mainSMm > 0 && hMm > 0) {
    const asMainPerM = (barAreaMm2(mainMm) * 1000) / mainSMm;
    const rhoMain = asMainPerM / (1000 * hMm);
    const rhoOk = rhoMain >= rhoMin;
    checks.push({
      id: `${mark}_slab_rho_main`,
      category: 'slab',
      mark,
      memberLabel: cls.label,
      title: 'Minimum Main Steel Ratio (Short Span)',
      section: 'NSCP Table 424.4.3.2',
      status: rhoOk ? 'pass' : 'fail',
      actual: `ρ = ${(rhoMain * 100).toFixed(3)}% (Ø${mainMm} @ ${Math.round(mainSMm)}mm)`,
      limit: `≥ ${(rhoMin * 100).toFixed(2)}% (fy = ${fyMpa} MPa)`,
      message: rhoOk
        ? `OK — Main short-span steel ratio exceeds NSCP minimum shrinkage/flexural steel.`
        : `Insufficient steel — tighten spacing or upsize main bars to reach ρ ≥ ${(rhoMin * 100).toFixed(2)}%.`,
      sourceItemId,
    });

    const maxMainSpace = isOneWay ? Math.min(3 * hMm, 450) : Math.min(2 * hMm, 450);
    const spaceOk = mainSMm <= maxMainSpace;
    checks.push({
      id: `${mark}_slab_smax_main`,
      category: 'slab',
      mark,
      memberLabel: cls.label,
      title: 'Maximum Main Bar Spacing',
      section: isOneWay ? 'NSCP Sec. 407.7.2.3' : 'NSCP Sec. 408.7.2.2',
      status: spaceOk ? 'pass' : 'fail',
      actual: `${Math.round(mainSMm)} mm O.C.`,
      limit: `≤ ${Math.round(maxMainSpace)} mm (${isOneWay ? 'min(3h, 450)' : 'min(2h, 450)'})`,
      message: spaceOk
        ? `OK — Main bar spacing is within NSCP maximum spacing.`
        : `Too wide — reduce main bar spacing to ≤ ${Math.round(maxMainSpace)} mm O.C.`,
      sourceItemId,
    });
  }

  // 4. Temperature / Long-Span Steel Ratio & Max Spacing
  const tempMm = pos(input.tempBarMm) || mainMm;
  const tempSMm = pos(input.tempSpacingMm);
  if (tempMm > 0 && tempSMm > 0 && hMm > 0) {
    const asTempPerM = (barAreaMm2(tempMm) * 1000) / tempSMm;
    const rhoTemp = asTempPerM / (1000 * hMm);
    const rhoTempOk = rhoTemp >= rhoMin;
    checks.push({
      id: `${mark}_slab_rho_temp`,
      category: 'slab',
      mark,
      memberLabel: cls.label,
      title: isOneWay
        ? 'Minimum Shrinkage & Temp Steel Ratio (Long Span)'
        : 'Minimum Secondary Flexural Steel Ratio (Long Span)',
      section: 'NSCP Table 424.4.3.2',
      status: rhoTempOk ? 'pass' : 'fail',
      actual: `ρ = ${(rhoTemp * 100).toFixed(3)}% (Ø${tempMm} @ ${Math.round(tempSMm)}mm)`,
      limit: `≥ ${(rhoMin * 100).toFixed(2)}% (fy = ${fyMpa} MPa)`,
      message: rhoTempOk
        ? `OK — Long-span steel meets NSCP minimum temperature & shrinkage reinforcement.`
        : `Insufficient steel — tighten long-span spacing or upsize bar so ρ ≥ ${(rhoMin * 100).toFixed(2)}%.`,
      sourceItemId,
    });

    const maxTempSpace = isOneWay ? Math.min(5 * hMm, 450) : Math.min(2 * hMm, 450);
    const tempSpaceOk = tempSMm <= maxTempSpace;
    checks.push({
      id: `${mark}_slab_smax_temp`,
      category: 'slab',
      mark,
      memberLabel: cls.label,
      title: isOneWay ? 'Maximum Temp Bar Spacing' : 'Maximum Long-Span Bar Spacing',
      section: isOneWay ? 'NSCP Sec. 424.4.3.3' : 'NSCP Sec. 408.7.2.2',
      status: tempSpaceOk ? 'pass' : 'fail',
      actual: `${Math.round(tempSMm)} mm O.C.`,
      limit: `≤ ${Math.round(maxTempSpace)} mm (${isOneWay ? 'min(5h, 450)' : 'min(2h, 450)'})`,
      message: tempSpaceOk
        ? `OK — Long-span bar spacing complies with NSCP limit.`
        : `Too wide — reduce long-span spacing to ≤ ${Math.round(maxTempSpace)} mm O.C.`,
      sourceItemId,
    });
  }

  return {
    key: `slab_${mark}`,
    category: 'slab',
    mark,
    memberLabel: cls.label,
    dimensionsText: `${L}m × ${W}m${hMm > 0 ? ` × ${Math.round(hMm)}mm thick` : ''}`,
    rebarText:
      mainMm > 0
        ? `Main Ø${mainMm}@${Math.round(mainSMm)}mm · ${isOneWay ? 'Temp' : 'Long'} Ø${tempMm}@${Math.round(tempSMm)}mm`
        : undefined,
    overallStatus: worstStatus(checks.map((c) => c.status)),
    checks,
    sourceItemId,
  };
}

export interface QuickColumnCheckInput {
  mark?: string;
  widthMm: number;
  depthMm: number;
  clearHeightM: number;
  coverMm: number;
  mainBarCount: number;
  mainBarMm: number;
  tieBarMm: number;
  endTieSpacingMm: number;
  midTieSpacingMm: number;
  firstOffsetMm?: number;
  confinementLengthMm?: number;
  seismicCategory: NscpSeismicCategory;
}

export function checkColumnNscp(
  input: QuickColumnCheckInput,
  sourceItemId?: string
): NscpMemberAuditGroup {
  const mark = input.mark?.trim() || 'C1';
  const bMm = pos(input.widthMm);
  const hMm = pos(input.depthMm);
  const minDim = Math.min(bMm, hMm);
  const maxDim = Math.max(bMm, hMm);
  const isSmf = input.seismicCategory === 'smf';
  const checks: NscpCheckItem[] = [];

  // 1. Min Dimension & Aspect Ratio (NSCP Sec. 418.7.2.1)
  if (minDim > 0) {
    const dimStatus: NscpStatus =
      minDim < 200 ? 'fail' : minDim < 300 ? (isSmf ? 'fail' : 'warn') : 'pass';
    checks.push({
      id: `${mark}_col_dim`,
      category: 'column',
      mark,
      memberLabel: 'RC Column',
      title: 'Minimum Column Dimension',
      section: 'NSCP Sec. 418.7.2.1(a)',
      status: dimStatus,
      actual: `${Math.round(bMm)} × ${Math.round(hMm)} mm (min ${Math.round(minDim)} mm)`,
      limit: isSmf ? '≥ 300 mm (Zone 4 SMF)' : '≥ 200 mm (OMF)',
      message:
        dimStatus === 'fail'
          ? `Column width (${Math.round(minDim)} mm) fails ${isSmf ? 'NSCP Zone 4 SMF 300 mm minimum' : '200 mm practical minimum'}.`
          : dimStatus === 'warn'
            ? `OK for Ordinary frames only — Zone 4 SMF requires ≥ 300 mm.`
            : `OK — Column cross-section meets NSCP minimum width.`,
      sourceItemId,
    });

    const aspect = maxDim > 0 ? minDim / maxDim : 1;
    if (isSmf) {
      checks.push({
        id: `${mark}_col_aspect`,
        category: 'column',
        mark,
        memberLabel: 'RC Column',
        title: 'Column Dimension Aspect Ratio (b/h)',
        section: 'NSCP Sec. 418.7.2.1(b)',
        status: aspect >= 0.4 ? 'pass' : 'fail',
        actual: `${aspect.toFixed(2)}`,
        limit: '≥ 0.40',
        message:
          aspect >= 0.4
            ? 'OK — Cross-section aspect ratio meets SMF column rule.'
            : 'Aspect ratio < 0.40 — member behaves as a wall/blade column; apply shear-wall detailing.',
        sourceItemId,
      });
    }
  }

  // 2. Longitudinal Steel Ratio & Bar Count (NSCP Sec. 410.6.1.1 & 418.7.4.1)
  const nBars = Math.round(pos(input.mainBarCount));
  const db = pos(input.mainBarMm);
  if (nBars > 0 && db > 0 && bMm > 0 && hMm > 0) {
    const ag = bMm * hMm;
    const ast = nBars * barAreaMm2(db);
    const rho = ast / ag;
    const rhoMax = isSmf ? 0.06 : 0.08;
    const rhoStatus: NscpStatus =
      rho < 0.01 || rho > rhoMax ? 'fail' : rho > 0.04 ? 'warn' : 'pass';

    checks.push({
      id: `${mark}_col_rho`,
      category: 'column',
      mark,
      memberLabel: 'RC Column',
      title: 'Longitudinal Steel Ratio (ρg = Ast / Ag)',
      section: isSmf ? 'NSCP Sec. 418.7.4.1' : 'NSCP Sec. 410.6.1.1',
      status: rhoStatus,
      actual: `${(rho * 100).toFixed(2)}% (${nBars}–Ø${db}mm = ${Math.round(ast)} mm²)`,
      limit: `1.00% – ${(rhoMax * 100).toFixed(0)}% (ideal ≤ 4% congestion)`,
      message:
        rho < 0.01
          ? `Under-reinforced (${(rho * 100).toFixed(2)}% < 1.0%) — add bars or increase bar diameter.`
          : rho > rhoMax
            ? `Over-reinforced (${(rho * 100).toFixed(2)}% > ${(rhoMax * 100).toFixed(0)}%) — enlarge column section.`
            : rho > 0.04
              ? `Meets max ${(rhoMax * 100).toFixed(0)}%, but > 4% may cause lap-splice rebar congestion.`
              : `OK — Longitudinal reinforcement ratio is right inside the NSCP sweet spot (1%–4%).`,
      sourceItemId,
    });

    checks.push({
      id: `${mark}_col_bars`,
      category: 'column',
      mark,
      memberLabel: 'RC Column',
      title: 'Minimum Longitudinal Bars & Bar Size',
      section: 'NSCP Sec. 410.7.3.1',
      status: nBars < 4 ? 'fail' : db < 16 && isSmf ? 'warn' : 'pass',
      actual: `${nBars} bars · Ø${db}mm`,
      limit: isSmf ? '≥ 4 bars · Ø16mm typical SMF' : '≥ 4 bars',
      message:
        nBars < 4
          ? 'Rectangular tied columns require at least 4 corner longitudinal bars.'
          : db < 16 && isSmf
            ? `Ø${db}mm main bars are smaller than standard PH Zone 4 column practice (≥ Ø16mm).`
            : 'OK — Bar count and diameter meet column detailing standards.',
      sourceItemId,
    });
  }

  // 3. Clear Concrete Cover (NSCP Table 420.6.1.3.1)
  if (input.coverMm > 0) {
    const covOk = input.coverMm >= 40;
    checks.push({
      id: `${mark}_col_cover`,
      category: 'column',
      mark,
      memberLabel: 'RC Column',
      title: 'Clear Concrete Cover to Ties',
      section: 'NSCP Table 420.6.1.3.1',
      status: covOk ? 'pass' : 'fail',
      actual: `${Math.round(input.coverMm)} mm`,
      limit: '≥ 40 mm',
      message: covOk
        ? 'OK — 40 mm minimum cover satisfied.'
        : 'Insufficient concrete cover — NSCP requires at least 40 mm cover for columns.',
      sourceItemId,
    });
  }

  // 4. Transverse Ties / Seismic Hoops (NSCP Sec. 418.7.5 & 425.7.2)
  const dTie = pos(input.tieBarMm);
  if (dTie > 0 && db > 0) {
    const minTie = db > 32 ? 12 : 10;
    checks.push({
      id: `${mark}_col_tie_dia`,
      category: 'column',
      mark,
      memberLabel: 'RC Column',
      title: 'Minimum Tie / Hoop Diameter',
      section: 'NSCP Sec. 425.7.2.2',
      status: dTie >= minTie ? 'pass' : 'fail',
      actual: `Ø${dTie} mm`,
      limit: `≥ Ø${minTie} mm`,
      message:
        dTie >= minTie
          ? `OK — Ø${dTie} mm ties meet NSCP minimum for Ø${db} mm longitudinal bars.`
          : `Upsize ties to at least Ø${minTie} mm.`,
      sourceItemId,
    });
  }

  if (input.firstOffsetMm != null && input.firstOffsetMm > 0) {
    const ok = input.firstOffsetMm <= 50;
    checks.push({
      id: `${mark}_col_first`,
      category: 'column',
      mark,
      memberLabel: 'RC Column',
      title: '1st Hoop Distance from Joint Face',
      section: 'NSCP Sec. 418.7.5.3',
      status: ok ? 'pass' : 'fail',
      actual: `${Math.round(input.firstOffsetMm)} mm`,
      limit: '≤ 50 mm',
      message: ok
        ? 'OK — First tie starts within 50 mm of joint face.'
        : 'Place first seismic hoop at ≤ 50 mm from the beam-column joint face.',
      sourceItemId,
    });
  }

  const endSpace = pos(input.endTieSpacingMm);
  const midSpace = pos(input.midTieSpacingMm);
  if (endSpace > 0 && minDim > 0 && db > 0) {
    const maxEndSmf = Math.max(50, Math.min(Math.floor(minDim / 4), 6 * db, 150));
    const maxEndOrd = Math.min(16 * db, 48 * (dTie || 10), minDim);
    const limitEnd = isSmf ? maxEndSmf : maxEndOrd;
    const endStatus: NscpStatus =
      endSpace <= limitEnd ? 'pass' : isSmf ? 'fail' : 'warn';
    checks.push({
      id: `${mark}_col_end_tie`,
      category: 'column',
      mark,
      memberLabel: 'RC Column',
      title: isSmf ? 'End Confinement Tie Spacing (so inside lo)' : 'End Tie Spacing',
      section: isSmf ? 'NSCP Sec. 418.7.5.3' : 'NSCP Sec. 425.7.2.1',
      status: endStatus,
      actual: `${Math.round(endSpace)} mm O.C.`,
      limit: isSmf
        ? `≤ ${limitEnd} mm [min(b/4, 6db, 150)]`
        : `≤ ${Math.round(limitEnd)} mm [min(16db, 48dtie, b)]`,
      message:
        endStatus === 'pass'
          ? 'OK — Confinement zone tie spacing complies with NSCP.'
          : `Tighten end-zone hoops to ≤ ${Math.round(limitEnd)} mm O.C.`,
      sourceItemId,
    });
  }

  if (input.confinementLengthMm != null && input.clearHeightM > 0 && maxDim > 0) {
    const reqLo = Math.round(Math.max(maxDim, (input.clearHeightM * 1000) / 6, 450));
    const okLo = input.confinementLengthMm >= reqLo;
    checks.push({
      id: `${mark}_col_lo`,
      category: 'column',
      mark,
      memberLabel: 'RC Column',
      title: 'End Confinement Zone Length (lo)',
      section: 'NSCP Sec. 418.7.5.1',
      status: okLo ? 'pass' : isSmf ? 'warn' : 'pass',
      actual: `${Math.round(input.confinementLengthMm)} mm`,
      limit: `≥ ${reqLo} mm [max(h, L/6, 450)]`,
      message: okLo
        ? `OK — Zoned confinement length covers required lo (${reqLo} mm).`
        : `Extend zoned confinement ties so end zone reaches at least ${reqLo} mm from joint face.`,
      sourceItemId,
    });
  }

  if (midSpace > 0 && minDim > 0 && db > 0) {
    const maxMidSmf = Math.min(6 * db, 150);
    const maxMidOrd = Math.min(16 * db, 48 * (dTie || 10), minDim);
    const midStatus: NscpStatus =
      midSpace > maxMidOrd
        ? 'fail'
        : isSmf && midSpace > maxMidSmf
          ? 'warn'
          : 'pass';
    checks.push({
      id: `${mark}_col_mid_tie`,
      category: 'column',
      mark,
      memberLabel: 'RC Column',
      title: 'Mid-Height Tie Spacing',
      section: isSmf ? 'NSCP Sec. 418.7.5.5' : 'NSCP Sec. 425.7.2.1',
      status: midStatus,
      actual: `${Math.round(midSpace)} mm O.C.`,
      limit: isSmf
        ? `≤ ${maxMidSmf} mm SMF (≤ ${Math.round(maxMidOrd)} mm Ord)`
        : `≤ ${Math.round(maxMidOrd)} mm`,
      message:
        midStatus === 'fail'
          ? `Exceeds ordinary column limit (${Math.round(maxMidOrd)} mm) — tighten mid-height ties.`
          : midStatus === 'warn'
            ? `Meets Ordinary column max (${Math.round(maxMidOrd)} mm), but Zone 4 SMF limits mid-height ties to ≤ ${maxMidSmf} mm.`
            : 'OK — Mid-height tie spacing complies with NSCP.',
      sourceItemId,
    });
  }

  return {
    key: `col_${mark}`,
    category: 'column',
    mark,
    memberLabel: 'RC Column',
    dimensionsText: `${Math.round(bMm)}×${Math.round(hMm)} mm · Ht ${r2(input.clearHeightM)}m`,
    rebarText:
      nBars > 0
        ? `${nBars}–Ø${db}mm · Ø${dTie}mm ties (${Math.round(endSpace)}/${Math.round(midSpace)}mm)`
        : undefined,
    overallStatus: worstStatus(checks.map((c) => c.status)),
    checks,
    sourceItemId,
  };
}

export interface QuickBeamCheckInput {
  mark?: string;
  widthMm: number;
  depthMm: number;
  clearSpanM: number;
  coverMm: number;
  totalMainBars: number;
  mainBarMm: number;
  stirrupBarMm: number;
  endStirrupSpacingMm: number;
  midStirrupSpacingMm: number;
  firstOffsetMm?: number;
  concreteMpa: ConcreteStrengthMpa;
  steelGrade: SteelGrade;
  seismicCategory: NscpSeismicCategory;
}

export function checkBeamNscp(
  input: QuickBeamCheckInput,
  sourceItemId?: string
): NscpMemberAuditGroup {
  const mark = input.mark?.trim() || 'B1';
  const bMm = pos(input.widthMm);
  const hMm = pos(input.depthMm);
  const isSmf = input.seismicCategory === 'smf';
  const effD = Math.max(120, hMm - (input.coverMm || 40) - (input.stirrupBarMm || 10) - (input.mainBarMm || 16) / 2);
  const checks: NscpCheckItem[] = [];

  // 1. Min Beam Width (NSCP Sec. 418.6.2.1)
  if (bMm > 0 && hMm > 0) {
    const minW = isSmf ? Math.max(250, Math.round(0.3 * hMm)) : 200;
    const widthStatus: NscpStatus =
      bMm < 150 ? 'fail' : bMm < minW ? (isSmf ? 'fail' : 'warn') : 'pass';
    checks.push({
      id: `${mark}_beam_width`,
      category: 'beam',
      mark,
      memberLabel: 'RC Beam / Girder',
      title: 'Minimum Beam Width (bw)',
      section: 'NSCP Sec. 418.6.2.1(b)',
      status: widthStatus,
      actual: `${Math.round(bMm)} mm (section ${Math.round(bMm)}×${Math.round(hMm)} mm)`,
      limit: isSmf ? `≥ ${minW} mm [max(0.3h, 250mm) SMF]` : '≥ 200 mm (OMF)',
      message:
        widthStatus === 'fail'
          ? `Beam width (${Math.round(bMm)} mm) is below NSCP Zone 4 SMF minimum (${minW} mm).`
          : widthStatus === 'warn'
            ? `Narrow beam width (${Math.round(bMm)} mm); OK only for light OMF framing.`
            : 'OK — Beam width meets NSCP dimensional requirement.',
      sourceItemId,
    });
  }

  // 2. Deflection Depth Check (NSCP Table 409.3.1.1 — one-end continuous L/18.5)
  if (input.clearSpanM > 0 && hMm > 0) {
    const minHDefl = Math.ceil(((input.clearSpanM * 1000) / 18.5) / 10) * 10;
    const hOk = hMm >= minHDefl;
    checks.push({
      id: `${mark}_beam_depth`,
      category: 'beam',
      mark,
      memberLabel: 'RC Beam / Girder',
      title: 'Minimum Beam Depth (Deflection Guide)',
      section: 'NSCP Table 409.3.1.1',
      status: hOk ? 'pass' : 'warn',
      actual: `${Math.round(hMm)} mm (clear span ${r2(input.clearSpanM)}m)`,
      limit: `≥ ${minHDefl} mm (L/18.5 typical continuous)`,
      message: hOk
        ? `OK — Depth meets typical L/18.5 deflection control without extra deflection check.`
        : `Depth (${Math.round(hMm)} mm) < L/18.5 (${minHDefl} mm) — verify beam deflection & camber.`,
      sourceItemId,
    });
  }

  // 3. Longitudinal Bars & Approx Tension Steel Ratio (NSCP 409.6.1.2 & 418.6.3.1)
  const nTotal = Math.round(pos(input.totalMainBars));
  const db = pos(input.mainBarMm);
  if (nTotal > 0 && db > 0 && bMm > 0 && hMm > 0) {
    const nTension = Math.max(2, Math.floor(nTotal / 2));
    const asTens = nTension * barAreaMm2(db);
    const rhoEst = asTens / (bMm * effD);
    const fy = input.steelGrade === 'grade60' ? 415 : 275;
    const rhoMin = Math.max((0.25 * Math.sqrt(input.concreteMpa)) / fy, 1.4 / fy);
    const rhoMax = 0.025; // NSCP Sec. 418.6.3.1 SMF max 2.5%

    const barCountOk = nTotal >= 4;
    checks.push({
      id: `${mark}_beam_bars`,
      category: 'beam',
      mark,
      memberLabel: 'RC Beam / Girder',
      title: 'Minimum Continuous Top & Bottom Bars',
      section: 'NSCP Sec. 418.6.3.1',
      status: barCountOk ? 'pass' : 'fail',
      actual: `${nTotal} total main bars (Ø${db}mm)`,
      limit: '≥ 4 total (min 2 top + 2 bottom continuous)',
      message: barCountOk
        ? 'OK — Provides at least 2 continuous top and 2 continuous bottom bars.'
        : 'SMF beams require at least 2 continuous top + 2 continuous bottom bars (4 total).',
      sourceItemId,
    });

    const rhoStatus: NscpStatus =
      rhoEst < rhoMin || (isSmf && rhoEst > rhoMax) ? 'fail' : 'pass';
    checks.push({
      id: `${mark}_beam_rho`,
      category: 'beam',
      mark,
      memberLabel: 'RC Beam / Girder',
      title: 'Estimated Tension Steel Ratio (As_tens / b·d)',
      section: 'NSCP Sec. 409.6.1.2 / 418.6.3.1',
      status: rhoStatus,
      actual: `≈ ${(rhoEst * 100).toFixed(2)}% (est. ${nTension}–Ø${db}mm tension face)`,
      limit: `${(rhoMin * 100).toFixed(2)}% – ${(rhoMax * 100).toFixed(2)}%`,
      message:
        rhoEst < rhoMin
          ? `Below NSCP minimum flexural steel (${(rhoMin * 100).toFixed(2)}%) — increase bar size or count.`
          : isSmf && rhoEst > rhoMax
            ? `Exceeds NSCP Zone 4 SMF max ρ = 2.50% — enlarge beam section.`
            : 'OK — Estimated tension reinforcement ratio is within NSCP bounds.',
      sourceItemId,
    });
  }

  // 4. Stirrup Detailing (NSCP Sec. 418.6.4)
  if (input.firstOffsetMm != null && input.firstOffsetMm > 0) {
    const ok = input.firstOffsetMm <= 50;
    checks.push({
      id: `${mark}_beam_first`,
      category: 'beam',
      mark,
      memberLabel: 'RC Beam / Girder',
      title: '1st Stirrup Distance from Column Face',
      section: 'NSCP Sec. 418.6.4.4',
      status: ok ? 'pass' : 'fail',
      actual: `${Math.round(input.firstOffsetMm)} mm`,
      limit: '≤ 50 mm',
      message: ok
        ? 'OK — First stirrup sits within 50 mm of support face.'
        : 'Start first beam hoop at ≤ 50 mm from the column face.',
      sourceItemId,
    });
  }

  const endS = pos(input.endStirrupSpacingMm);
  const midS = pos(input.midStirrupSpacingMm);
  if (endS > 0 && db > 0) {
    const maxEnd = Math.max(50, Math.min(Math.floor(effD / 4), 6 * db, 150));
    const endStatus: NscpStatus = endS <= maxEnd ? 'pass' : isSmf ? 'fail' : 'warn';
    checks.push({
      id: `${mark}_beam_end_s`,
      category: 'beam',
      mark,
      memberLabel: 'RC Beam / Girder',
      title: 'End-Zone Hoop Spacing (within 2h)',
      section: 'NSCP Sec. 418.6.4.4',
      status: endStatus,
      actual: `${Math.round(endS)} mm O.C.`,
      limit: `≤ ${maxEnd} mm [min(d/4, 6db, 150)]`,
      message:
        endStatus === 'pass'
          ? 'OK — End-zone shear/confinement hoop spacing complies with NSCP.'
          : `Tighten end-zone stirrups within 2h to ≤ ${maxEnd} mm O.C.`,
      sourceItemId,
    });
  }

  if (midS > 0) {
    const maxMid = Math.floor(effD / 2);
    const midOk = midS <= maxMid;
    checks.push({
      id: `${mark}_beam_mid_s`,
      category: 'beam',
      mark,
      memberLabel: 'RC Beam / Girder',
      title: 'Mid-Span Stirrup Spacing',
      section: 'NSCP Sec. 418.6.4.6',
      status: midOk ? 'pass' : 'fail',
      actual: `${Math.round(midS)} mm O.C.`,
      limit: `≤ ${maxMid} mm (d/2)`,
      message: midOk
        ? 'OK — Mid-span stirrup spacing is within d/2.'
        : `Mid-span stirrups (${Math.round(midS)} mm) exceed d/2 (${maxMid} mm) — tighten rest spacing.`,
      sourceItemId,
    });
  }

  return {
    key: `beam_${mark}`,
    category: 'beam',
    mark,
    memberLabel: 'RC Beam / Girder',
    dimensionsText: `${Math.round(bMm)}×${Math.round(hMm)} mm · Span ${r2(input.clearSpanM)}m`,
    rebarText:
      nTotal > 0
        ? `${nTotal}–Ø${db}mm · Ø${input.stirrupBarMm || 10}mm ties (${Math.round(endS)}/${Math.round(midS)}mm)`
        : undefined,
    overallStatus: worstStatus(checks.map((c) => c.status)),
    checks,
    sourceItemId,
  };
}

export interface QuickFootingCheckInput {
  mark?: string;
  lengthM: number;
  widthM: number;
  thicknessMm: number;
  barMm: number;
  spacingXMm: number;
  spacingYMm: number;
  steelGrade: SteelGrade;
}

export function checkFootingNscp(
  input: QuickFootingCheckInput,
  sourceItemId?: string
): NscpMemberAuditGroup {
  const mark = input.mark?.trim() || 'F1';
  const L = pos(input.lengthM);
  const W = pos(input.widthM);
  const tMm = pos(input.thicknessMm);
  const db = pos(input.barMm);
  const sX = pos(input.spacingXMm);
  const sY = pos(input.spacingYMm);
  const rhoMin = minShrinkageRatio(input.steelGrade);
  const checks: NscpCheckItem[] = [];

  // 1. Minimum Footing Thickness (NSCP Sec. 413.3.1.2 + 75mm earth cover Table 420.6.1.3.1)
  if (tMm > 0) {
    const effDepthAboveSteel = tMm - 75 - db;
    const status: NscpStatus =
      effDepthAboveSteel < 150 || tMm < 250 ? 'fail' : tMm < 300 ? 'warn' : 'pass';
    checks.push({
      id: `${mark}_ftg_thick`,
      category: 'footing',
      mark,
      memberLabel: 'Isolated Footing',
      title: 'Minimum Footing Thickness (w/ 75mm Earth Cover)',
      section: 'NSCP Sec. 413.3.1.2 & Table 420.6.1.3.1',
      status,
      actual: `${Math.round(tMm)} mm (eff. depth above steel ≈ ${Math.round(effDepthAboveSteel)} mm)`,
      limit: '≥ 250 mm total (≥ 150 mm above steel + 75 mm cover; 300 mm typical)',
      message:
        status === 'fail'
          ? 'Footing is too thin — NSCP requires ≥ 150 mm above bottom bars plus 75 mm concrete cover against earth.'
          : status === 'warn'
            ? 'Meets code absolute minimum, but ≥ 300 mm thickness is recommended for punching shear safety.'
            : 'OK — Footing thickness satisfies NSCP cover + minimum depth above steel.',
      sourceItemId,
    });
  }

  // 2. Minimum Shrinkage / Flexural Steel Ratio & Spacing
  if (db > 0 && tMm > 0 && (sX > 0 || sY > 0)) {
    const maxS = Math.max(sX, sY);
    const asPerM = (barAreaMm2(db) * 1000) / maxS;
    const rho = asPerM / (1000 * tMm);
    const rhoOk = rho >= rhoMin;
    checks.push({
      id: `${mark}_ftg_rho`,
      category: 'footing',
      mark,
      memberLabel: 'Isolated Footing',
      title: 'Minimum Footing Reinforcement Ratio',
      section: 'NSCP Sec. 407.6.1.1 / Table 424.4.3.2',
      status: rhoOk ? 'pass' : 'fail',
      actual: `ρ = ${(rho * 100).toFixed(3)}% (Ø${db} @ ${Math.round(maxS)}mm)`,
      limit: `≥ ${(rhoMin * 100).toFixed(2)}%`,
      message: rhoOk
        ? 'OK — Bottom footing mat exceeds NSCP minimum steel ratio.'
        : 'Insufficient steel — tighten spacing or upsize footing bars (e.g. Ø16mm @ 150mm).',
      sourceItemId,
    });

    const sLimit = Math.min(3 * tMm, 450);
    const sOk = maxS <= sLimit;
    checks.push({
      id: `${mark}_ftg_smax`,
      category: 'footing',
      mark,
      memberLabel: 'Isolated Footing',
      title: 'Maximum Footing Bar Spacing',
      section: 'NSCP Sec. 407.7.2.3',
      status: sOk ? 'pass' : 'fail',
      actual: `${Math.round(sX)}×${Math.round(sY)} mm O.C.`,
      limit: `≤ ${Math.round(sLimit)} mm [min(3h, 450)]`,
      message: sOk
        ? 'OK — Footing bar spacing complies with NSCP limit.'
        : `Tighten footing bar spacing to ≤ ${Math.round(sLimit)} mm O.C.`,
      sourceItemId,
    });

    if (db < 12) {
      checks.push({
        id: `${mark}_ftg_dia`,
        category: 'footing',
        mark,
        memberLabel: 'Isolated Footing',
        title: 'Footing Main Bar Diameter',
        section: 'PH Structural Practice',
        status: 'warn',
        actual: `Ø${db} mm`,
        limit: '≥ Ø12 mm (Ø16 mm typical PH)',
        message: '10mm bars are rarely used for column footings; consider Ø12mm–Ø16mm.',
        sourceItemId,
      });
    }
  }

  return {
    key: `ftg_${mark}`,
    category: 'footing',
    mark,
    memberLabel: 'Isolated Footing',
    dimensionsText: `${L}m × ${W}m${tMm > 0 ? ` × ${Math.round(tMm)}mm thick` : ''}`,
    rebarText: db > 0 ? `Ø${db}mm @ ${Math.round(sX)}×${Math.round(sY)}mm` : undefined,
    overallStatus: worstStatus(checks.map((c) => c.status)),
    checks,
    sourceItemId,
  };
}

export interface QuickWallFootingCheckInput {
  mark?: string;
  continuousLengthM: number;
  widthMm: number;
  thicknessMm: number;
  coverMm?: number;
  longBarCount: number;
  longBarMm: number;
  transBarMm: number;
  transSpacingMm: number;
  layers?: 1 | 2;
  steelGrade: SteelGrade;
}

export function checkWallFootingNscp(
  input: QuickWallFootingCheckInput,
  sourceItemId?: string
): NscpMemberAuditGroup {
  const mark = input.mark?.trim() || 'WF1';
  const L = pos(input.continuousLengthM);
  const wMm = pos(input.widthMm);
  const tMm = pos(input.thicknessMm);
  const covMm = pos(input.coverMm) || 75;
  const nLong = Math.round(pos(input.longBarCount));
  const dbLong = pos(input.longBarMm);
  const dbTrans = pos(input.transBarMm);
  const sTrans = pos(input.transSpacingMm);
  const layers: 1 | 2 = input.layers === 2 ? 2 : 1;
  const rhoMin = minShrinkageRatio(input.steelGrade);
  const checks: NscpCheckItem[] = [];

  // 1. Minimum Continuous Wall Footing Width
  if (wMm > 0) {
    const wStatus: NscpStatus = wMm < 300 ? 'fail' : wMm < 400 ? 'warn' : 'pass';
    checks.push({
      id: `${mark}_wf_width`,
      category: 'footing',
      mark,
      memberLabel: 'Continuous Wall Footing',
      title: 'Minimum Wall Footing Width',
      section: 'PH Structural / NSCP Practice',
      status: wStatus,
      actual: `${Math.round(wMm)} mm wide`,
      limit: '≥ 300 mm min (400–600 mm typical for 6" CHB)',
      message:
        wStatus === 'fail'
          ? 'Strip footing is narrower than 300 mm — widen footing to distribute wall load and maintain 75 mm side earth cover.'
          : wStatus === 'warn'
            ? 'Acceptable for light 4" interior partition walls; 400–500 mm is typical for 6" exterior CHB walls.'
            : 'OK — Continuous wall footing width provides adequate bearing and side cover.',
      sourceItemId,
    });
  }

  // 2. Minimum Thickness & 75 mm Earth Cover (NSCP Sec. 413.3.1.2 & Table 420.6.1.3.1)
  if (tMm > 0) {
    const effAbove = tMm - covMm - (dbTrans || dbLong || 12);
    const tStatus: NscpStatus =
      tMm < 150 ? 'fail' : effAbove < 150 || tMm < 235 ? 'warn' : 'pass';
    checks.push({
      id: `${mark}_wf_thick`,
      category: 'footing',
      mark,
      memberLabel: 'Continuous Wall Footing',
      title: 'Wall Footing Thickness & 75mm Earth Cover',
      section: 'NSCP Sec. 413.3.1.2 & Table 420.6.1.3.1',
      status: tStatus,
      actual: `${Math.round(tMm)} mm (≈ ${Math.round(effAbove)} mm above bottom steel)`,
      limit: '≥ 250 mm structural bearing (≥ 150 mm above steel + 75 mm cover); 200 mm non-bearing CHB',
      message:
        tStatus === 'fail'
          ? 'Wall footing thickness (< 150 mm) is too thin to maintain 75 mm concrete cover against earth.'
          : tStatus === 'warn'
            ? 'Common for non-load-bearing CHB partition/fence footings (200 mm), but NSCP Sec. 413.3.1.2 requires ≥ 150 mm above bottom bars + 75 mm cover (≥ 250 mm) for load-bearing wall footings.'
            : 'OK — Thickness satisfies NSCP 75 mm earth cover plus ≥ 150 mm depth above bottom reinforcement.',
      sourceItemId,
    });
  }

  // 3. Continuous Longitudinal Shrinkage / Flexural Steel (NSCP Table 424.4.3.2)
  if (nLong > 0 && dbLong > 0 && wMm > 0 && tMm > 0) {
    const asLong = nLong * layers * barAreaMm2(dbLong);
    const rhoLong = asLong / (wMm * tMm);
    const countOk = nLong >= 2;
    const rhoOk = rhoLong >= rhoMin;
    checks.push({
      id: `${mark}_wf_long`,
      category: 'footing',
      mark,
      memberLabel: 'Continuous Wall Footing',
      title: 'Continuous Longitudinal Reinforcement',
      section: 'NSCP Table 424.4.3.2',
      status: !countOk || !rhoOk ? 'fail' : nLong < 3 && wMm >= 400 ? 'warn' : 'pass',
      actual: `${nLong}–Ø${dbLong}mm${layers === 2 ? ' × 2 layers' : ''} (ρ = ${(rhoLong * 100).toFixed(3)}%)`,
      limit: `≥ 2 bars (3 typical for ≥ 400mm) · ρ ≥ ${(rhoMin * 100).toFixed(2)}%`,
      message:
        !countOk
          ? 'Provide at least 2 continuous longitudinal bars along the strip footing.'
          : !rhoOk
            ? `Insufficient longitudinal steel (ρ < ${(rhoMin * 100).toFixed(2)}%) — add a continuous bar or upsize to Ø12mm.`
            : nLong < 3 && wMm >= 400
              ? 'Meets minimum ρ, though 3 continuous longitudinal bars is standard PH practice for ≥ 400 mm wide wall footings.'
              : 'OK — Continuous longitudinal reinforcement satisfies NSCP minimum temperature & shrinkage ratio.',
      sourceItemId,
    });
  }

  // 4. Transverse (Cross) Bar Spacing & Steel Ratio
  if (dbTrans > 0 && sTrans > 0 && tMm > 0) {
    const asTransPerM = (barAreaMm2(dbTrans) * 1000 * layers) / sTrans;
    const rhoTrans = asTransPerM / (1000 * tMm);
    const rhoTransOk = rhoTrans >= rhoMin;
    checks.push({
      id: `${mark}_wf_trans_rho`,
      category: 'footing',
      mark,
      memberLabel: 'Continuous Wall Footing',
      title: 'Transverse Bar Steel Ratio',
      section: 'NSCP Sec. 407.6.1.1 / Table 424.4.3.2',
      status: rhoTransOk ? 'pass' : 'fail',
      actual: `ρ = ${(rhoTrans * 100).toFixed(3)}% (Ø${dbTrans} @ ${Math.round(sTrans)}mm${layers === 2 ? ' × 2' : ''})`,
      limit: `≥ ${(rhoMin * 100).toFixed(2)}%`,
      message: rhoTransOk
        ? 'OK — Transverse strip footing steel meets NSCP minimum ratio.'
        : 'Insufficient transverse steel — tighten transverse spacing or upsize cross bars (e.g. Ø10mm/Ø12mm @ 200mm O.C.).',
      sourceItemId,
    });

    const sLimit = Math.min(3 * tMm, 450);
    const sOk = sTrans <= sLimit;
    checks.push({
      id: `${mark}_wf_trans_smax`,
      category: 'footing',
      mark,
      memberLabel: 'Continuous Wall Footing',
      title: 'Maximum Transverse Bar Spacing',
      section: 'NSCP Sec. 407.7.2.3',
      status: sOk ? 'pass' : 'fail',
      actual: `${Math.round(sTrans)} mm O.C.`,
      limit: `≤ ${Math.round(sLimit)} mm [min(3h, 450)]`,
      message: sOk
        ? 'OK — Transverse bar spacing complies with NSCP maximum spacing.'
        : `Tighten transverse bar spacing to ≤ ${Math.round(sLimit)} mm O.C.`,
      sourceItemId,
    });
  }

  return {
    key: `wf_${mark}`,
    category: 'footing',
    mark,
    memberLabel: 'Continuous Wall Footing',
    dimensionsText: `Cont. ${L}m × ${Math.round(wMm)}mm${tMm > 0 ? ` × ${Math.round(tMm)}mm thick` : ''}`,
    rebarText:
      dbLong > 0
        ? `${nLong}–Ø${dbLong}mm cont. + Ø${dbTrans || dbLong}mm @ ${Math.round(sTrans)}mm trans.`
        : undefined,
    overallStatus: worstStatus(checks.map((c) => c.status)),
    checks,
    sourceItemId,
  };
}

// ============================================================
// FULL PROJECT AUDIT (Matches Concrete + Rebar by Mark + Masonry + Materials)
// ============================================================

export function auditProjectNscp(
  project: ProjectEstimate,
  seismicCategory: NscpSeismicCategory = 'smf'
): NscpProjectAudit {
  const cuttingSettings = resolveCuttingSettings(project);
  const concreteMpa = cuttingSettings.concreteMpa;
  const steelGrade = cuttingSettings.steelGrade;
  const isSmf = seismicCategory === 'smf';

  const groups: NscpMemberAuditGroup[] = [];

  // 1. Project Materials & Seismic Basis Group
  const matChecks: NscpCheckItem[] = [];
  const fcStatus: NscpStatus =
    concreteMpa < 17 ? 'fail' : isSmf && concreteMpa < 21 ? 'fail' : 'pass';
  matChecks.push({
    id: 'proj_fc',
    category: 'materials',
    mark: 'DESIGN',
    memberLabel: 'Material Basis',
    title: "Specified Concrete Strength (f'c)",
    section: isSmf ? 'NSCP Sec. 418.2.5.1' : 'NSCP Table 419.2.1.1',
    status: fcStatus,
    actual: `${concreteMpa} MPa`,
    limit: isSmf ? '≥ 21 MPa (3,000 psi for Zone 4 SMF)' : '≥ 17 MPa (2,500 psi OMF)',
    message:
      fcStatus === 'fail'
        ? `f'c = ${concreteMpa} MPa is below NSCP Zone 4 SMF minimum of 21 MPa — raise Cutting List f'c to ≥ 21 MPa.`
        : `OK — f'c = ${concreteMpa} MPa satisfies NSCP structural concrete strength.`,
  });

  matChecks.push({
    id: 'proj_fy',
    category: 'materials',
    mark: 'DESIGN',
    memberLabel: 'Material Basis',
    title: 'Reinforcing Steel Grade (fy)',
    section: 'NSCP Sec. 418.2.6 / PNS 49',
    status: 'pass',
    actual: steelGrade === 'grade60' ? 'Grade 60 (415 MPa)' : 'Grade 40 (275 MPa)',
    limit: 'Grade 40 (275 MPa) or Grade 60 (415 MPa) PNS 49',
    message:
      steelGrade === 'grade60'
        ? 'OK — Verify Grade 60 bars conform to weldable/ductile PNS 49 (ASTM A706) for Zone 4 SMF.'
        : 'OK — Grade 40 (275 MPa) complies with PNS 49 for residential & low-rise frames.',
  });

  // Collect Concrete & Rebar entries across all BOQ items
  const concByMark = new Map<
    string,
    { entry: ConcreteEntry; mixClass: ConcreteInputs['mixClass']; itemId: string }
  >();
  const rebarList: { entry: RebarEntry; itemId: string }[] = [];
  const masonryItems: { inputs: MasonryInputs; itemId: string; title: string }[] = [];
  const mixClassesUsed = new Set<ConcreteInputs['mixClass']>();

  for (const item of project.items) {
    if (item.tradeId === 'concrete') {
      const ci = item.inputs as ConcreteInputs;
      mixClassesUsed.add(ci.mixClass);
      for (const e of getConcreteEntries(ci)) {
        const key = `${e.elementType}:${normalizeMark(e.mark)}`;
        if (!concByMark.has(key)) {
          concByMark.set(key, { entry: e, mixClass: ci.mixClass, itemId: item.id });
        }
      }
    } else if (item.tradeId === 'rebar') {
      const ri = item.inputs as RebarInputs;
      for (const e of getRebarEntries(ri)) {
        rebarList.push({ entry: e, itemId: item.id });
      }
    } else if (item.tradeId === 'masonry') {
      masonryItems.push({
        inputs: item.inputs as MasonryInputs,
        itemId: item.id,
        title: item.title,
      });
    }
  }

  // Check Concrete Mix Classes used in structural BOQ items
  for (const mc of mixClassesUsed) {
    const info = concreteMixMpa(mc);
    const status: NscpStatus =
      info.mpa < 17 ? 'fail' : isSmf && info.mpa < 21 ? 'warn' : 'pass';
    matChecks.push({
      id: `proj_mix_${mc}`,
      category: 'materials',
      mark: `MIX ${mc}`,
      memberLabel: 'Concrete Mix',
      title: `BOQ Concrete Mix — ${info.label}`,
      section: isSmf ? 'NSCP Sec. 418.2.5.1' : 'NSCP Table 419.2.1.1',
      status,
      actual: info.label,
      limit: isSmf ? 'Class A (21 MPa) or Class AA (28 MPa)' : 'Class B (17 MPa) or higher',
      message:
        status === 'fail'
          ? 'Class C (2,000 psi) is non-structural lean concrete — do not use for columns, beams, footings, or suspended slabs.'
          : status === 'warn'
            ? 'Class B (2,500 psi) is below the 3,000 psi (21 MPa) Zone 4 SMF structural frame minimum.'
            : 'OK — Mix class meets NSCP structural concrete requirements.',
    });
  }

  groups.push({
    key: 'proj_materials',
    category: 'materials',
    mark: 'DESIGN BASIS',
    memberLabel: 'Project Materials & Seismic Code',
    dimensionsText: `f'c = ${concreteMpa} MPa · ${steelGrade === 'grade60' ? 'Grade 60' : 'Grade 40'} · ${isSmf ? 'Zone 4 SMF' : 'OMF'}`,
    overallStatus: worstStatus(matChecks.map((c) => c.status)),
    checks: matChecks,
  });

  // Track which concrete entries got paired with a Rebar entry
  const matchedConcreteKeys = new Set<string>();

  // 2. Audit every Rebar entry (paired with matching Concrete entry by mark & type when available)
  for (const { entry: rb, itemId } of rebarList) {
    const normM = normalizeMark(rb.mark || 'M1');
    const concMatch =
      concByMark.get(`${rb.elementType}:${normM}`) ??
      (rb.elementType === 'column' ? concByMark.get(`circular_column:${normM}`) : undefined);
    if (concMatch) {
      matchedConcreteKeys.add(`${concMatch.entry.elementType}:${normM}`);
    }

    const effectiveMode = resolveRebarModeForElement(rb.elementType);

    if (effectiveMode === 'column_beam' && rb.elementType === 'column') {
      const coverMm = rb.clearCoverMm ?? 40;
      const widthMm = concMatch
        ? Math.round(
            (concMatch.entry.elementType === 'circular_column'
              ? concMatch.entry.diameter
              : concMatch.entry.width) * 1000
          )
        : Math.round((rb.grossWidth ?? rb.coreWidth + (2 * coverMm) / 1000) * 1000);
      const depthMm = concMatch
        ? Math.round(
            (concMatch.entry.elementType === 'circular_column'
              ? concMatch.entry.diameter
              : concMatch.entry.thickness) * 1000
          )
        : Math.round((rb.grossDepth ?? rb.coreDepth + (2 * coverMm) / 1000) * 1000);

      const isZoned = rb.stirrupPattern === 'zoned';
      const zones = isZoned ? getResolvedStirrupZones(rb) : [];
      const firstOffset = isZoned && zones.length > 0 ? zones[0].spacingMm : undefined;
      const primaryZone = zones.length >= 2 && zones[0].count === 1 ? zones[1] : zones[0];
      const endS = isZoned
        ? primaryZone?.spacingMm ?? (rb.stirrupRestSpacingMm ?? 200)
        : Math.round(pos(rb.stirrupSpacing) * 1000);
      const midS = isZoned
        ? pos(rb.stirrupRestSpacingMm ?? 200)
        : Math.round(pos(rb.stirrupSpacing) * 1000);
      const confLen = isZoned
        ? zones.reduce((s, z) => s + z.count * z.spacingMm, 0)
        : undefined;
      const spans = Math.max(1, Math.round(rb.clearSpansPerMember ?? 1));
      const clearHt = pos(rb.memberLength) / spans;

      groups.push(
        checkColumnNscp(
          {
            mark: rb.mark,
            widthMm,
            depthMm,
            clearHeightM: clearHt,
            coverMm,
            mainBarCount: rb.mainBarCount,
            mainBarMm: rb.barSizeMm,
            tieBarMm: rb.stirrupSizeMm,
            endTieSpacingMm: endS,
            midTieSpacingMm: midS,
            firstOffsetMm: firstOffset,
            confinementLengthMm: confLen,
            seismicCategory,
          },
          itemId
        )
      );
    } else if (effectiveMode === 'column_beam' && rb.elementType === 'beam') {
      const coverMm = rb.clearCoverMm ?? 40;
      const widthMm = concMatch
        ? Math.round(concMatch.entry.width * 1000)
        : Math.round((rb.grossWidth ?? rb.coreWidth + (2 * coverMm) / 1000) * 1000);
      const depthMm = concMatch
        ? Math.round(concMatch.entry.thickness * 1000)
        : Math.round((rb.grossDepth ?? rb.coreDepth + (2 * coverMm) / 1000) * 1000);

      const isZoned = rb.stirrupPattern === 'zoned';
      const zones = isZoned ? getResolvedStirrupZones(rb) : [];
      const firstOffset = isZoned && zones.length > 0 ? zones[0].spacingMm : undefined;
      const primaryZone = zones.length >= 2 && zones[0].count === 1 ? zones[1] : zones[0];
      const endS = isZoned
        ? primaryZone?.spacingMm ?? (rb.stirrupRestSpacingMm ?? 200)
        : Math.round(pos(rb.stirrupSpacing) * 1000);
      const midS = isZoned
        ? pos(rb.stirrupRestSpacingMm ?? 200)
        : Math.round(pos(rb.stirrupSpacing) * 1000);
      const spans = Math.max(1, Math.round(rb.clearSpansPerMember ?? 1));
      const clearSpanM = pos(rb.memberLength) / spans;

      // Touch calcStirrupsPerMember to ensure consistency with detailing engine
      void calcStirrupsPerMember(rb);

      groups.push(
        checkBeamNscp(
          {
            mark: rb.mark,
            widthMm,
            depthMm,
            clearSpanM,
            coverMm,
            totalMainBars: rb.mainBarCount,
            mainBarMm: rb.barSizeMm,
            stirrupBarMm: rb.stirrupSizeMm,
            endStirrupSpacingMm: endS,
            midStirrupSpacingMm: midS,
            firstOffsetMm: firstOffset,
            concreteMpa,
            steelGrade,
            seismicCategory,
          },
          itemId
        )
      );
    } else if (effectiveMode === 'slab_mesh' && rb.elementType === 'slab') {
      const det = calcSlabRebarDetailing(rb);
      const tMm = concMatch ? Math.round(concMatch.entry.thickness * 1000) : 120;
      groups.push(
        checkSlabNscp(
          {
            mark: rb.mark,
            lengthM: rb.length,
            widthM: rb.width,
            thicknessMm: tMm,
            mainBarMm: det.mainBarSizeMm,
            mainSpacingMm: Math.round(det.shortSpacingM * 1000),
            tempBarMm: det.secondaryBarSizeMm,
            tempSpacingMm: Math.round(det.longSpacingM * 1000),
            steelGrade,
            slabTypeMode: rb.slabTypeMode ?? 'auto',
          },
          itemId
        )
      );
    } else if (effectiveMode === 'slab_mesh' && rb.elementType === 'footing') {
      const tMm = concMatch ? Math.round(concMatch.entry.thickness * 1000) : 350;
      groups.push(
        checkFootingNscp(
          {
            mark: rb.mark,
            lengthM: concMatch ? concMatch.entry.length : rb.length,
            widthM: concMatch ? concMatch.entry.width : rb.width,
            thicknessMm: tMm,
            barMm: rb.barSizeMm,
            spacingXMm: Math.round(pos(rb.spacingX) * 1000),
            spacingYMm: Math.round(pos(rb.spacingY) * 1000),
            steelGrade,
          },
          itemId
        )
      );
    } else if (effectiveMode === 'wall_footing' && rb.elementType === 'wall_footing') {
      const wfDet = calcWallFootingRebarDetailing(rb);
      const tMm = concMatch ? Math.round(concMatch.entry.thickness * 1000) : 200;
      const wMm = Math.round((concMatch ? concMatch.entry.width : wfDet.footingWidthM) * 1000);
      groups.push(
        checkWallFootingNscp(
          {
            mark: rb.mark,
            continuousLengthM: concMatch ? concMatch.entry.length : wfDet.continuousLengthM,
            widthMm: wMm,
            thicknessMm: tMm,
            coverMm: wfDet.clearCoverMm,
            longBarCount: wfDet.longBarsPerLayer,
            longBarMm: wfDet.longBarSizeMm,
            transBarMm: wfDet.transBarSizeMm,
            transSpacingMm: Math.round(wfDet.transSpacingM * 1000),
            layers: wfDet.layers,
            steelGrade,
          },
          itemId
        )
      );
    }
  }

  // 3. Audit remaining Concrete-only slabs/columns/beams/footings that didn't have a matching Rebar mark
  for (const [key, { entry: ce, itemId }] of concByMark.entries()) {
    if (matchedConcreteKeys.has(key)) continue;
    if (ce.elementType === 'slab' && ce.length > 0 && ce.width > 0) {
      groups.push(
        checkSlabNscp(
          {
            mark: ce.mark,
            lengthM: ce.length,
            widthM: ce.width,
            thicknessMm: Math.round(ce.thickness * 1000),
            mainBarMm: 0,
            mainSpacingMm: 0,
            tempBarMm: 0,
            tempSpacingMm: 0,
            steelGrade,
          },
          itemId
        )
      );
    } else if (ce.elementType === 'footing' && ce.thickness > 0) {
      groups.push(
        checkFootingNscp(
          {
            mark: ce.mark,
            lengthM: ce.length,
            widthM: ce.width,
            thicknessMm: Math.round(ce.thickness * 1000),
            barMm: 16,
            spacingXMm: 0,
            spacingYMm: 0,
            steelGrade,
          },
          itemId
        )
      );
    } else if (ce.elementType === 'wall_footing' && ce.thickness > 0) {
      groups.push(
        checkWallFootingNscp(
          {
            mark: ce.mark,
            continuousLengthM: ce.length,
            widthMm: Math.round(ce.width * 1000),
            thicknessMm: Math.round(ce.thickness * 1000),
            longBarCount: 0,
            longBarMm: 0,
            transBarMm: 0,
            transSpacingMm: 0,
            steelGrade,
          },
          itemId
        )
      );
    } else if (ce.elementType === 'column' && ce.width > 0 && ce.thickness > 0) {
      groups.push(
        checkColumnNscp(
          {
            mark: ce.mark,
            widthMm: Math.round(ce.width * 1000),
            depthMm: Math.round(ce.thickness * 1000),
            clearHeightM: ce.length,
            coverMm: 40,
            mainBarCount: 0,
            mainBarMm: 0,
            tieBarMm: 0,
            endTieSpacingMm: 0,
            midTieSpacingMm: 0,
            seismicCategory,
          },
          itemId
        )
      );
    } else if (ce.elementType === 'beam' && ce.width > 0 && ce.thickness > 0) {
      groups.push(
        checkBeamNscp(
          {
            mark: ce.mark,
            widthMm: Math.round(ce.width * 1000),
            depthMm: Math.round(ce.thickness * 1000),
            clearSpanM: ce.length > 7 ? ce.length / Math.round(ce.length / 5) : ce.length,
            coverMm: 40,
            totalMainBars: 0,
            mainBarMm: 0,
            stirrupBarMm: 0,
            endStirrupSpacingMm: 0,
            midStirrupSpacingMm: 0,
            concreteMpa,
            steelGrade,
            seismicCategory,
          },
          itemId
        )
      );
    }
  }

  // 4. Audit CHB Masonry Walls (NSCP Sec. 706 / DPWH Item 1046)
  for (const m of masonryItems) {
    const entries = getMasonryEntries(m.inputs);
    const marksLabel = entries.map((e) => e.mark).filter(Boolean).join(', ') || 'CHB';
    const hasExterior = entries.some(
      (e) => e.wallType === 'exterior_wall' || e.wallType === 'firewall' || e.wallType === 'fence'
    );
    const checks: NscpCheckItem[] = [];

    if (!m.inputs.includeRebar) {
      checks.push({
        id: `chb_${m.itemId}_rebar`,
        category: 'masonry',
        mark: marksLabel,
        memberLabel: `${m.inputs.chbSize}" CHB Masonry`,
        title: 'CHB Wall Vertical & Horizontal Reinforcement',
        section: 'NSCP Sec. 706 / DPWH Item 1046',
        status: hasExterior ? 'fail' : 'warn',
        actual: 'No CHB reinforcement enabled',
        limit: 'Ø10mm vertical @ 0.60–0.80m + horiz. every 3 layers',
        message: hasExterior
          ? 'Exterior/firewall/fence CHB walls in PH Seismic Zone 4 must be reinforced with vertical & horizontal bars.'
          : 'Unreinforced interior CHB partition — consider Ø10mm vertical/horizontal bars for seismic stability.',
        sourceItemId: m.itemId,
      });
    } else {
      const spOk = m.inputs.rebarSpacing <= 0.8;
      const extWarn = hasExterior && m.inputs.chbSize === '4';
      checks.push({
        id: `chb_${m.itemId}_sp`,
        category: 'masonry',
        mark: marksLabel,
        memberLabel: `${m.inputs.chbSize}" CHB Masonry`,
        title: 'CHB Reinforcement Spacing & Wall Thickness',
        section: 'NSCP Sec. 706 / DPWH Item 1046',
        status: !spOk ? 'fail' : extWarn ? 'warn' : 'pass',
        actual: `${m.inputs.chbSize}" CHB · Ø10mm @ ${m.inputs.rebarSpacing}m O.C.`,
        limit: '≤ 0.80m O.C. (0.60m & 6" CHB typical exterior)',
        message: extWarn
          ? 'Exterior/firewall uses 4" CHB — 6" (150mm) CHB with bars @ 0.60m O.C. is standard PH practice.'
          : 'OK — CHB reinforcement spacing satisfies PH seismic masonry detailing.',
        sourceItemId: m.itemId,
      });
    }

    groups.push({
      key: `chb_${m.itemId}`,
      category: 'masonry',
      mark: marksLabel,
      memberLabel: m.title,
      dimensionsText: `${m.inputs.chbSize}" CHB · ${entries.length} wall tag(s)`,
      rebarText: m.inputs.includeRebar ? `Ø10mm @ ${m.inputs.rebarSpacing}m O.C.` : 'Unreinforced',
      overallStatus: worstStatus(checks.map((c) => c.status)),
      checks,
      sourceItemId: m.itemId,
    });
  }

  // Tally all check items
  const allChecks = groups.flatMap((g) => g.checks);
  const counts = {
    pass: allChecks.filter((c) => c.status === 'pass').length,
    warn: allChecks.filter((c) => c.status === 'warn').length,
    fail: allChecks.filter((c) => c.status === 'fail').length,
    total: allChecks.length,
  };

  const overallStatus = worstStatus(allChecks.map((c) => c.status));
  const checkedMemberCount = groups.filter((g) => g.category !== 'materials').length;

  let verdictLabel = 'OK — Meets NSCP 2015 Detailing Checks';
  let verdictSubtitle = `All ${counts.pass} structural checks passed under ${isSmf ? 'Zone 4 SMF' : 'OMF'} detailing rules.`;
  if (checkedMemberCount === 0) {
    verdictLabel = 'No Structural BOQ Members to Audit Yet';
    verdictSubtitle =
      'Add Columns, Beams, Slabs, Footings, or CHB to your BOQ — or use the Quick Member Checker below.';
  } else if (counts.fail > 0) {
    verdictLabel = `Non-Compliant (${counts.fail} Fail${counts.fail === 1 ? '' : 's'})`;
    verdictSubtitle = `Found ${counts.fail} item(s) failing NSCP 2015 ${isSmf ? 'Zone 4 SMF' : 'OMF'} minimum rules and ${counts.warn} advisory check(s).`;
  } else if (counts.warn > 0) {
    verdictLabel = `OK with Advisories (${counts.warn} Review Item${counts.warn === 1 ? '' : 's'})`;
    verdictSubtitle = `Zero hard code failures; ${counts.warn} item(s) flagged for engineering verification or SMF tightening.`;
  }

  return {
    seismicCategory,
    concreteMpa,
    steelGrade,
    overallStatus,
    verdictLabel,
    verdictSubtitle,
    counts,
    groups,
    checkedMemberCount,
  };
}
