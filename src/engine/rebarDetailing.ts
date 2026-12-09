import type {
  BarBendShape,
  RebarElementType,
  RebarEntry,
  SlabBehaviorType,
  SlabDetailingStyle,
  SlabTypeMode,
  StirrupZone,
} from '../types/estimator';

/**
 * Maps each structural Rebar element type to its ONLY structurally valid detailing layout mode.
 * Prevents unrelated combinations (e.g., Column/Beam stirrups on an Isolated Footing or Slab).
 */
export function resolveRebarModeForElement(
  elementType: RebarElementType
): RebarEntry['mode'] {
  switch (elementType) {
    case 'column':
    case 'beam':
      return 'column_beam';
    case 'wall_footing':
      return 'wall_footing';
    case 'direct':
      return 'direct_bar';
    case 'footing':
    case 'slab':
    case 'wall':
    default:
      return 'slab_mesh';
  }
}

export const REBAR_LAYOUT_BADGE_LABELS: Record<RebarElementType, string> = {
  column: 'Longitudinal + Ties',
  beam: 'Longitudinal + Stirrups',
  footing: '2-Way Pad Mat',
  wall_footing: 'Continuous Strip',
  slab: '1-Way / 2-Way Slab',
  wall: 'Vert + Horiz Curtain',
  direct: 'Direct Cut List',
};

function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function pos(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Resolves a RebarEntry's zoned stirrup list — uses arbitrary custom `stirrupZones` when present,
 * or transparently migrates legacy firstOffset/zone1/zone2 fields.
 */
export function getResolvedStirrupZones(e: RebarEntry): StirrupZone[] {
  if (Array.isArray(e.stirrupZones)) {
    return e.stirrupZones
      .map((z) => ({
        count: Math.max(0, Math.round(pos(z.count))),
        spacingMm: Math.max(25, Math.round(pos(z.spacingMm))),
      }))
      .filter((z) => z.count > 0);
  }

  const zones: StirrupZone[] = [];
  const firstOffset = e.stirrupFirstOffsetMm ?? 50;
  if (firstOffset > 0) zones.push({ count: 1, spacingMm: Math.round(firstOffset) });
  const z1c = Math.round(e.stirrupZone1Count ?? 3);
  if (z1c > 0) zones.push({ count: z1c, spacingMm: Math.round(e.stirrupZone1SpacingMm ?? 100) });
  const z2c = Math.round(e.stirrupZone2Count ?? 5);
  if (z2c > 0) zones.push({ count: z2c, spacingMm: Math.round(e.stirrupZone2SpacingMm ?? 150) });
  return zones;
}

export function formatStirrupNotation(zones: StirrupZone[], restSpacingMm: number): string {
  const parts = zones
    .filter((z) => z.count > 0 && z.spacingMm > 0)
    .map((z) => `${z.count}@${Math.round(z.spacingMm)}`);
  parts.push(`rest@${Math.round(restSpacingMm)}mm`);
  return parts.join(', ');
}

/**
 * Parses natural Philippine structural plan stirrup shorthand into structured zones + rest spacing.
 * Examples:
 *  - "1@50, 3@100, 5@150, rest@200"
 *  - "1-50, 4-75, 4-100, 4-150, rest 200"
 *  - "2@50, 6@100, 200"
 *  - "1@0.05, 3@0.10, rest@0.20" (auto-converts meters < 5 to mm)
 */
export function parseStirrupNotation(
  raw: string
): { zones: StirrupZone[]; restSpacingMm: number } | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;

  const toMm = (val: number): number => {
    if (!Number.isFinite(val) || val <= 0) return 0;
    return val < 5 ? Math.round(val * 1000) : Math.round(val);
  };

  const tokens = cleaned
    .split(/[,;+/]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) return null;

  const zones: StirrupZone[] = [];
  let restSpacingMm: number | null = null;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i].replace(/mm|o\.?c\.?/gi, '').trim();

    // Matches: "rest@200", "rest 200", "rest-200", "r@200", "mid@200"
    const restMatch = tok.match(/^(?:rest|r|mid|balance|bal)\s*[@\-x×:\s]*\s*(\d+(?:\.\d+)?)$/i);
    if (restMatch) {
      const mm = toMm(parseFloat(restMatch[1]));
      if (mm >= 25) restSpacingMm = mm;
      continue;
    }

    // Matches: "3@100", "3-100", "3x100", "3 @ 0.10"
    const zoneMatch = tok.match(/^(\d+)\s*[@\-x×]\s*(\d+(?:\.\d+)?)$/i);
    if (zoneMatch) {
      const count = parseInt(zoneMatch[1], 10);
      const mm = toMm(parseFloat(zoneMatch[2]));
      if (count > 0 && mm >= 25) {
        zones.push({ count, spacingMm: mm });
      }
      continue;
    }

    // Matches trailing bare spacing number like "200" or "@200" -> treat as restSpacingMm
    const bareMatch = tok.match(/^@?\s*(\d+(?:\.\d+)?)$/);
    if (bareMatch && i === tokens.length - 1) {
      const mm = toMm(parseFloat(bareMatch[1]));
      if (mm >= 25) restSpacingMm = mm;
    }
  }

  if (zones.length === 0 && restSpacingMm == null) return null;
  return {
    zones,
    restSpacingMm: restSpacingMm ?? 200,
  };
}

export interface StirrupScheduleStats {
  totalPerMember: number;
  perSpan: number;
  spans: number;
  endTiesPerSpan: number;
  midTiesPerSpan: number;
  bothEnds: boolean;
  isZoned: boolean;
  shortNotation: string;
  detailedBreakdown: string;
}

/**
 * Computes exact stirrup/tie count per column or beam member.
 * Supports both Uniform spacing and arbitrary N-Zone NSCP Seismic spacing
 * (e.g., 1@50, 4@75, 4@100, 4@150, rest@200 O.C.).
 */
export function calcStirrupsPerMember(e: RebarEntry): StirrupScheduleStats {
  const mLen = pos(e.memberLength);
  if (mLen <= 0) {
    return {
      totalPerMember: 0,
      perSpan: 0,
      spans: 1,
      endTiesPerSpan: 0,
      midTiesPerSpan: 0,
      bothEnds: true,
      isZoned: e.stirrupPattern === 'zoned',
      shortNotation: '0 ties',
      detailedBreakdown: '0 ties',
    };
  }

  if (e.stirrupPattern !== 'zoned') {
    const s = Math.max(0.05, pos(e.stirrupSpacing));
    const count = Math.floor(mLen / s + 1e-6) + 1;
    const sMm = Math.round(s * 1000);
    return {
      totalPerMember: count,
      perSpan: count,
      spans: 1,
      endTiesPerSpan: 0,
      midTiesPerSpan: count,
      bothEnds: false,
      isZoned: false,
      shortNotation: `@ ${sMm}mm O.C.`,
      detailedBreakdown: `${count} ties/member (uniform @ ${sMm}mm O.C.)`,
    };
  }

  const spans = Math.max(1, Math.round(pos(e.clearSpansPerMember ?? 1)));
  const spanLenMm = (mLen * 1000) / spans;
  const zones = getResolvedStirrupZones(e);
  const restSpace = Math.max(25, pos(e.stirrupRestSpacingMm ?? 200));
  const bothEnds = e.stirrupBothEnds !== false;

  let perSpan = 0;
  let endTies = 0;
  let midTies = 0;

  if (zones.length === 0) {
    // No confinement zones -> uniform at restSpace
    perSpan = Math.floor(spanLenMm / restSpace + 1e-6) + 1;
    midTies = perSpan;
  } else if (bothEnds) {
    const halfSpan = spanLenMm / 2;
    let posFromEnd = 0;
    let tiesOneEnd = 0;
    let stopped = false;

    for (const z of zones) {
      for (let i = 0; i < z.count; i++) {
        if (posFromEnd + z.spacingMm <= halfSpan + 1e-3) {
          posFromEnd += z.spacingMm;
          tiesOneEnd += 1;
        } else {
          stopped = true;
          break;
        }
      }
      if (stopped) break;
    }

    if (tiesOneEnd === 0) {
      endTies = 1;
      perSpan = 1;
    } else {
      const atExactCenter = Math.abs(halfSpan - posFromEnd) < 1e-2;
      endTies = atExactCenter ? tiesOneEnd * 2 - 1 : tiesOneEnd * 2;
      const remainingMidMm = Math.max(0, spanLenMm - 2 * posFromEnd);
      if (remainingMidMm > 1e-2) {
        const midSpaces = Math.ceil(remainingMidMm / restSpace - 1e-6);
        midTies = Math.max(0, midSpaces - 1);
      }
      perSpan = endTies + midTies;
    }
  } else {
    // One end zoned (e.g., cantilever beam), rest to far end
    const firstEndClearance = zones[0]?.spacingMm ?? 50;
    const maxPos = Math.max(0, spanLenMm - Math.min(50, firstEndClearance));
    let curr = 0;

    for (const z of zones) {
      let stopped = false;
      for (let i = 0; i < z.count; i++) {
        if (curr + z.spacingMm <= maxPos + 1e-3) {
          curr += z.spacingMm;
          endTies += 1;
        } else {
          stopped = true;
          break;
        }
      }
      if (stopped) break;
    }

    const remaining = Math.max(0, maxPos - curr);
    if (remaining > 1e-2) {
      midTies = Math.ceil(remaining / restSpace - 1e-6);
    }
    perSpan = Math.max(1, endTies + midTies);
  }

  const totalPerMember = perSpan * spans;
  const baseNotation = formatStirrupNotation(zones, restSpace);
  const shortNotation = `${baseNotation}${bothEnds ? ' (both ends)' : ' (1 end)'}`;
  const spanSuffix = spans > 1 ? ` × ${spans} clear spans = ${totalPerMember}/member` : '';
  const detailedBreakdown = `${perSpan} ties/span [${shortNotation} → ${midTies} mid]${spanSuffix}`;

  return {
    totalPerMember,
    perSpan,
    spans,
    endTiesPerSpan: endTies,
    midTiesPerSpan: midTies,
    bothEnds,
    isZoned: true,
    shortNotation,
    detailedBreakdown,
  };
}

export interface ClosedTieGeometry {
  cutLengthM: number;
  grossOuterM: number;
  bendDeductionM: number;
  pinDiameterMm: number;
  seismicHookExtMm: number;
  bendNote: string;
}

/**
 * NSCP 2015 Table 425.3.2 exact closed rectangular seismic stirrup/tie geometry.
 * Pin diameter D_pin = 4d (for 10mm–16mm stirrups/ties) or 6d (for 20mm–25mm).
 * Two 135° seismic hook straight extensions = max(6d, 75mm) each.
 * Centerline length accounts for 3× 90° bends + 2× 135° bends around mandrel R = D_pin/2.
 */
export function calcClosedTieGeometry(
  outerWidthM: number,
  outerDepthM: number,
  barSizeMm: number,
  applyBendDeduction = true
): ClosedTieGeometry {
  const A = pos(outerWidthM);
  const B = pos(outerDepthM);
  const d = barSizeMm / 1000;
  const pinMult = barSizeMm >= 20 ? 6 : 4;
  const pinDiameterMm = pinMult * barSizeMm;
  const R = (pinMult / 2) * d;
  const Rc = R + 0.5 * d;
  const tangent = R + d;
  const hookExtM = Math.max(6 * d, 0.075);
  const seismicHookExtMm = Math.round(hookExtM * 1000);

  // Gross outer-leg sum + 2 seismic hook tails + corner turn (field approximation without bend deduction)
  const grossOuterM = r3(2 * (A + B) + 2 * hookExtM + 4 * d);

  // Exact centerline arc length (R = D_pin/2, Rc = R + 0.5d, tangent = R + d):
  // 4 straight legs = 2(A - 2*tangent) + 2(B - 2*tangent) = 2(A+B) - 8*tangent
  // 3 × 90° arcs = 3 * (pi/2) * Rc
  // 2 × 135° arcs = 2 * (3pi/4) * Rc
  // 2 × straight seismic hook extensions = 2 * max(6d, 0.075)
  const centerlineM = r3(
    Math.max(
      0.1,
      2 * (A + B) - 8 * tangent + 3 * (Math.PI / 2) * Rc + 2 * ((3 * Math.PI) / 4) * Rc + 2 * hookExtM
    )
  );

  const bendDeductionM = r3(Math.max(0, grossOuterM - centerlineM));
  const cutLengthM = applyBendDeduction ? centerlineM : grossOuterM;

  const bendNote = applyBendDeduction
    ? `2×(${A}+${B}m) outer, 3×90° + 2×135° seismic bends (Pin Ø${pinDiameterMm}mm, 2×${seismicHookExtMm}mm ext., −${Math.round(bendDeductionM * 1000)}mm bend ded.)`
    : `2×(${A}+${B}m) outer + 2×${seismicHookExtMm}mm 135° seismic hooks (gross outer, no bend ded.)`;

  return {
    cutLengthM,
    grossOuterM,
    bendDeductionM,
    pinDiameterMm,
    seismicHookExtMm,
    bendNote,
  };
}

export interface Hook90Geometry {
  additionPerHookM: number;
  grossAdditionM: number;
  bendDeductionPerHookM: number;
  pinDiameterMm: number;
  straightExtMm: number;
}

/**
 * NSCP 2015 Table 425.3.1 Standard 90° End Hook geometry.
 * Pin diameter D_pin = 6d (<=25mm) or 8d (28–32mm). Straight extension = 12d.
 * Net centerline addition beyond outer face of straight run = 13.50d (6d pin) or 14.07d (8d pin).
 */
export function calc90HookGeometry(
  barSizeMm: number,
  applyBendDeduction = true
): Hook90Geometry {
  const d = barSizeMm / 1000;
  const pinMult = barSizeMm >= 28 ? 8 : 6;
  const pinDiameterMm = pinMult * barSizeMm;
  const R = (pinMult / 2) * d;
  const Rc = R + 0.5 * d;
  const straightExt = 12 * d;

  // Gross outer hook leg beyond straight run end: (R + d) + 12d = 16d (6d pin) or 17d (8d pin)
  const grossAdditionM = r3(Math.max(0.15, R + d + straightExt));
  // Centerline addition: -(R + d) tangent + (pi/2)*Rc arc + 12d straight
  const centerlineAdditionM = r3(Math.max(0.15, -(R + d) + (Math.PI / 2) * Rc + straightExt));
  const bendDeductionPerHookM = r3(Math.max(0, grossAdditionM - centerlineAdditionM));

  return {
    additionPerHookM: applyBendDeduction ? centerlineAdditionM : grossAdditionM,
    grossAdditionM,
    bendDeductionPerHookM,
    pinDiameterMm,
    straightExtMm: Math.round(straightExt * 1000),
  };
}

export const BAR_BEND_SHAPE_LABELS: Record<BarBendShape, string> = {
  straight: 'Straight Bar (0 bends)',
  l_hook_90: 'L-Bar (1× 90° std hook)',
  u_hook_90: 'U-Bar / Footing (2× 90° hooks)',
  cranked_45: 'Cranked / Bent-Up (2× 45° bends)',
  closed_tie_135: 'Closed Seismic Tie (3×90° + 2×135°)',
  crosstie_90_135: 'Seismic Crosstie (1×90° + 1×135°)',
};

/**
 * Computes exact cut length + bend note for custom manual bar shapes.
 */
export function calcManualShapeGeometry(params: {
  shape: BarBendShape;
  dimAM: number;
  dimBM?: number;
  barSizeMm: number;
  applyBendDeduction: boolean;
}): { cutLengthM: number; detailNote: string } {
  const { shape, dimAM, dimBM = 0.25, barSizeMm, applyBendDeduction } = params;
  const L = pos(dimAM);
  const d = barSizeMm / 1000;
  const hook90 = calc90HookGeometry(barSizeMm, applyBendDeduction);

  switch (shape) {
    case 'straight':
      return {
        cutLengthM: r3(L),
        detailNote: `Straight bar (${L}m, 0 bends)`,
      };
    case 'l_hook_90': {
      const cut = r3(L + hook90.additionPerHookM);
      return {
        cutLengthM: cut,
        detailNote: `${L}m + 1× 90° hook (${hook90.additionPerHookM}m, Pin Ø${hook90.pinDiameterMm}mm${applyBendDeduction ? `, −${Math.round(hook90.bendDeductionPerHookM * 1000)}mm bend ded.` : ''})`,
      };
    }
    case 'u_hook_90': {
      const cut = r3(L + 2 * hook90.additionPerHookM);
      return {
        cutLengthM: cut,
        detailNote: `${L}m + 2× 90° hooks (${r3(2 * hook90.additionPerHookM)}m, Pin Ø${hook90.pinDiameterMm}mm${applyBendDeduction ? `, −${Math.round(2 * hook90.bendDeductionPerHookM * 1000)}mm bend ded.` : ''})`,
      };
    }
    case 'cranked_45': {
      // Standard 45° cranked bar: 2× 45° bends -> 1d bend deduction each (= 2d total)
      const ded = applyBendDeduction ? 2 * d : 0;
      const cut = r3(Math.max(0.1, L - ded));
      return {
        cutLengthM: cut,
        detailNote: `Cranked bar (${L}m outer, 2× 45° bends${applyBendDeduction ? `, −${Math.round(ded * 1000)}mm bend ded.` : ''})`,
      };
    }
    case 'closed_tie_135': {
      const tie = calcClosedTieGeometry(L, pos(dimBM) || L, barSizeMm, applyBendDeduction);
      return {
        cutLengthM: tie.cutLengthM,
        detailNote: tie.bendNote,
      };
    }
    case 'crosstie_90_135': {
      // NSCP 2015 Table 425.3.2 seismic crosstie: 1× 90° hook + 1× 135° hook (ext = max(6d, 75mm)), D_pin = 4d (≤16mm) or 6d (≥20mm)
      const ext = Math.max(6 * d, 0.075);
      const pinMult = barSizeMm >= 20 ? 6 : 4;
      const pinDiameterMm = pinMult * barSizeMm;
      const R = (pinMult / 2) * d;
      const Rc = R + 0.5 * d;
      const gross = r3(L + 2 * ext + 4 * d);
      const centerline = r3(
        Math.max(0.1, L - 2 * (R + d) + (Math.PI / 2) * Rc + ((3 * Math.PI) / 4) * Rc + 2 * ext)
      );
      const cut = applyBendDeduction ? centerline : gross;
      return {
        cutLengthM: cut,
        detailNote: `Seismic crosstie ${L}m core + 90° & 135° hooks (Pin Ø${pinDiameterMm}mm, 2×${Math.round(ext * 1000)}mm ext.${applyBendDeduction ? ', centerline bend calc' : ''})`,
      };
    }
  }
}

export interface NscpComplianceCheck {
  mark: string;
  severity: 'warn' | 'info';
  section: string;
  message: string;
}

/**
 * Checks a Column/Beam rebar schedule entry against NSCP 2015 7th Ed. Vol. 1
 * Sections 418.6.4 (SMF Beams), 418.7.5 (SMF Columns), and 425.7.2 (Ties).
 */
export function checkRebarEntryNscpCompliance(e: RebarEntry): NscpComplianceCheck[] {
  if (resolveRebarModeForElement(e.elementType) !== 'column_beam') return [];
  const checks: NscpComplianceCheck[] = [];
  const mark = e.mark || 'M1';
  const spans = Math.max(1, Math.round(pos(e.clearSpansPerMember ?? 1)));
  const spanLenMm = (pos(e.memberLength) * 1000) / spans;

  // Use explicit grossWidth/grossDepth when provided, else derive from core + 2×clearCover
  const coverMm = e.clearCoverMm ?? 40;
  const approxGrossWmm = Math.round(
    e.grossWidth != null ? pos(e.grossWidth) * 1000 : pos(e.coreWidth) * 1000 + 2 * coverMm
  );
  const approxGrossDmm = Math.round(
    e.grossDepth != null ? pos(e.grossDepth) * 1000 : pos(e.coreDepth) * 1000 + 2 * coverMm
  );
  const minDimMm = Math.min(approxGrossWmm, approxGrossDmm);
  const maxDimMm = Math.max(approxGrossWmm, approxGrossDmm);

  const isZoned = e.stirrupPattern === 'zoned';
  const zones = isZoned ? getResolvedStirrupZones(e) : [];
  const firstOffset = zones[0]?.spacingMm ?? 50;
  // Confinement spacing: if zone 0 is just a 1-tie start offset (count===1), zone 1 is main confinement spacing
  const primaryConfZone =
    zones.length >= 2 && zones[0].count === 1 ? zones[1] : zones[0];
  const endSpaceMm = isZoned
    ? Math.max(25, primaryConfZone?.spacingMm ?? (e.stirrupRestSpacingMm ?? 200))
    : Math.round(pos(e.stirrupSpacing) * 1000);
  const midSpaceMm = isZoned
    ? Math.max(25, pos(e.stirrupRestSpacingMm ?? 200))
    : Math.round(pos(e.stirrupSpacing) * 1000);

  if (isZoned && zones.length > 0 && firstOffset > 50) {
    checks.push({
      mark,
      severity: 'warn',
      section: 'NSCP 418.6.4.4',
      message: `${mark}: 1st hoop offset (${firstOffset}mm) exceeds 50mm max from joint face.`,
    });
  }

  if (e.elementType === 'column') {
    // NSCP 418.7.2.1(a): SMF column min dimension 300mm
    if (minDimMm > 80 && minDimMm < 300) {
      checks.push({
        mark,
        severity: 'info',
        section: 'NSCP 418.7.2.1',
        message: `${mark}: Est. column width (~${minDimMm}mm w/ ${coverMm}mm cover) is < 300mm SMF minimum (OK only for non-SMF / ordinary frames).`,
      });
    }

    // NSCP 418.7.5.1: Confinement length lo >= max(h, clearSpan/6, 450mm)
    const reqLoMm = Math.round(Math.max(maxDimMm, spanLenMm / 6, 450));
    if (isZoned && zones.length > 0) {
      const totalZoneLenMm = zones.reduce((s, z) => s + z.count * z.spacingMm, 0);
      if (totalZoneLenMm < reqLoMm) {
        checks.push({
          mark,
          severity: 'warn',
          section: 'NSCP 418.7.5.1',
          message: `${mark}: End confinement length (${totalZoneLenMm}mm) < required lo = ${reqLoMm}mm [max(h, L/6, 450mm)].`,
        });
      }
    }

    // NSCP 418.7.5.3: Max spacing inside lo = min(b_min/4, 6*db, 150mm)
    const maxEndSmf = Math.min(Math.floor(minDimMm / 4), 6 * e.barSizeMm, 150);
    if (maxEndSmf > 0 && endSpaceMm > maxEndSmf) {
      checks.push({
        mark,
        severity: 'info',
        section: 'NSCP 418.7.5.3',
        message: `${mark}: Zone 1 tie spacing (${endSpaceMm}mm) exceeds SMF lo limit ${maxEndSmf}mm [min(b/4, 6db=${6 * e.barSizeMm}mm, 150mm)].`,
      });
    }

    // NSCP 418.7.5.5 (SMF mid-height) vs 425.7.2.1b (Ordinary tied column)
    const maxMidSmf = Math.min(6 * e.barSizeMm, 150);
    const maxMidOrd = Math.min(16 * e.barSizeMm, 48 * e.stirrupSizeMm, minDimMm);
    if (midSpaceMm > maxMidOrd) {
      checks.push({
        mark,
        severity: 'warn',
        section: 'NSCP 425.7.2.1b',
        message: `${mark}: Mid-height tie spacing (${midSpaceMm}mm) exceeds ordinary tied-column max ${maxMidOrd}mm [min(16db, 48dtie, b_min)].`,
      });
    } else if (midSpaceMm > maxMidSmf) {
      checks.push({
        mark,
        severity: 'info',
        section: 'NSCP 418.7.5.5',
        message: `${mark}: Mid-height spacing (${midSpaceMm}mm) meets Ordinary Column max (${maxMidOrd}mm), but for Seismic Zone 4 SMF columns NSCP 418.7.5.5 limits mid-height spacing to ≤ ${maxMidSmf}mm [min(6db, 150mm)].`,
      });
    }
  } else if (e.elementType === 'beam') {
    // NSCP 418.6.4.1 & 418.6.4.4: 2h end zone; max spacing min(d/4, 6*db, 150mm)
    const approxEffD = Math.max(150, approxGrossDmm - 60);
    const maxEndBeam = Math.min(Math.floor(approxEffD / 4), 6 * e.barSizeMm, 150);
    const maxMidBeam = Math.floor(approxEffD / 2);
    if (endSpaceMm > maxEndBeam) {
      checks.push({
        mark,
        severity: 'info',
        section: 'NSCP 418.6.4.4',
        message: `${mark}: Beam end hoop spacing (${endSpaceMm}mm) exceeds SMF 2h limit ~${maxEndBeam}mm [min(d/4, 6db=${6 * e.barSizeMm}mm, 150mm)].`,
      });
    }
    if (midSpaceMm > maxMidBeam) {
      checks.push({
        mark,
        severity: 'warn',
        section: 'NSCP 418.6.4.6',
        message: `${mark}: Beam mid-span stirrup spacing (${midSpaceMm}mm) exceeds d/2 (~${maxMidBeam}mm).`,
      });
    }
  }

  return checks;
}

// ============================================================
// NSCP 2015 ONE-WAY vs. TWO-WAY SLAB CLASSIFICATION & DETAILING
// ============================================================

export interface SlabClassification {
  /** Auto-detected behavior from NSCP 2015 aspect ratio L_long / L_short >= 2.0 */
  detectedBehavior: SlabBehaviorType;
  /** Effective behavior after applying optional manual override */
  behavior: SlabBehaviorType;
  mode: SlabTypeMode;
  isOverridden: boolean;
  longSpanM: number;
  shortSpanM: number;
  /** L_long / L_short (>= 2.0 -> One-Way; < 2.0 -> Two-Way) */
  aspectRatio: number;
  /** Classic NSCP/ACI ratio m = S / L (<= 0.50 -> One-Way; > 0.50 -> Two-Way) */
  mRatio: number;
  /** Which entered dimension is the short (main flexural) span */
  shortAxis: 'width' | 'length';
  /** Practical NSCP 2015 min slab thickness guidance (mm) for deflection control */
  minThicknessMm: number;
  /** Short concise label e.g. "One-Way Slab" or "Two-Way Slab" */
  label: string;
  /** Engineering explanation of load path and bar orientation */
  summary: string;
}

/**
 * Classifies a rectangular concrete slab panel per NSCP 2015 / ACI 318:
 *  - L_long / L_short >= 2.0 (m = S/L <= 0.50) -> One-Way Slab (main bars along short span)
 *  - L_long / L_short <  2.0 (m = S/L >  0.50) -> Two-Way Slab (main bars along both spans)
 * Also computes a practical NSCP minimum thickness reference:
 *  - One-Way (one-end continuous typical): max(100mm, L_short / 24)
 *  - Two-Way (beam-supported interior/edge): max(100mm, Perimeter / 180)
 */
export function classifySlabBehavior(
  lengthM: number,
  widthM: number,
  mode: SlabTypeMode = 'auto'
): SlabClassification {
  const L = pos(lengthM);
  const W = pos(widthM);
  const shortAxis: 'width' | 'length' = W <= L ? 'width' : 'length';
  const longSpanM = Math.max(L, W);
  const shortSpanM = Math.min(L, W);

  const aspectRatio =
    shortSpanM > 0 ? Math.round((longSpanM / shortSpanM) * 100) / 100 : 0;
  const mRatio =
    longSpanM > 0 ? Math.round((shortSpanM / longSpanM) * 100) / 100 : 0;

  const detectedBehavior: SlabBehaviorType =
    aspectRatio >= 2.0 ? 'one_way' : 'two_way';
  const behavior: SlabBehaviorType =
    mode === 'one_way' || mode === 'two_way' ? mode : detectedBehavior;
  const isOverridden = mode !== 'auto' && behavior !== detectedBehavior;

  const perimeterMm = 2 * (L + W) * 1000;
  const rawMinThickMm =
    behavior === 'one_way'
      ? Math.ceil((shortSpanM * 1000) / 24 / 5) * 5
      : Math.ceil(perimeterMm / 180 / 5) * 5;
  const minThicknessMm = shortSpanM > 0 ? Math.max(100, rawMinThickMm) : 100;

  const label = behavior === 'one_way' ? 'One-Way Slab' : 'Two-Way Slab';
  const shortDirDesc =
    shortAxis === 'width'
      ? `Width (${W}m)`
      : `Length (${L}m)`;

  const summary =
    behavior === 'one_way'
      ? `Main flexural bars span short direction (${shortDirDesc}); long-direction bars act as temperature/shrinkage steel.`
      : `Bending in both directions (L/S = ${aspectRatio.toFixed(2)} < 2.0); flexural bars carry load across both ${shortSpanM}m and ${longSpanM}m spans.`;

  return {
    detectedBehavior,
    behavior,
    mode,
    isOverridden,
    longSpanM,
    shortSpanM,
    aspectRatio,
    mRatio,
    shortAxis,
    minThicknessMm,
    label,
    summary,
  };
}

export interface SlabBarDemandGroup {
  key: string;
  elementLabel: string;
  barSizeMm: number;
  /** Straight bar length before optional end hooks (m) */
  barLengthM: number;
  /** Total count of straight/cut bar runs across all panel counts */
  qtyRuns: number;
  /** Number of 90° standard end hooks to add when includeEndHooks is enabled (2 for continuous full span, 1 for support top-cut bars) */
  hookEnds: 0 | 1 | 2;
  /** Whether long runs > stock length should stagger splices */
  allowStagger: boolean;
  detailNote: string;
  spliceZoneNote: string;
}

export interface SlabRebarDetailingResult {
  classification: SlabClassification;
  detailing: SlabDetailingStyle;
  mainBarSizeMm: number;
  secondaryBarSizeMm: number;
  shortSpacingM: number;
  longSpacingM: number;
  cutoffRatio: 0.25 | 0.33;
  groups: SlabBarDemandGroup[];
  byBarSizeMetersRaw: Record<number, number>;
  detailSummary: string;
}

/**
 * Computes exact slab / footing / wall mesh bar groups for both the takeoff calculator
 * and the 1D Cutting List optimizer.
 *
 * Backwards-compatible guarantee:
 *  - For footings/walls or legacy slab entries (`slabDetailing` unset / `'full_mat'` and
 *    `secondaryBarSizeMm` unset), emits the exact same bar counts and lengths as before.
 *  - For slabs with `slabDetailing === 'cut_top_bars'`, models full bottom continuous mesh
 *    plus negative-moment top cut bars over supports (`L/4` or `L/3`), differentiating
 *    One-Way (top negative bars along short span + top edge support tie bars) vs.
 *    Two-Way (top negative bars along all 4 beam-supported edges).
 */
export function calcSlabRebarDetailing(e: RebarEntry): SlabRebarDetailingResult {
  const L = pos(e.length);
  const W = pos(e.width);
  const sX = Math.max(0.05, pos(e.spacingX));
  const sY = Math.max(0.05, pos(e.spacingY));
  const mCount = Math.max(1, Math.round(pos(e.memberCount ?? 1)));
  const isSlab = e.elementType === 'slab';

  const classification = classifySlabBehavior(L, W, isSlab ? e.slabTypeMode ?? 'auto' : 'auto');
  const detailing: SlabDetailingStyle =
    isSlab && e.slabDetailing === 'cut_top_bars' ? 'cut_top_bars' : 'full_mat';
  const cutoffRatio: 0.25 | 0.33 = e.topBarCutoffRatio === 0.33 ? 0.33 : 0.25;
  const cutoffLabel = cutoffRatio === 0.33 ? 'L/3' : 'L/4';

  const mainBarSizeMm = e.barSizeMm;
  const secondaryBarSizeMm =
    isSlab && e.secondaryBarSizeMm ? e.secondaryBarSizeMm : e.barSizeMm;

  // Axis mapping consistent with existing convention:
  //  - Bars of length L (along L) are distributed across W at spacing sY
  //  - Bars of length W (along W) are distributed across L at spacing sX
  const shortIsW = classification.shortAxis === 'width';
  const shortSpan = shortIsW ? W : L;
  const longSpan = shortIsW ? L : W;
  const shortSpacingM = shortIsW ? sX : sY;
  const longSpacingM = shortIsW ? sY : sX;

  const shortBarsPerLayer = longSpan > 0 && shortSpan > 0 ? Math.floor(longSpan / shortSpacingM) + 1 : 0;
  const longBarsPerLayer = shortSpan > 0 && longSpan > 0 ? Math.floor(shortSpan / longSpacingM) + 1 : 0;

  const prefixLabel =
    e.elementType === 'footing' ? 'Footing' : e.elementType === 'wall' ? 'RC Wall' : 'Slab';
  const cntNote = mCount > 1 ? ` × ${mCount} units` : '';
  const groups: SlabBarDemandGroup[] = [];

  if (detailing === 'full_mat') {
    const layers = e.layers === 2 ? 2 : 1;
    const matLabel = layers === 2 ? '2 mats' : '1 mat';

    // Long direction bars
    if (longSpan > 0 && longBarsPerLayer > 0) {
      const longRoleLabel =
        isSlab && classification.behavior === 'one_way'
          ? 'Slab Temp Bars (Long Dir)'
          : `${prefixLabel} Bars (Long Dir)`;
      groups.push({
        key: 'meshLong',
        elementLabel: longRoleLabel,
        barSizeMm: secondaryBarSizeMm,
        barLengthM: r3(longSpan),
        qtyRuns: longBarsPerLayer * layers * mCount,
        hookEnds: e.elementType === 'footing' || isSlab ? 2 : 0,
        allowStagger: true,
        detailNote: `${longSpan}m × ${matLabel} @ ${longSpacingM}m O.C.${cntNote}`,
        spliceZoneNote: 'Top bars splice at mid-span; bottom bars splice over beams/supports',
      });
    }

    // Short direction bars
    if (shortSpan > 0 && shortBarsPerLayer > 0) {
      const shortRoleLabel =
        isSlab && classification.behavior === 'one_way'
          ? 'Slab Main Bars (Short Dir)'
          : `${prefixLabel} Bars (Short Dir)`;
      groups.push({
        key: 'meshShort',
        elementLabel: shortRoleLabel,
        barSizeMm: mainBarSizeMm,
        barLengthM: r3(shortSpan),
        qtyRuns: shortBarsPerLayer * layers * mCount,
        hookEnds: e.elementType === 'footing' || isSlab ? 2 : 0,
        allowStagger: true,
        detailNote: `${shortSpan}m × ${matLabel} @ ${shortSpacingM}m O.C.${cntNote}`,
        spliceZoneNote: 'Top bars splice at mid-span; bottom bars splice over beams/supports',
      });
    }
  } else {
    // --- Standard PH Suspended Slab: Bottom Full Mat + Top Negative Cut Bars over Supports ---
    const isOneWay = classification.behavior === 'one_way';

    // 1. Bottom continuous bars — Short Span (Main Flexural)
    if (shortSpan > 0 && shortBarsPerLayer > 0) {
      groups.push({
        key: 'botShort',
        elementLabel: isOneWay ? 'Slab Bot Main Bars (Short Dir)' : 'Slab Bot Bars (Short Dir)',
        barSizeMm: mainBarSizeMm,
        barLengthM: r3(shortSpan),
        qtyRuns: shortBarsPerLayer * mCount,
        hookEnds: 2,
        allowStagger: true,
        detailNote: `${shortSpan}m bottom continuous @ ${shortSpacingM}m O.C.${cntNote}`,
        spliceZoneNote: 'Bottom continuous bars splice over beam supports',
      });
    }

    // 2. Bottom continuous bars — Long Span (Temp for One-Way, Main for Two-Way)
    if (longSpan > 0 && longBarsPerLayer > 0) {
      groups.push({
        key: 'botLong',
        elementLabel: isOneWay ? 'Slab Bot Temp Bars (Long Dir)' : 'Slab Bot Bars (Long Dir)',
        barSizeMm: secondaryBarSizeMm,
        barLengthM: r3(longSpan),
        qtyRuns: longBarsPerLayer * mCount,
        hookEnds: 2,
        allowStagger: true,
        detailNote: `${longSpan}m bottom continuous @ ${longSpacingM}m O.C.${cntNote}`,
        spliceZoneNote: 'Bottom continuous bars splice over beam supports',
      });
    }

    // 3. Top Negative-Moment Cut Bars along Short Span (both beam-supported ends @ L/4 or L/3)
    const shortTopCutLen = r3(shortSpan * cutoffRatio);
    if (shortTopCutLen > 0 && shortBarsPerLayer > 0) {
      groups.push({
        key: 'topNegShort',
        elementLabel: 'Slab Top Negative Bars (Short Dir)',
        barSizeMm: mainBarSizeMm,
        barLengthM: shortTopCutLen,
        qtyRuns: shortBarsPerLayer * 2 * mCount,
        hookEnds: 1, // 1 hooked anchorage at outer beam edge
        allowStagger: false,
        detailNote: `${cutoffLabel} (${shortTopCutLen}m) × 2 support edges @ ${shortSpacingM}m O.C.${cntNote}`,
        spliceZoneNote: 'Top negative reinforcement over long-edge beam supports',
      });
    }

    if (isOneWay) {
      // 4a. One-Way Slab: Top temperature/support tie bars under the two top negative strips
      const tiesPerStrip =
        shortTopCutLen > 0 ? Math.max(2, Math.floor(shortTopCutLen / longSpacingM) + 1) : 0;
      if (longSpan > 0 && tiesPerStrip > 0) {
        groups.push({
          key: 'topTieLong',
          elementLabel: 'Slab Top Support Tie Bars (Long Dir)',
          barSizeMm: secondaryBarSizeMm,
          barLengthM: r3(longSpan),
          qtyRuns: tiesPerStrip * 2 * mCount,
          hookEnds: 0,
          allowStagger: true,
          detailNote: `${tiesPerStrip} tie bars/strip × 2 edges (${longSpan}m) @ ${longSpacingM}m O.C.${cntNote}`,
          spliceZoneNote: 'Distribution/tie bars supporting top negative cut bars along beam edges',
        });
      }
    } else {
      // 4b. Two-Way Slab: Top negative-moment cut bars along Long Span (both short-edge beam supports)
      const longTopCutLen = r3(longSpan * cutoffRatio);
      if (longTopCutLen > 0 && longBarsPerLayer > 0) {
        groups.push({
          key: 'topNegLong',
          elementLabel: 'Slab Top Negative Bars (Long Dir)',
          barSizeMm: secondaryBarSizeMm,
          barLengthM: longTopCutLen,
          qtyRuns: longBarsPerLayer * 2 * mCount,
          hookEnds: 1,
          allowStagger: false,
          detailNote: `${cutoffLabel} (${longTopCutLen}m) × 2 support edges @ ${longSpacingM}m O.C.${cntNote}`,
          spliceZoneNote: 'Top negative reinforcement over short-edge beam supports',
        });
      }
    }
  }

  const byBarSizeMetersRaw: Record<number, number> = {};
  for (const g of groups) {
    const m = g.barLengthM * g.qtyRuns;
    if (m > 0) {
      byBarSizeMetersRaw[g.barSizeMm] = (byBarSizeMetersRaw[g.barSizeMm] ?? 0) + m;
    }
  }

  const cntTag = mCount > 1 ? ` × ${mCount}` : '';
  const sizeTag =
    secondaryBarSizeMm !== mainBarSizeMm
      ? `${mainBarSizeMm}mm/${secondaryBarSizeMm}mm`
      : `${mainBarSizeMm}mm`;

  let detailSummary: string;
  if (isSlab) {
    const wayTag = classification.behavior === 'one_way' ? '1-Way' : '2-Way';
    const styleTag =
      detailing === 'cut_top_bars'
        ? `Bot+Top ${cutoffLabel}`
        : e.layers === 2
          ? '2-mat'
          : '1-mat';
    detailSummary = `${wayTag} (L/S ${classification.aspectRatio.toFixed(2)}) • ${sizeTag} @ ${shortSpacingM}/${longSpacingM}m (${styleTag})${cntTag}`;
  } else {
    detailSummary = `${mainBarSizeMm}mm @ ${sX}×${sY}m (${e.layers === 2 ? '2-mat' : '1-mat'})${cntTag}`;
  }

  return {
    classification,
    detailing,
    mainBarSizeMm,
    secondaryBarSizeMm,
    shortSpacingM,
    longSpacingM,
    cutoffRatio,
    groups,
    byBarSizeMetersRaw,
    detailSummary,
  };
}

// ============================================================
// CONTINUOUS WALL FOOTING (STRIP FOOTING) REBAR DETAILING
// ============================================================

export interface WallFootingRebarDetailingResult {
  continuousLengthM: number;
  footingWidthM: number;
  clearCoverMm: number;
  longBarSizeMm: number;
  longBarsPerLayer: number;
  transBarSizeMm: number;
  transSpacingM: number;
  transverseCutLengthM: number;
  transverseCountPerLayer: number;
  layers: 1 | 2;
  runCount: number;
  groups: SlabBarDemandGroup[];
  byBarSizeMetersRaw: Record<number, number>;
  detailSummary: string;
}

/**
 * Computes exact PH continuous wall footing (strip footing) rebar detailing:
 *  - Continuous longitudinal bars along the full wall run L (e.g., 3-Ø12mm continuous)
 *  - Straight transverse (cross) bars cut to (W - 2 × cover) spaced @ O.C. along L (e.g., Ø10mm @ 200mm O.C.)
 *  - NSCP Table 420.6.1.3.1 default 75mm clear earth cover on both sides.
 */
export function calcWallFootingRebarDetailing(
  e: RebarEntry
): WallFootingRebarDetailingResult {
  const L = pos(e.length);
  const W = pos(e.width);
  const coverMm =
    e.clearCoverMm != null && Number.isFinite(e.clearCoverMm) && e.clearCoverMm > 0
      ? Math.round(e.clearCoverMm)
      : 75;
  const layers: 1 | 2 = e.layers === 2 ? 2 : 1;
  const runCount = Math.max(1, Math.round(pos(e.memberCount ?? 1)));
  const longBarSizeMm = e.barSizeMm;
  const transBarSizeMm = e.secondaryBarSizeMm ?? e.barSizeMm;
  const longBarsPerLayer = Math.max(2, Math.round(pos(e.mainBarCount) || 3));
  const transSpacingM = Math.max(0.05, pos(e.spacingX) || 0.2);
  const transverseCutLengthM =
    W > 0 ? r3(Math.max(0.15, W - (2 * coverMm) / 1000)) : 0;
  const transverseCountPerLayer =
    L > 0 && transverseCutLengthM > 0 ? Math.floor(L / transSpacingM) + 1 : 0;

  const cntNote = runCount > 1 ? ` × ${runCount} runs` : '';
  const layerNote = layers === 2 ? 'top & bot layers' : 'bottom layer';
  const groups: SlabBarDemandGroup[] = [];

  if (L > 0 && longBarsPerLayer > 0) {
    groups.push({
      key: 'wfLong',
      elementLabel: 'Wall Footing Continuous Longitudinal',
      barSizeMm: longBarSizeMm,
      barLengthM: r3(L),
      qtyRuns: longBarsPerLayer * layers * runCount,
      hookEnds: 0,
      allowStagger: true,
      detailNote: `${longBarsPerLayer}–Ø${longBarSizeMm}mm cont. × ${L}m (${layerNote})${cntNote}`,
      spliceZoneNote:
        'Continuous wall footing — stagger Class B lap splices and extend min ld around wall corners/intersections',
    });
  }

  if (transverseCutLengthM > 0 && transverseCountPerLayer > 0) {
    groups.push({
      key: 'wfTrans',
      elementLabel: 'Wall Footing Transverse Bars',
      barSizeMm: transBarSizeMm,
      barLengthM: transverseCutLengthM,
      qtyRuns: transverseCountPerLayer * layers * runCount,
      hookEnds: 0,
      allowStagger: false,
      detailNote: `${transverseCountPerLayer} pcs × ${transverseCutLengthM}m (${W}m − ${2 * coverMm}mm cov) @ ${Math.round(transSpacingM * 1000)}mm O.C.${layers === 2 ? ' × 2 layers' : ''}${cntNote}`,
      spliceZoneNote: `Straight transverse bars across strip footing width (${coverMm}mm clear cover each side)`,
    });
  }

  const byBarSizeMetersRaw: Record<number, number> = {};
  for (const g of groups) {
    const m = g.barLengthM * g.qtyRuns;
    if (m > 0) {
      byBarSizeMetersRaw[g.barSizeMm] = (byBarSizeMetersRaw[g.barSizeMm] ?? 0) + m;
    }
  }

  const cntTag = runCount > 1 ? ` × ${runCount}` : '';
  const detailSummary = `Cont. ${L}×${W}m • ${longBarsPerLayer}–Ø${longBarSizeMm}mm long. + Ø${transBarSizeMm}mm @ ${Math.round(transSpacingM * 1000)}mm trans.${layers === 2 ? ' (2-layer)' : ''}${cntTag}`;

  return {
    continuousLengthM: L,
    footingWidthM: W,
    clearCoverMm: coverMm,
    longBarSizeMm,
    longBarsPerLayer,
    transBarSizeMm,
    transSpacingM,
    transverseCutLengthM,
    transverseCountPerLayer,
    layers,
    runCount,
    groups,
    byBarSizeMetersRaw,
    detailSummary,
  };
}
