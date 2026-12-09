import type {
  CommercialStockLength,
  CuttingListSettings,
  MasonryInputs,
  PriceItem,
  ProjectEstimate,
  RebarInputs,
  RoofingInputs,
} from '../types/estimator';
import {
  getMasonryEntries,
  wallBuilderMembers,
  getRebarEntries,
  getRoofingEntries,
} from './csaCalculators';
import {
  calc90HookGeometry,
  calcClosedTieGeometry,
  calcManualShapeGeometry,
  calcSlabRebarDetailing,
  calcStirrupsPerMember,
  calcWallFootingRebarDetailing,
  checkRebarEntryNscpCompliance,
  resolveRebarModeForElement,
} from './rebarDetailing';

export const COMMERCIAL_STOCK_LENGTHS: CommercialStockLength[] = [6, 7.5, 9, 12];

export const REBAR_UNIT_WEIGHT_KG_M: Record<number, number> = {
  10: 0.617,
  12: 0.888,
  16: 1.578,
  20: 2.466,
  25: 3.854,
  28: 4.834,
  32: 6.313,
};

export const REBAR_PRICE_ID_BY_MM: Record<number, string> = {
  10: 'rebar_10mm_kg',
  12: 'rebar_12mm_kg',
  16: 'rebar_16mm_kg',
  20: 'rebar_20mm_kg',
  25: 'rebar_25mm_kg',
  28: 'rebar_28mm_kg',
  32: 'rebar_32mm_kg',
};

export const DEFAULT_CUTTING_SETTINGS: CuttingListSettings = {
  autoOptimizeStockLength: true,
  stockLengthM: 6,
  perDiameterStockLength: {},
  steelGrade: 'grade40',
  concreteMpa: 21,
  spliceClass: 'tension_B',
  customSpliceD: 45,
  topBarFactor: false,
  staggerSplices: true,
  includeEndHooks: true,
  applyBendDeduction: true,
  includeChbRebar: true,
  kerfMm: 0,
  minReusableOffcutM: 0.6,
};

export function resolveCuttingSettings(project: ProjectEstimate): CuttingListSettings {
  return {
    ...DEFAULT_CUTTING_SETTINGS,
    ...(project.cuttingConfig ?? {}),
    perDiameterStockLength: {
      ...(project.cuttingConfig?.perDiameterStockLength ?? {}),
    },
  };
}

function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pos(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * NSCP 2015 (ACI 318-14 Sec. 425.5) practical Philippine lap splice calculation.
 * Enforces absolute minimum lap splice length of 300 mm (0.30 m).
 */
export interface SpliceSpec {
  barSizeMm: number;
  multiplierD: number;
  ldTensionM: number;
  ldhHookM: number;
  lapLengthM: number;
  hook90AllowanceM: number;
  hook90BendDeductionM: number;
  mainPinDiameterMm: number;
  tiePinDiameterMm: number;
  seismic135TieTotalHookM: number;
  basisLabel: string;
  couplerWarning: string | null;
}

/**
 * Exact NSCP 2015 7th Edition Vol. 1 lap splice & development equations:
 *  - Table 425.4.2.2 (Tension ld): (fy * ψt * ψe / (2.1 * λ * √fc')) * db  [≤20mm]
 *                                  (fy * ψt * ψe / (1.7 * λ * √fc')) * db  [≥25mm]
 *  - Sec. 425.4.1.4: √fc' capped at 8.3 MPa
 *  - Table 425.5.2.1 (Tension lst): Class B = max(1.3 * ld, 300mm); Class A = max(1.0 * ld, 300mm)
 *  - Sec. 425.5.5.1 (Compression lsc): max(0.071 * fy * db, 300mm) for fy ≤ 420 MPa (+1/3 if fc' < 21 MPa)
 *  - Sec. 425.4.3.1 (Hooked ldh): max((fy / (4.17 * √fc')) * db, 8*db, 150mm)
 */
export function computeSpliceSpec(
  barSizeMm: number,
  settings: CuttingListSettings
): SpliceSpec {
  const dMeters = barSizeMm / 1000;
  const fy = settings.steelGrade === 'grade60' ? 415 : 275; // PH Grade 40 = 275 MPa, Grade 60 = 415 MPa
  const sqrtFc = Math.min(8.3, Math.sqrt(Math.max(14, settings.concreteMpa))); // NSCP 425.4.1.4 cap
  const psiT = settings.topBarFactor ? 1.3 : 1.0; // Table 425.4.2.4 casting position
  const divisor = barSizeMm >= 25 ? 1.7 : 2.1; // Table 425.4.2.2 (≤20mm vs ≥25mm)

  // Exact NSCP Table 425.4.2.2 tension development length ld
  const ldFactorD = (fy * psiT) / (divisor * sqrtFc);
  const ldTensionM = r3(Math.max(0.3, ldFactorD * dMeters));

  // Exact NSCP 425.4.3.1 standard hook tension development length ldh
  const ldhHookM = r3(Math.max((fy / (4.17 * sqrtFc)) * dMeters, 8 * dMeters, 0.15));

  let effectiveD = 40;
  let rawLapM = 0.3;
  let basisLabel = '';

  if (settings.spliceClass === 'custom') {
    effectiveD = Math.max(20, pos(settings.customSpliceD) || 40);
    rawLapM = dMeters * effectiveD;
    basisLabel = `Custom ${effectiveD}d (min 300mm)`;
  } else if (settings.spliceClass === 'compression') {
    // NSCP 425.5.5.1(a): 0.071 * fy * db for fy ≤ 420 MPa; increase by 1/3 if fc' < 21 MPa
    const lowFcFactor = settings.concreteMpa < 21 ? 4 / 3 : 1.0;
    effectiveD = Math.round(0.071 * fy * lowFcFactor * 10) / 10;
    rawLapM = 0.071 * fy * lowFcFactor * dMeters;
    basisLabel = `NSCP 425.5.5.1 Comp. (${effectiveD}d, fy=${fy}, f'c=${settings.concreteMpa} MPa${lowFcFactor > 1 ? ', +1/3' : ''})`;
  } else if (settings.spliceClass === 'tension_A') {
    // NSCP Table 425.5.2.1 Class A: max(1.0 * ld, 300mm)
    effectiveD = Math.round(ldFactorD * 10) / 10;
    rawLapM = ldFactorD * dMeters;
    basisLabel = `NSCP Table 425.5.2.1 Class A (1.0·ld = ${effectiveD}d, fy=${fy}, f'c=${settings.concreteMpa})`;
  } else {
    // NSCP Table 425.5.2.1 Class B (Standard Seismic & Default): max(1.3 * ld, 300mm)
    effectiveD = Math.round(1.3 * ldFactorD * 10) / 10;
    rawLapM = 1.3 * ldFactorD * dMeters;
    basisLabel = `NSCP Table 425.5.2.1 Class B (1.3·ld = ${effectiveD}d, fy=${fy}, f'c=${settings.concreteMpa})`;
  }

  if (settings.topBarFactor && settings.spliceClass !== 'compression' && settings.spliceClass !== 'custom') {
    basisLabel += ' • ψt=1.3';
  }

  // NSCP Table 425.5.2.1 / 425.5.5.1: absolute minimum 300 mm (rounded up to 50mm site increment)
  const lapLengthM = r3(Math.max(0.3, Math.ceil(rawLapM * 20) / 20));

  // NSCP 2015 Table 425.3.1: 90° standard hook with exact mandrel pin (6d / 8d) & optional bend deduction
  const hook90 = calc90HookGeometry(barSizeMm, settings.applyBendDeduction);
  const hook90AllowanceM = hook90.additionPerHookM;

  // NSCP 2015 Table 425.3.2: 2× 135° seismic hook extension (max(6d, 75mm) each)
  const seismic135TieTotalHookM = r3(2 * Math.max(6 * dMeters, 0.075));

  const couplerWarning =
    barSizeMm > 36
      ? `NSCP 425.5.1.1: Lap splices are PROHIBITED for bars larger than 36mm Ø — mechanical or welded splices required.`
      : barSizeMm >= 32
        ? `${barSizeMm}mm bars: NSCP 425.5.1.1 prohibits lap splices >36mm Ø; for 32mm Ø in seismic frames, consider Type 2 mechanical couplers/welds (NSCP 425.5.7).`
        : null;

  return {
    barSizeMm,
    multiplierD: effectiveD,
    ldTensionM,
    ldhHookM,
    lapLengthM,
    hook90AllowanceM,
    hook90BendDeductionM: hook90.bendDeductionPerHookM,
    mainPinDiameterMm: hook90.pinDiameterMm,
    tiePinDiameterMm: (barSizeMm >= 20 ? 6 : 4) * barSizeMm,
    seismic135TieTotalHookM,
    basisLabel,
    couplerWarning,
  };
}

export interface BbsCutRow {
  id: string;
  sourceItemId?: string;
  sourceItemTitle: string;
  mark: string;
  elementLabel: string;
  role: 'main' | 'stirrup' | 'mesh' | 'dowel' | 'chb';
  barSizeMm: number;
  cutLengthM: number;
  qty: number;
  totalLengthM: number;
  totalWeightKg: number;
  splicesPerRun: number;
  totalSplices: number;
  detailNote: string;
  spliceZoneNote: string;
}

export interface IndividualCutPiece {
  mark: string;
  role: BbsCutRow['role'];
  label: string;
  lengthM: number;
}

export interface CuttingPattern {
  patternKey: string;
  repeatCount: number;
  stockLengthM: number;
  cuts: { mark: string; label: string; lengthM: number; role: BbsCutRow['role'] }[];
  usedLengthM: number;
  kerfLossM: number;
  remainderM: number;
  isReusableOffcut: boolean;
  utilizationPct: number;
}

export interface StockLengthComparison {
  stockLengthM: CommercialStockLength;
  barsNeeded: number;
  totalOrderedLengthM: number;
  totalOrderedWeightKg: number;
  totalSplices: number;
  reusableOffcutM: number;
  scrapM: number;
  scrapKg: number;
  wastePct: number;
  isRecommended: boolean;
}

export interface DiameterCuttingPlan {
  barSizeMm: number;
  unitWeightKgM: number;
  stockLengthM: CommercialStockLength;
  spliceSpec: SpliceSpec;
  bbsRows: BbsCutRow[];
  patterns: CuttingPattern[];
  comparisons: StockLengthComparison[];
  totalCutPieces: number;
  totalNetLengthM: number;
  totalNetWeightKg: number;
  totalSplices: number;
  barsToOrder: number;
  totalOrderedLengthM: number;
  totalOrderedWeightKg: number;
  estimatedMaterialCost: number;
  reusableOffcutM: number;
  reusableOffcutKg: number;
  scrapM: number;
  scrapKg: number;
  wastePct: number;
}

export interface PurlinCuttingPlan {
  stockLengthM: number;
  totalPiecesNeeded: number;
  barsToOrder: number;
  totalCutLengthM: number;
  scrapM: number;
  wastePct: number;
  patterns: CuttingPattern[];
  marks: string[];
}

export interface ProjectCuttingPlan {
  settings: CuttingListSettings;
  byDiameter: DiameterCuttingPlan[];
  purlinPlan: PurlinCuttingPlan | null;
  totals: {
    totalBarsToOrder: number;
    totalOrderedWeightKg: number;
    totalOrderedCost: number;
    totalNetWeightKg: number;
    totalSplices: number;
    totalReusableOffcutKg: number;
    totalScrapKg: number;
    overallWastePct: number;
  };
  warnings: string[];
}

/**
 * Splits a continuous bar run (e.g., 7.4m column or 22m beam) into physical cut lengths
 * <= stockLengthM, properly accounting for NSCP lap splice overlap AND optional 50/50
 * staggered splicing (offset >= 1.3 * lapLengthM so <=50% bars splice at one section).
 */
export function expandContinuousRunToCuts(params: {
  runLengthM: number;
  qtyRuns: number;
  stockLengthM: number;
  lapLengthM: number;
  staggerSplices: boolean;
}): {
  sets: {
    setLabel: string;
    runCount: number;
    cutLengthsM: number[];
    splicesPerRun: number;
  }[];
} {
  const { runLengthM, qtyRuns, stockLengthM, lapLengthM, staggerSplices } = params;
  const runLen = pos(runLengthM);
  const runs = Math.max(0, Math.round(qtyRuns));
  if (runLen <= 0 || runs <= 0) return { sets: [] };

  // No splice needed if total run fits within 1 commercial stock bar
  if (runLen <= stockLengthM + 1e-6) {
    return {
      sets: [
        {
          setLabel: '',
          runCount: runs,
          cutLengthsM: [r3(Math.min(runLen, stockLengthM))],
          splicesPerRun: 0,
        },
      ],
    };
  }

  // Ensure effective advance per bar is positive
  const safeLap = Math.min(lapLengthM, stockLengthM * 0.4);
  const effectiveAdvance = stockLengthM - safeLap;

  // Build standard chain starting with firstBarLen
  const buildChain = (firstBarLen: number): number[] => {
    const first = r3(Math.min(stockLengthM, Math.max(safeLap + 0.4, firstBarLen)));
    const pieces: number[] = [first];
    let covered = first;

    while (covered < runLen - 1e-4) {
      const remaining = runLen - covered;
      const neededPiece = remaining + safeLap;
      if (neededPiece <= stockLengthM + 1e-6) {
        pieces.push(r3(neededPiece));
        covered = runLen;
      } else {
        pieces.push(r3(stockLengthM));
        covered += effectiveAdvance;
      }
    }
    return pieces;
  };

  // Standard (unstaggered) or single bar
  if (!staggerSplices || runs < 2) {
    const chain = buildChain(stockLengthM);
    return {
      sets: [
        {
          setLabel: '',
          runCount: runs,
          cutLengthsM: chain,
          splicesPerRun: chain.length - 1,
        },
      ],
    };
  }

  // Staggered 50/50 sets (NSCP 2015: stagger adjacent splices by >= 1.3 * Ls)
  const minStagger = Math.max(1.3 * safeLap, 0.9);
  const setACount = Math.ceil(runs / 2);
  const setBCount = runs - setACount;

  // Set A starts with full stock bar (or balanced cut if only 2 pieces needed)
  let firstA = stockLengthM;
  let firstB = r3(stockLengthM - minStagger);

  // For a 2-piece run (like a 7.4m column on 6m stock), keep splices comfortably away from ends
  if (runLen <= stockLengthM + effectiveAdvance) {
    // Center Set A & Set B splices around mid-height with >= minStagger separation
    const idealMid = runLen / 2;
    const candidateA = Math.min(stockLengthM, Math.max(safeLap + 0.6, idealMid + minStagger / 2));
    const candidateB = Math.max(safeLap + 0.6, candidateA - minStagger);
    if (runLen - candidateB + safeLap <= stockLengthM + 1e-6) {
      firstA = r3(candidateA);
      firstB = r3(candidateB);
    } else {
      firstA = stockLengthM;
      firstB = r3(Math.max(runLen - stockLengthM + safeLap, safeLap + 0.6));
    }
  } else {
    // Multi-splice long beam/column: Set A starts with full stock, Set B starts shorter by minStagger
    firstA = stockLengthM;
    firstB = r3(Math.max(safeLap + 0.8, stockLengthM - minStagger));
  }

  const chainA = buildChain(firstA);
  const chainB = buildChain(firstB);

  // If Set A and Set B ended up identical due to tight geometry, keep one clean set
  if (
    chainA.length === chainB.length &&
    chainA.every((v, i) => Math.abs(v - chainB[i]) < 0.02)
  ) {
    return {
      sets: [
        {
          setLabel: '',
          runCount: runs,
          cutLengthsM: chainA,
          splicesPerRun: chainA.length - 1,
        },
      ],
    };
  }

  return {
    sets: [
      {
        setLabel: 'Set A (50%)',
        runCount: setACount,
        cutLengthsM: chainA,
        splicesPerRun: chainA.length - 1,
      },
      {
        setLabel: 'Set B (50% Staggered)',
        runCount: setBCount,
        cutLengthsM: chainB,
        splicesPerRun: chainB.length - 1,
      },
    ],
  };
}

/**
 * Best-Fit Decreasing (BFD) 1D Cutting Stock Optimizer.
 * Minimizes waste by sorting cuts descending and placing each cut into the stock bar
 * leaving the smallest valid remainder (accounting for saw kerf).
 */
export function optimize1DStock(
  pieces: IndividualCutPiece[],
  stockLengthM: number,
  kerfMm: number,
  minReusableOffcutM: number
): {
  patterns: CuttingPattern[];
  barsToOrder: number;
  reusableOffcutM: number;
  scrapM: number;
  totalNetCutM: number;
  totalOrderedM: number;
  wastePct: number;
} {
  if (pieces.length === 0) {
    return {
      patterns: [],
      barsToOrder: 0,
      reusableOffcutM: 0,
      scrapM: 0,
      totalNetCutM: 0,
      totalOrderedM: 0,
      wastePct: 0,
    };
  }

  const kerfM = Math.max(0, kerfMm) / 1000;
  const sorted = [...pieces].sort((a, b) => b.lengthM - a.lengthM);

  interface Bin {
    cuts: IndividualCutPiece[];
    usedM: number;
    kerfM: number;
    remainingM: number;
  }

  const bins: Bin[] = [];

  for (const piece of sorted) {
    const cutLen = Math.min(piece.lengthM, stockLengthM);
    let bestIdx = -1;
    let bestRemainingAfter = Infinity;

    for (let i = 0; i < bins.length; i++) {
      const bin = bins[i];
      // Need kerf only between cuts (when bin already has >=1 cut)
      const extraNeeded = cutLen + (bin.cuts.length > 0 ? kerfM : 0);
      if (bin.remainingM + 1e-6 >= extraNeeded) {
        const remAfter = bin.remainingM - extraNeeded;
        if (remAfter < bestRemainingAfter) {
          bestRemainingAfter = remAfter;
          bestIdx = i;
        }
      }
    }

    if (bestIdx >= 0) {
      const bin = bins[bestIdx];
      const addedKerf = bin.cuts.length > 0 ? kerfM : 0;
      bin.cuts.push({ ...piece, lengthM: r3(cutLen) });
      bin.usedM = r3(bin.usedM + cutLen);
      bin.kerfM = r3(bin.kerfM + addedKerf);
      bin.remainingM = r3(Math.max(0, stockLengthM - bin.usedM - bin.kerfM));
    } else {
      bins.push({
        cuts: [{ ...piece, lengthM: r3(cutLen) }],
        usedM: r3(cutLen),
        kerfM: 0,
        remainingM: r3(Math.max(0, stockLengthM - cutLen)),
      });
    }
  }

  // Group identical cutting patterns
  const patternMap = new Map<string, CuttingPattern>();
  let reusableOffcutM = 0;
  let scrapM = 0;
  let totalNetCutM = 0;

  for (const bin of bins) {
    totalNetCutM += bin.usedM;
    const isReusable = bin.remainingM >= minReusableOffcutM - 1e-6;
    if (isReusable) reusableOffcutM += bin.remainingM;
    else scrapM += bin.remainingM;

    const sig = bin.cuts
      .map((c) => `${c.mark}:${c.role}:${c.lengthM.toFixed(3)}`)
      .join('|');

    const existing = patternMap.get(sig);
    if (existing) {
      existing.repeatCount += 1;
    } else {
      patternMap.set(sig, {
        patternKey: sig,
        repeatCount: 1,
        stockLengthM,
        cuts: bin.cuts.map((c) => ({
          mark: c.mark,
          label: c.label,
          lengthM: c.lengthM,
          role: c.role,
        })),
        usedLengthM: bin.usedM,
        kerfLossM: bin.kerfM,
        remainderM: bin.remainingM,
        isReusableOffcut: isReusable,
        utilizationPct: r2((bin.usedM / stockLengthM) * 100),
      });
    }
  }

  const patterns = Array.from(patternMap.values()).sort(
    (a, b) => b.repeatCount - a.repeatCount || b.utilizationPct - a.utilizationPct
  );

  const barsToOrder = bins.length;
  const totalOrderedM = r3(barsToOrder * stockLengthM);
  const wastePct =
    totalOrderedM > 0
      ? r2(((totalOrderedM - totalNetCutM) / totalOrderedM) * 100)
      : 0;

  return {
    patterns,
    barsToOrder,
    reusableOffcutM: r2(reusableOffcutM),
    scrapM: r2(scrapM),
    totalNetCutM: r2(totalNetCutM),
    totalOrderedM: r2(totalOrderedM),
    wastePct,
  };
}

interface RawBarDemand {
  id: string;
  sourceItemId?: string;
  sourceItemTitle: string;
  mark: string;
  elementLabel: string;
  role: BbsCutRow['role'];
  barSizeMm: number;
  runLengthM: number;
  qtyRuns: number;
  allowStagger: boolean;
  detailNote: string;
  spliceZoneNote: string;
}

/**
 * Extracts exact physical bar runs (with NSCP standard end hooks & 135° seismic ties)
 * from all Rebar BOQ items, optional Masonry CHB wall rebar, and Manual Custom Cuts.
 */
function extractRawBarDemands(
  project: ProjectEstimate,
  settings: CuttingListSettings
): RawBarDemand[] {
  const demands: RawBarDemand[] = [];

  for (const item of project.items) {
    if (item.tradeId === 'rebar') {
      const inputs = item.inputs as RebarInputs;
      const entries = getRebarEntries(inputs);

      for (const e of entries) {
        const mainSpec = computeSpliceSpec(e.barSizeMm, settings);
        const effectiveMode = resolveRebarModeForElement(e.elementType);

        if (effectiveMode === 'column_beam') {
          const mLen = pos(e.memberLength);
          const mCount = Math.max(1, Math.round(pos(e.memberCount)));
          const mainQty = Math.max(1, Math.round(pos(e.mainBarCount))) * mCount;

          // Column: 1 bottom dowel 90° bend; Beam: 2 discontinuous end 90° hooks if enabled
          const hookCount = settings.includeEndHooks
            ? e.elementType === 'beam'
              ? 2
              : 1
            : 0;
          const totalMainRun = r3(mLen + hookCount * mainSpec.hook90AllowanceM);

          const spliceZone =
            e.elementType === 'column'
              ? 'Column middle-half (L/2) zone only — keep outside beam-column joint plastic hinge'
              : 'Beam: Top bars at mid-span only; Bottom bars near supports (outside 2h plastic hinge)';

          if (totalMainRun > 0 && mainQty > 0) {
            const bendDedNote =
              settings.applyBendDeduction && hookCount > 0
                ? `, Pin Ø${mainSpec.mainPinDiameterMm}mm, −${Math.round(hookCount * mainSpec.hook90BendDeductionM * 1000)}mm bend ded.`
                : '';
            demands.push({
              id: `${item.id}_${e.id}_main`,
              sourceItemId: item.id,
              sourceItemTitle: item.title,
              mark: e.mark || 'M1',
              elementLabel: e.elementType === 'column' ? 'Column Main Bars' : 'Beam Longitudinal',
              role: 'main',
              barSizeMm: e.barSizeMm,
              runLengthM: totalMainRun,
              qtyRuns: mainQty,
              allowStagger: true,
              detailNote:
                hookCount > 0
                  ? `${mLen}m span/ht + ${hookCount}× 90° std hook (${r2(hookCount * mainSpec.hook90AllowanceM)}m${bendDedNote})`
                  : `${mLen}m straight longitudinal run`,
              spliceZoneNote: spliceZone,
            });
          }

          // Stirrups / Ties with Zoned or Uniform spacing + NSCP 2015 135° seismic hooks & bend geometry
          const stirrupStats = calcStirrupsPerMember(e);
          const totalTies = stirrupStats.totalPerMember * mCount;
          const tieGeom = calcClosedTieGeometry(
            e.coreWidth,
            e.coreDepth,
            e.stirrupSizeMm,
            settings.applyBendDeduction
          );

          if (tieGeom.cutLengthM > 0 && totalTies > 0) {
            demands.push({
              id: `${item.id}_${e.id}_tie`,
              sourceItemId: item.id,
              sourceItemTitle: item.title,
              mark: e.mark || 'M1',
              elementLabel: e.elementType === 'column' ? 'Column Seismic Ties' : 'Beam Closed Stirrups',
              role: 'stirrup',
              barSizeMm: e.stirrupSizeMm,
              runLengthM: tieGeom.cutLengthM,
              qtyRuns: totalTies,
              allowStagger: false,
              detailNote: `${stirrupStats.detailedBreakdown} • ${tieGeom.bendNote}`,
              spliceZoneNote: 'Closed seismic hoop — alternate 135° hook corners along member',
            });
          }
        } else if (effectiveMode === 'wall_footing') {
          const wfDet = calcWallFootingRebarDetailing(e);
          for (const g of wfDet.groups) {
            if (g.barLengthM <= 0 || g.qtyRuns <= 0) continue;
            demands.push({
              id: `${item.id}_${e.id}_${g.key}`,
              sourceItemId: item.id,
              sourceItemTitle: item.title,
              mark: e.mark || 'WF1',
              elementLabel: g.elementLabel,
              role: g.key === 'wfLong' ? 'main' : 'mesh',
              barSizeMm: g.barSizeMm,
              runLengthM: r3(g.barLengthM),
              qtyRuns: g.qtyRuns,
              allowStagger: g.allowStagger,
              detailNote: g.detailNote,
              spliceZoneNote: g.spliceZoneNote,
            });
          }
        } else if (effectiveMode === 'slab_mesh') {
          const slabDet = calcSlabRebarDetailing(e);
          const wayPrefix =
            e.elementType === 'slab'
              ? `[${slabDet.classification.behavior === 'one_way' ? '1-Way' : '2-Way'}] `
              : '';

          for (const g of slabDet.groups) {
            if (g.barLengthM <= 0 || g.qtyRuns <= 0) continue;
            const grpSpec =
              g.barSizeMm === e.barSizeMm
                ? mainSpec
                : computeSpliceSpec(g.barSizeMm, settings);
            const hookAdd =
              settings.includeEndHooks && g.hookEnds > 0
                ? g.hookEnds * grpSpec.hook90AllowanceM
                : 0;
            const hookNote =
              hookAdd > 0
                ? ` + ${g.hookEnds}× 90° hook${g.hookEnds > 1 ? 's' : ''}`
                : '';

            demands.push({
              id: `${item.id}_${e.id}_${g.key}`,
              sourceItemId: item.id,
              sourceItemTitle: item.title,
              mark: e.mark || 'S1',
              elementLabel: `${wayPrefix}${g.elementLabel}`,
              role: 'mesh',
              barSizeMm: g.barSizeMm,
              runLengthM: r3(g.barLengthM + hookAdd),
              qtyRuns: g.qtyRuns,
              allowStagger: g.allowStagger,
              detailNote: `${g.detailNote}${hookNote}`,
              spliceZoneNote: g.spliceZoneNote,
            });
          }
        } else {
          // direct_bar
          const cutL = pos(e.cutLength);
          const cutQ = Math.max(0, Math.round(pos(e.cutCount)));
          if (cutL > 0 && cutQ > 0) {
            demands.push({
              id: `${item.id}_${e.id}_dir`,
              sourceItemId: item.id,
              sourceItemTitle: item.title,
              mark: e.mark || 'RB1',
              elementLabel: 'Direct Bar Cut',
              role: 'main',
              barSizeMm: e.barSizeMm,
              runLengthM: cutL,
              qtyRuns: cutQ,
              allowStagger: true,
              detailNote: `Scheduled straight bar (${cutL}m)`,
              spliceZoneNote: 'Follow structural plan splice zone if > stock length',
            });
          }
        }
      }
    } else if (item.tradeId === 'masonry' && settings.includeChbRebar) {
      const inputs = item.inputs as MasonryInputs;
      if (inputs.includeRebar) {
        const entries = getMasonryEntries(inputs);
        for (const e of entries) {
          const cnt = Math.max(1, Math.round(pos(e.count)));
          const len = pos(e.length);
          const ht = pos(e.height);
          if (len <= 0 || ht <= 0) continue;

          // Vertical 10mm bars @ rebarSpacing + 0.30m dowel embedment
          const rebarSpacing = Math.max(0.2, pos(inputs.rebarSpacing) || 0.6);
          const vertCount = (Math.floor(len / rebarSpacing) + 1) * cnt;
          const vertLen = r3(ht + 0.3);
          demands.push({
            id: `${item.id}_${e.id}_chbV`,
            sourceItemId: item.id,
            sourceItemTitle: item.title,
            mark: e.mark || 'W1',
            elementLabel: 'CHB Vertical 10mm Bars',
            role: 'chb',
            barSizeMm: 10,
            runLengthM: vertLen,
            qtyRuns: vertCount,
            allowStagger: false,
            detailNote: `${ht}m wall ht + 0.30m dowel @ ${rebarSpacing}m O.C.`,
            spliceZoneNote: 'CHB vertical dowel min 300mm lap into footing/slab',
          });

          // Horizontal 10mm bars every 3 layers (0.60m)
          const horizLayers = Math.max(1, Math.floor(ht / 0.6)) * cnt;
          demands.push({
            id: `${item.id}_${e.id}_chbH`,
            sourceItemId: item.id,
            sourceItemTitle: item.title,
            mark: e.mark || 'W1',
            elementLabel: 'CHB Horizontal 10mm Bars',
            role: 'chb',
            barSizeMm: 10,
            runLengthM: len,
            qtyRuns: horizLayers,
            allowStagger: true,
            detailNote: `Every 3 CHB courses (0.60m) along ${len}m wall`,
            spliceZoneNote: 'Min 300mm (30d–40d) lap staggered across courses',
          });
        }
      }

      // Wall Builder lintels & stiffener columns: 4-10mm main bars + 10mm closed ties @ 200mm
      for (const m of wallBuilderMembers(inputs)) {
        const mainLen = r3(m.kind === 'stiffener' ? m.length + 0.3 : m.length);
        demands.push({
          id: `${item.id}_${m.key}_main`,
          sourceItemId: item.id,
          sourceItemTitle: item.title,
          mark: m.mark,
          elementLabel: m.kind === 'lintel' ? 'Lintel 10mm Main Bars' : 'Stiffener 10mm Main Bars',
          role: 'main',
          barSizeMm: 10,
          runLengthM: mainLen,
          qtyRuns: 4 * m.count,
          allowStagger: false,
          detailNote: m.kind === 'lintel' ? `4 bars × ${m.length}m lintel (opening + bearing)` : `4 bars × ${m.length}m + 0.30m dowel`,
          spliceZoneNote: m.kind === 'lintel' ? 'Single length — no splice' : 'Dowel 300mm into footing / tie beam',
        });
        const tie = calcClosedTieGeometry(Math.max(0.05, m.width - 0.05), Math.max(0.05, m.depth - 0.05), 10, settings.applyBendDeduction);
        const ties = (Math.floor(m.length / 0.2) + 1) * m.count;
        if (tie.cutLengthM > 0 && ties > 0) {
          demands.push({
            id: `${item.id}_${m.key}_tie`,
            sourceItemId: item.id,
            sourceItemTitle: item.title,
            mark: m.mark,
            elementLabel: m.kind === 'lintel' ? 'Lintel 10mm Ties' : 'Stiffener 10mm Ties',
            role: 'stirrup',
            barSizeMm: 10,
            runLengthM: tie.cutLengthM,
            qtyRuns: ties,
            allowStagger: false,
            detailNote: `10mm closed ties @ 200mm • ${tie.bendNote}`,
            spliceZoneNote: 'Closed hoop — alternate hook corners',
          });
        }
      }
    }
  }

  // User manual bar cuts (with explicit bar bend shapes & NSCP bend deduction)
  for (const m of project.manualBarCuts ?? []) {
    const shape = m.bendShape ?? (m.hasEndHooks ? 'u_hook_90' : 'straight');
    const geom = calcManualShapeGeometry({
      shape,
      dimAM: pos(m.cutLengthM),
      dimBM: m.legBM,
      barSizeMm: m.barSizeMm,
      applyBendDeduction: settings.applyBendDeduction,
    });
    const qty = Math.max(0, Math.round(pos(m.qty)));
    if (geom.cutLengthM > 0 && qty > 0) {
      demands.push({
        id: `manual_${m.id}`,
        sourceItemTitle: 'Manual Bar Entry',
        mark: m.mark || 'CUSTOM',
        elementLabel: m.description || 'Custom Cut',
        role: m.memberRole,
        barSizeMm: m.barSizeMm,
        runLengthM: geom.cutLengthM,
        qtyRuns: qty,
        allowStagger: m.memberRole === 'main' || m.memberRole === 'mesh',
        detailNote: geom.detailNote,
        spliceZoneNote:
          shape === 'closed_tie_135' || shape === 'crosstie_90_135'
            ? 'Seismic tie/crosstie — alternate 135° hook corners'
            : 'Manual schedule entry',
      });
    }
  }

  return demands;
}

function buildPlanForDiameterAndStock(
  barSizeMm: number,
  demands: RawBarDemand[],
  stockLengthM: CommercialStockLength,
  settings: CuttingListSettings,
  priceMap: Record<string, PriceItem>
): {
  bbsRows: BbsCutRow[];
  pieces: IndividualCutPiece[];
  packed: ReturnType<typeof optimize1DStock>;
  totalSplices: number;
  spliceSpec: SpliceSpec;
  unitWeightKgM: number;
  estimatedMaterialCost: number;
} {
  const unitWeightKgM = REBAR_UNIT_WEIGHT_KG_M[barSizeMm] ?? 0.888;
  const spliceSpec = computeSpliceSpec(barSizeMm, settings);
  const bbsRows: BbsCutRow[] = [];
  const pieces: IndividualCutPiece[] = [];
  let totalSplices = 0;

  for (const d of demands) {
    const expanded = expandContinuousRunToCuts({
      runLengthM: d.runLengthM,
      qtyRuns: d.qtyRuns,
      stockLengthM,
      lapLengthM: spliceSpec.lapLengthM,
      staggerSplices: settings.staggerSplices && d.allowStagger,
    });

    for (const set of expanded.sets) {
      totalSplices += set.splicesPerRun * set.runCount;
      // Group identical cut lengths within this set (e.g., 2× 6.00m + 1× 2.84m)
      const lenFreq = new Map<number, number>();
      for (const len of set.cutLengthsM) {
        lenFreq.set(len, (lenFreq.get(len) ?? 0) + 1);
      }

      let pieceIdx = 0;
      for (const [cutLen, countPerRun] of lenFreq.entries()) {
        pieceIdx += 1;
        const qty = countPerRun * set.runCount;
        const totalLengthM = r2(cutLen * qty);
        const totalWeightKg = r2(totalLengthM * unitWeightKgM);
        const spliceTag =
          set.splicesPerRun > 0
            ? `${set.setLabel ? `${set.setLabel} • ` : ''}${set.splicesPerRun} splice(s) @ ${spliceSpec.lapLengthM}m lap`
            : '';

        bbsRows.push({
          id: `${d.id}_${set.setLabel}_${pieceIdx}`,
          sourceItemId: d.sourceItemId,
          sourceItemTitle: d.sourceItemTitle,
          mark: d.mark,
          elementLabel: d.elementLabel,
          role: d.role,
          barSizeMm,
          cutLengthM: cutLen,
          qty,
          totalLengthM,
          totalWeightKg,
          splicesPerRun: set.splicesPerRun,
          totalSplices: pieceIdx === 1 ? set.splicesPerRun * set.runCount : 0,
          detailNote: spliceTag ? `${d.detailNote} • ${spliceTag}` : d.detailNote,
          spliceZoneNote: d.spliceZoneNote,
        });

        for (let i = 0; i < qty; i++) {
          pieces.push({
            mark: d.mark,
            role: d.role,
            label: `${d.mark} (${d.role === 'stirrup' ? 'Tie' : d.role === 'chb' ? 'CHB' : 'Bar'})`,
            lengthM: cutLen,
          });
        }
      }
    }
  }

  const packed = optimize1DStock(
    pieces,
    stockLengthM,
    settings.kerfMm,
    settings.minReusableOffcutM
  );

  const orderedKg = r2(packed.totalOrderedM * unitWeightKgM);
  const pricePerKg = priceMap[REBAR_PRICE_ID_BY_MM[barSizeMm]]?.unitPrice ?? 51;
  const estimatedMaterialCost = r2(orderedKg * pricePerKg);

  return {
    bbsRows,
    pieces,
    packed,
    totalSplices,
    spliceSpec,
    unitWeightKgM,
    estimatedMaterialCost,
  };
}

/**
 * Extracts 6.0m Steel C-Purlin cutting plan from Roofing BOQ items (when purlins enabled).
 */
function buildRoofingPurlinPlan(
  project: ProjectEstimate,
  settings: CuttingListSettings
): PurlinCuttingPlan | null {
  const pieces: IndividualCutPiece[] = [];
  const marks: string[] = [];
  const stockLen = 6.0;
  const purlinLap = 0.2; // 200mm welded lap / sleeve over truss rafter

  for (const item of project.items) {
    if (item.tradeId !== 'roofing') continue;
    const inputs = item.inputs as RoofingInputs;
    if (!inputs.includePurlins) continue;
    const entries = getRoofingEntries(inputs);
    const pSpace = Math.max(0.3, pos(inputs.purlinSpacingM));

    for (const e of entries) {
      const planL = pos(e.planLength);
      const planW = pos(e.planWidth);
      if (planL <= 0 || planW <= 0) continue;
      const pitch = Math.min(60, Math.max(0, e.pitchDeg));
      const slopeFactor = 1 / Math.cos((pitch * Math.PI) / 180);
      const slopeWidth = planW * slopeFactor;
      const rows = Math.ceil(slopeWidth / pSpace) + (e.roofStyle === 'single_slope' ? 1 : 2);
      marks.push(e.mark || 'R1');

      const expanded = expandContinuousRunToCuts({
        runLengthM: planL,
        qtyRuns: rows,
        stockLengthM: stockLen,
        lapLengthM: purlinLap,
        staggerSplices: false,
      });

      for (const set of expanded.sets) {
        for (const cutLen of set.cutLengthsM) {
          for (let i = 0; i < set.runCount; i++) {
            pieces.push({
              mark: e.mark || 'R1',
              role: 'main',
              label: `${e.mark || 'R1'} C-Purlin`,
              lengthM: cutLen,
            });
          }
        }
      }
    }
  }

  if (pieces.length === 0) return null;
  const packed = optimize1DStock(pieces, stockLen, settings.kerfMm, settings.minReusableOffcutM);
  return {
    stockLengthM: stockLen,
    totalPiecesNeeded: pieces.length,
    barsToOrder: packed.barsToOrder,
    totalCutLengthM: packed.totalNetCutM,
    scrapM: r2(packed.scrapM + packed.reusableOffcutM),
    wastePct: packed.wastePct,
    patterns: packed.patterns,
    marks: Array.from(new Set(marks)),
  };
}

export function buildProjectCuttingPlan(
  project: ProjectEstimate,
  priceMap: Record<string, PriceItem>
): ProjectCuttingPlan {
  const settings = resolveCuttingSettings(project);
  const rawDemands = extractRawBarDemands(project, settings);

  // Group demands by bar diameter
  const byMm = new Map<number, RawBarDemand[]>();
  for (const d of rawDemands) {
    const arr = byMm.get(d.barSizeMm) ?? [];
    arr.push(d);
    byMm.set(d.barSizeMm, arr);
  }

  const sortedSizes = Array.from(byMm.keys()).sort((a, b) => b - a);
  const byDiameter: DiameterCuttingPlan[] = [];
  const warnings: string[] = [];

  // Run NSCP 2015 Section 418.6 / 418.7 / 425.7.2 transverse confinement checks on all Rebar Column/Beam entries
  for (const item of project.items) {
    if (item.tradeId !== 'rebar') continue;
    for (const e of getRebarEntries(item.inputs as RebarInputs)) {
      for (const chk of checkRebarEntryNscpCompliance(e)) {
        if (chk.severity === 'warn') {
          warnings.push(`[${chk.section}] ${chk.message}`);
        }
      }
    }
  }

  for (const mm of sortedSizes) {
    const demands = byMm.get(mm)!;

    // Compare all 4 PH commercial stock lengths to highlight lowest-waste/lowest-cost choice
    const rawComps = COMMERCIAL_STOCK_LENGTHS.map((stLen) => {
      const sim = buildPlanForDiameterAndStock(mm, demands, stLen, settings, priceMap);
      const orderedKg = r2(sim.packed.totalOrderedM * sim.unitWeightKgM);
      const scrapKg = r2(sim.packed.scrapM * sim.unitWeightKgM);
      return {
        stockLengthM: stLen,
        barsNeeded: sim.packed.barsToOrder,
        totalOrderedLengthM: sim.packed.totalOrderedM,
        totalOrderedWeightKg: orderedKg,
        totalSplices: sim.totalSplices,
        reusableOffcutM: sim.packed.reusableOffcutM,
        scrapM: sim.packed.scrapM,
        scrapKg,
        wastePct: sim.packed.wastePct,
        isRecommended: false,
      };
    });

    // Pick lowest total ordered steel weight (tie-break: lowest waste %, then shorter stock)
    let bestIdx = 0;
    for (let i = 1; i < rawComps.length; i++) {
      if (
        rawComps[i].totalOrderedWeightKg < rawComps[bestIdx].totalOrderedWeightKg - 0.5 ||
        (Math.abs(rawComps[i].totalOrderedWeightKg - rawComps[bestIdx].totalOrderedWeightKg) <= 0.5 &&
          rawComps[i].wastePct < rawComps[bestIdx].wastePct)
      ) {
        bestIdx = i;
      }
    }
    if (rawComps[bestIdx]) rawComps[bestIdx].isRecommended = true;

    const recommendedStock = rawComps[bestIdx]?.stockLengthM ?? settings.stockLengthM;
    const activeStock =
      settings.perDiameterStockLength[mm] ??
      (settings.autoOptimizeStockLength !== false ? recommendedStock : settings.stockLengthM);

    const chosen = buildPlanForDiameterAndStock(mm, demands, activeStock, settings, priceMap);
    const orderedKg = r2(chosen.packed.totalOrderedM * chosen.unitWeightKgM);
    const netKg = r2(chosen.packed.totalNetCutM * chosen.unitWeightKgM);
    const reusableKg = r2(chosen.packed.reusableOffcutM * chosen.unitWeightKgM);
    const scrapKg = r2(chosen.packed.scrapM * chosen.unitWeightKgM);

    if (chosen.spliceSpec.couplerWarning && chosen.totalSplices > 0) {
      warnings.push(chosen.spliceSpec.couplerWarning);
    }

    byDiameter.push({
      barSizeMm: mm,
      unitWeightKgM: chosen.unitWeightKgM,
      stockLengthM: activeStock,
      spliceSpec: chosen.spliceSpec,
      bbsRows: chosen.bbsRows,
      patterns: chosen.packed.patterns,
      comparisons: rawComps,
      totalCutPieces: chosen.pieces.length,
      totalNetLengthM: chosen.packed.totalNetCutM,
      totalNetWeightKg: netKg,
      totalSplices: chosen.totalSplices,
      barsToOrder: chosen.packed.barsToOrder,
      totalOrderedLengthM: chosen.packed.totalOrderedM,
      totalOrderedWeightKg: orderedKg,
      estimatedMaterialCost: chosen.estimatedMaterialCost,
      reusableOffcutM: chosen.packed.reusableOffcutM,
      reusableOffcutKg: reusableKg,
      scrapM: chosen.packed.scrapM,
      scrapKg,
      wastePct: chosen.packed.wastePct,
    });
  }

  const totalBarsToOrder = byDiameter.reduce((s, d) => s + d.barsToOrder, 0);
  const totalOrderedWeightKg = r2(byDiameter.reduce((s, d) => s + d.totalOrderedWeightKg, 0));
  const totalOrderedCost = r2(byDiameter.reduce((s, d) => s + d.estimatedMaterialCost, 0));
  const totalNetWeightKg = r2(byDiameter.reduce((s, d) => s + d.totalNetWeightKg, 0));
  const totalSplices = byDiameter.reduce((s, d) => s + d.totalSplices, 0);
  const totalReusableOffcutKg = r2(byDiameter.reduce((s, d) => s + d.reusableOffcutKg, 0));
  const totalScrapKg = r2(byDiameter.reduce((s, d) => s + d.scrapKg, 0));
  const overallWastePct =
    totalOrderedWeightKg > 0
      ? r2(((totalOrderedWeightKg - totalNetWeightKg) / totalOrderedWeightKg) * 100)
      : 0;

  const purlinPlan = buildRoofingPurlinPlan(project, settings);

  return {
    settings,
    byDiameter,
    purlinPlan,
    totals: {
      totalBarsToOrder,
      totalOrderedWeightKg,
      totalOrderedCost,
      totalNetWeightKg,
      totalSplices,
      totalReusableOffcutKg,
      totalScrapKg,
      overallWastePct,
    },
    warnings,
  };
}
