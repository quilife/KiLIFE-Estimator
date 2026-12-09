import type {
  AnyTradeInputs,
  EquipmentLine,
  LaborLine,
  MarkBreakdownLine,
  MaterialLine,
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
  TakeoffResult,
} from '../types/estimator';
import {
  type CalcContext,
  ceilClean,
  finalizeTakeoff,
  formatMarksSummary,
  makeEquipment,
  makeLabor,
  makeMaterial,
  pos,
  r2,
} from './calcHelpers';

export const ROAD_EARTHWORK_LABELS: Record<
  RoadEarthworkType,
  { code: string; title: string; unit: 'm²' | 'm³'; short: string }
> = {
  clearing_grubbing: {
    code: 'Item 100(1)',
    title: 'Clearing and Grubbing',
    unit: 'm²',
    short: 'Clearing & Grubbing',
  },
  removal_pavement: {
    code: 'Item 101(3)b',
    title: 'Removal of Actual Structures / Existing Pavement',
    unit: 'm²',
    short: 'Pavement Removal',
  },
  surplus_excavation: {
    code: 'Item 102(2)',
    title: 'Surplus Common Excavation (Roadway Cut)',
    unit: 'm³',
    short: 'Roadway Cut',
  },
  embankment: {
    code: 'Item 104(1)a',
    title: 'Embankment from Roadway Excavation / Borrow',
    unit: 'm³',
    short: 'Embankment',
  },
  subgrade_prep: {
    code: 'Item 105(1)a',
    title: 'Subgrade Preparation (Common Material)',
    unit: 'm²',
    short: 'Subgrade Prep',
  },
};

export const ROAD_BASE_LABELS: Record<
  RoadBaseCourseType,
  { code: string; title: string; short: string; priceId: string }
> = {
  item_200_subbase: {
    code: 'Item 200(1)',
    title: 'Aggregate Subbase Course',
    short: 'Aggregate Subbase',
    priceId: 'road_subbase_agg_m3',
  },
  item_201_base: {
    code: 'Item 201(1)',
    title: 'Aggregate Base Course',
    short: 'Aggregate Base',
    priceId: 'road_base_agg_m3',
  },
};

export const ROAD_DRAINAGE_LABELS: Record<
  RoadDrainageType,
  { code: string; title: string; short: string; unit: 'l.m.' | 'm³' }
> = {
  rcpc_500: {
    code: 'Item 500(1)',
    title: 'Pipe Culverts (RCPC Class IV)',
    short: 'RCPC Culvert',
    unit: 'l.m.',
  },
  grouted_riprap_505: {
    code: 'Item 505(2)a',
    title: 'Grouted Riprap (Class A)',
    short: 'Grouted Riprap',
    unit: 'm³',
  },
  stone_masonry_506: {
    code: 'Item 506(1)',
    title: 'Stone Masonry',
    short: 'Stone Masonry',
    unit: 'm³',
  },
};

export const ROAD_APPURTENANCE_LABELS: Record<
  RoadAppurtenanceType,
  { code: string; title: string; short: string; unit: 'l.m.' | 'm²' }
> = {
  curb_gutter_600: {
    code: 'Item 600(4)',
    title: 'Concrete Curb and Gutter (Cast in Place)',
    short: 'Curb & Gutter',
    unit: 'l.m.',
  },
  sidewalk_601: {
    code: 'Item 601(1)',
    title: 'Concrete Sidewalk',
    short: 'Concrete Sidewalk',
    unit: 'm²',
  },
  guardrail_603: {
    code: 'Item 603(3)a1',
    title: 'Metal Beam Guardrail (Including Post)',
    short: 'Metal Guardrail',
    unit: 'l.m.',
  },
  thermo_markings_612: {
    code: 'Item 612(1)/(2)',
    title: 'Reflectorized Thermoplastic Pavement Markings',
    short: 'Thermo Markings',
    unit: 'm²',
  },
};

export const ROAD_MARKING_PATTERN_LABELS: Record<RoadMarkingPattern, string> = {
  centerline_edge: 'Edge Lines + Centerline (0.40 m²/l.m.)',
  centerline_only: 'Centerline Only (0.15 m²/l.m.)',
  pedestrian_crossing: 'Pedestrian Crossing / Zebra Bars',
  custom_area: 'Custom Direct Area (m²)',
};

const PCCP_ITEM_SUFFIX: Record<PccpThicknessM, string> = {
  0.15: 'a',
  0.2: 'b',
  0.23: 'c',
  0.25: 'd',
  0.28: 'e',
  0.3: 'f',
};

const RCPC_SPECS: Record<
  RcpcDiameterMm,
  {
    code: string;
    label: string;
    priceId: string;
    laborFactor: number;
    trenchWidthM: number;
    trenchDepthM: number;
    beddingM3PerLm: number;
    mortarBagsPerLm: number;
    headwallConcM3: number;
  }
> = {
  610: {
    code: 'Item 500(1)b1',
    label: '610mm Ø (24") RCPC Class IV',
    priceId: 'rcpc_610mm_pc',
    laborFactor: 0.8,
    trenchWidthM: 1.25,
    trenchDepthM: 1.35,
    beddingM3PerLm: 0.22,
    mortarBagsPerLm: 0.35,
    headwallConcM3: 1.4,
  },
  910: {
    code: 'Item 500(1)b3',
    label: '910mm Ø (36") RCPC Class IV',
    priceId: 'rcpc_910mm_pc',
    laborFactor: 1.0,
    trenchWidthM: 1.65,
    trenchDepthM: 1.65,
    beddingM3PerLm: 0.34,
    mortarBagsPerLm: 0.55,
    headwallConcM3: 2.2,
  },
  1070: {
    code: 'Item 500(1)b4',
    label: '1070mm Ø (42") RCPC Class IV',
    priceId: 'rcpc_1070mm_pc',
    laborFactor: 1.2,
    trenchWidthM: 1.85,
    trenchDepthM: 1.85,
    beddingM3PerLm: 0.42,
    mortarBagsPerLm: 0.68,
    headwallConcM3: 2.8,
  },
  1220: {
    code: 'Item 500(1)b5',
    label: '1220mm Ø (48") RCPC Class IV',
    priceId: 'rcpc_1220mm_pc',
    laborFactor: 1.4,
    trenchWidthM: 2.05,
    trenchDepthM: 2.05,
    beddingM3PerLm: 0.52,
    mortarBagsPerLm: 0.82,
    headwallConcM3: 3.4,
  },
};

export function getRoadEarthworkEntries(inputs: RoadEarthworksInputs): RoadEarthworkEntry[] {
  if (Array.isArray(inputs.entries) && inputs.entries.length > 0) return inputs.entries;
  return [
    {
      id: 'rew_default',
      station: 'STA 0+000 – 0+250',
      lengthM: 250,
      widthM: 9.1,
      avgDepthM: 0.4,
    },
  ];
}

export function getRoadBaseEntries(inputs: RoadBaseInputs): RoadBaseEntry[] {
  if (Array.isArray(inputs.entries) && inputs.entries.length > 0) return inputs.entries;
  return [
    {
      id: 'rb_default',
      station: 'STA 0+000 – 0+250',
      lengthM: 250,
      widthM: 9.1,
      thicknessM: 0.2,
    },
  ];
}

export function getRoadPavementEntries(inputs: RoadPavementInputs): RoadPavementEntry[] {
  if (Array.isArray(inputs.entries) && inputs.entries.length > 0) return inputs.entries;
  return [
    {
      id: 'rp_default',
      station: 'STA 0+000 – 0+250',
      lengthM: 250,
      carriagewayWidthM: 6.1,
      lanes: 2,
    },
  ];
}

export function getRoadDrainageEntries(inputs: RoadDrainageInputs): RoadDrainageEntry[] {
  if (Array.isArray(inputs.entries) && inputs.entries.length > 0) return inputs.entries;
  return [
    {
      id: 'rd_default',
      station: 'STA 0+180 Cross Drain',
      lengthM: 10,
      barrels: 1,
      heightM: 2.0,
      avgThicknessM: 0.55,
    },
  ];
}

export function getRoadAppurtenanceEntries(
  inputs: RoadAppurtenancesInputs
): RoadAppurtenanceEntry[] {
  if (Array.isArray(inputs.entries) && inputs.entries.length > 0) return inputs.entries;
  return [
    {
      id: 'ra_default',
      station: 'STA 0+000 – 0+500',
      lengthM: 500,
      sides: 2,
      widthM: 1.2,
      directAreaSqm: 0,
    },
  ];
}

// ============================================================
// 1. PART A & B — ROAD GENERAL REQUIREMENTS (DPWH Vol. II)
// ============================================================
export function calcRoadGeneral(inputs: RoadGeneralInputs, ctx: CalcContext): TakeoffResult {
  const months = pos(inputs.durationMonths);
  const billboards = Math.round(pos(inputs.billboardCount));
  const mobLots = pos(inputs.mobDemobLots);

  const materials: MaterialLine[] = [];
  const equipment: EquipmentLine[] = [];
  const markBreakdown: MarkBreakdownLine[] = [];
  const includedCodes: string[] = [];

  if (inputs.includeFieldOffice && months > 0) {
    materials.push(
      makeMaterial(
        ctx,
        'road_field_office_mo',
        months,
        `DPWH Item A.1.1(8) — ${months} mo rental & utilities`
      )
    );
    markBreakdown.push({
      id: 'rg_a11',
      mark: 'A.1.1(8)',
      elementLabel: "Engineer's Field Office (Rental)",
      qty: r2(months),
      unit: 'mo',
      detail: `${r2(months)} month(s) field office provision`,
    });
    includedCodes.push('A.1.1(8)');
  }

  if (billboards > 0) {
    materials.push(
      makeMaterial(
        ctx,
        'road_billboard_pc',
        billboards,
        `DPWH Item B.5 — ${billboards} signboard(s) (DPWH + COA)`
      )
    );
    markBreakdown.push({
      id: 'rg_b5',
      mark: 'B.5',
      elementLabel: 'Project Billboard / Signboard',
      qty: billboards,
      unit: 'pc',
      detail: `${billboards} ea standard 4'×8' signboard & framing`,
    });
    includedCodes.push('B.5');
  }

  if (inputs.includeSafetyHealth && months > 0) {
    materials.push(
      makeMaterial(
        ctx,
        'road_osh_program_mo',
        months,
        `DPWH Item B.7(2) — PPE, safety officer & signage (${months} mo)`
      )
    );
    markBreakdown.push({
      id: 'rg_b7',
      mark: 'B.7(2)',
      elementLabel: 'Occupational Safety & Health',
      qty: r2(months),
      unit: 'mo',
      detail: `${r2(months)} month(s) OSH compliance`,
    });
    includedCodes.push('B.7(2)');
  }

  if (inputs.includeTrafficMgmt && months > 0) {
    materials.push(
      makeMaterial(
        ctx,
        'road_traffic_mgmt_mo',
        months,
        `DPWH Item B.8(1) — barricades, warning signs & flagmen (${months} mo)`
      )
    );
    markBreakdown.push({
      id: 'rg_b8',
      mark: 'B.8(1)',
      elementLabel: 'Traffic Management',
      qty: r2(months),
      unit: 'mo',
      detail: `${r2(months)} month(s) roadway traffic control`,
    });
    includedCodes.push('B.8(1)');
  }

  if (inputs.includeMobDemob && mobLots > 0) {
    equipment.push(
      makeEquipment(
        ctx,
        'road_mob_demob_lot',
        mobLots,
        `DPWH Item B.9 — Heavy road equipment mobilization/demobilization`
      )
    );
    markBreakdown.push({
      id: 'rg_b9',
      mark: 'B.9',
      elementLabel: 'Mobilization / Demobilization',
      qty: r2(mobLots),
      unit: 'lot',
      detail: `${r2(mobLots)} lot low-bed fleet transport`,
    });
    includedCodes.push('B.9');
  }

  const dpwhItemCode = includedCodes.length > 0 ? includedCodes.join(', ') : 'Part A & B';
  const marksSummary = includedCodes.join(', ') || 'Part A/B';

  // Pass laborPctOverride: null so Private "% of material" does not inflate fixed general requirement allowances
  return finalizeTakeoff(
    {
      tradeId: 'road_general',
      division: 'road_general',
      dpwhItemCode,
      dpwhItemTitle: 'Facilities for the Engineer & Other General Requirements',
      primaryQty: includedCodes.length > 0 ? 1 : 0,
      primaryUnit: 'lot',
      summaryBadge: `${includedCodes.length} Provision${includedCodes.length === 1 ? '' : 's'} • ${r2(months)} mo`,
      marksSummary,
      markBreakdown,
      formulaNotes: [
        `Contract Duration = ${r2(months)} month(s) (${Math.round(months * 30)} calendar days).`,
        `DPWH Blue Book Vol. II Part A (Field Office) & Part B (Billboards, OSH, Traffic Mgmt & Mob/Demob).`,
      ],
      materials,
      labor: [],
      equipment,
    },
    { ...ctx, laborPctOverride: null }
  );
}

// ============================================================
// 2. PART C — ROAD EARTHWORKS (Items 100, 101, 102, 104, 105)
// ============================================================
export function calcRoadEarthworks(
  inputs: RoadEarthworksInputs,
  ctx: CalcContext
): TakeoffResult {
  const entries = getRoadEarthworkEntries(inputs);
  const meta = ROAD_EARTHWORK_LABELS[inputs.workType];
  const isAreaWork = meta.unit === 'm²';
  const compactionFactor = Math.max(1, pos(inputs.compactionFactor) || 1.2);

  let totalPrimary = 0;
  let totalLengthM = 0;
  const markBreakdown: MarkBreakdownLine[] = [];

  entries.forEach((e, idx) => {
    const label = e.station.trim() || `SEG ${idx + 1}`;
    const L = pos(e.lengthM);
    const W = pos(e.widthM);
    const D = pos(e.avgDepthM);
    const qty = isAreaWork ? L * W : L * W * D;
    totalPrimary += qty;
    totalLengthM += L;
    markBreakdown.push({
      id: e.id,
      mark: label,
      elementLabel: meta.short,
      qty: r2(qty),
      unit: meta.unit,
      detail: isAreaWork
        ? `L ${L}m × W ${W}m = ${r2(qty)} m²`
        : `L ${L}m × W ${W}m × Avg Depth ${D}m = ${r2(qty)} m³`,
    });
  });

  const materials: MaterialLine[] = [];
  const labor: LaborLine[] = [];
  const equipment: EquipmentLine[] = [];
  const formulaNotes: string[] = [
    `${entries.length} road segment(s) totaling ${r2(totalLengthM)} l.m. → ${r2(totalPrimary)} ${meta.unit}.`,
  ];

  let dpwhCode = meta.code;
  let dpwhTitle = meta.title;

  if (inputs.workType === 'clearing_grubbing') {
    const hectares = totalPrimary / 10000;
    labor.push(
      makeLabor(
        ctx,
        'labor_road_subgrade_sqm',
        totalPrimary * 0.85,
        'Clearing, brushing & debris disposal crew'
      )
    );
    equipment.push(
      makeEquipment(
        ctx,
        'equip_road_grader_roller_sqm',
        totalPrimary * 1.15,
        'Bulldozer, chain saw & dump truck clearing allowance'
      )
    );
    formulaNotes.push(`Equivalent Clearing Area = ${r2(hectares)} ha (${r2(totalPrimary)} m²).`);
  } else if (inputs.workType === 'removal_pavement') {
    labor.push(
      makeLabor(
        ctx,
        'labor_road_subgrade_sqm',
        totalPrimary * 1.5,
        'Pavement demolition spotters & disposal crew'
      )
    );
    equipment.push(
      makeEquipment(
        ctx,
        'equip_road_grader_roller_sqm',
        totalPrimary * 2.8,
        'Backhoe w/ hydraulic breaker, payloader & dump truck haul'
      )
    );
    formulaNotes.push('Includes breaking, loading & hauling of existing concrete/asphalt pavement.');
  } else if (inputs.workType === 'surplus_excavation') {
    const isRock = inputs.soilCondition === 'soft_rock';
    if (isRock) {
      dpwhCode = 'Item 102(3)a';
      dpwhTitle = 'Surplus Soft Rock Excavation';
    }
    const factor = isRock ? 1.55 : 1.0;
    labor.push(
      makeLabor(
        ctx,
        'labor_road_earthwork_m3',
        totalPrimary * factor,
        isRock ? 'Soft rock excavation & ripping crew (1.55×)' : 'Roadway cut crew'
      )
    );
    equipment.push(
      makeEquipment(
        ctx,
        'equip_road_earthwork_m3',
        totalPrimary * factor,
        isRock
          ? 'Bulldozer w/ ripper, backhoe & dump truck fleet (1.55×)'
          : 'Bulldozer, backhoe & dump truck excavation fleet'
      )
    );
    formulaNotes.push(
      isRock
        ? 'Soft rock difficulty factor (1.55×) applied to earthmoving fleet & crew.'
        : 'Common soil cut-to-spoil roadway excavation (DPWH Item 102(2)).'
    );
  } else if (inputs.workType === 'embankment') {
    const isBorrow = inputs.soilCondition === 'borrow_haul';
    if (isBorrow) {
      dpwhCode = 'Item 104(2)a';
      dpwhTitle = 'Embankment from Borrow (Common Soil)';
      const looseBorrow = totalPrimary * compactionFactor;
      materials.push(
        makeMaterial(
          ctx,
          'road_borrow_fill_m3',
          looseBorrow,
          `Compacted ${r2(totalPrimary)} m³ × ${compactionFactor} shrinkage/haul factor`
        )
      );
      formulaNotes.push(
        `Selected borrow fill includes ${compactionFactor}× loose-to-compacted volume factor.`
      );
    } else {
      formulaNotes.push('Embankment placed & compacted from roadway cut reuse (no borrow purchase).');
    }
    labor.push(
      makeLabor(
        ctx,
        'labor_road_earthwork_m3',
        totalPrimary * 1.1,
        'Embankment spreading, watering & layer compaction crew'
      )
    );
    equipment.push(
      makeEquipment(
        ctx,
        'equip_road_earthwork_m3',
        totalPrimary * 1.15,
        'Grader, vibratory roller, water truck & haul fleet'
      )
    );
  } else {
    // subgrade_prep
    labor.push(
      makeLabor(
        ctx,
        'labor_road_subgrade_sqm',
        totalPrimary,
        'Subgrade trimming, grade-staking & compaction crew'
      )
    );
    equipment.push(
      makeEquipment(
        ctx,
        'equip_road_grader_roller_sqm',
        totalPrimary,
        'Motorized grader, vibratory roller & water truck fleet'
      )
    );
    formulaNotes.push('Includes scarifying, shaping to crown, watering & proof-rolling to 95% MDD.');
  }

  const marksSummary = formatMarksSummary(markBreakdown.map((b) => b.mark));
  const summaryBadge =
    inputs.workType === 'clearing_grubbing'
      ? `${r2(totalPrimary / 10000)} ha (${r2(totalPrimary)} m²)`
      : `${r2(totalPrimary)} ${meta.unit} ${meta.short}`;

  return finalizeTakeoff(
    {
      tradeId: 'road_earthworks',
      division: 'road_earthwork',
      dpwhItemCode: dpwhCode,
      dpwhItemTitle: dpwhTitle,
      primaryQty: r2(totalPrimary),
      primaryUnit: meta.unit,
      summaryBadge,
      marksSummary,
      markBreakdown,
      formulaNotes,
      materials,
      labor,
      equipment,
    },
    ctx
  );
}

// ============================================================
// 3. PART D — AGGREGATE SUBBASE & BASE COURSES (Items 200, 201)
// ============================================================
export function calcRoadBase(inputs: RoadBaseInputs, ctx: CalcContext): TakeoffResult {
  const entries = getRoadBaseEntries(inputs);
  const meta = ROAD_BASE_LABELS[inputs.courseType];
  const compactionFactor = Math.max(1, pos(inputs.compactionFactor) || 1.25);
  const wasteFactor = 1 + pos(inputs.wastePct) / 100;

  let compactedVol = 0;
  let totalLengthM = 0;
  const markBreakdown: MarkBreakdownLine[] = [];

  entries.forEach((e, idx) => {
    const label = e.station.trim() || `SEG ${idx + 1}`;
    const L = pos(e.lengthM);
    const W = pos(e.widthM);
    const T = pos(e.thicknessM);
    const vol = L * W * T;
    compactedVol += vol;
    totalLengthM += L;
    markBreakdown.push({
      id: e.id,
      mark: label,
      elementLabel: meta.short,
      qty: r2(vol),
      unit: 'm³',
      detail: `L ${L}m × W ${W}m × t ${T}m = ${r2(vol)} m³ compacted`,
    });
  });

  const looseDeliveredVol = compactedVol * compactionFactor * wasteFactor;
  const materials: MaterialLine[] = [
    makeMaterial(
      ctx,
      meta.priceId,
      looseDeliveredVol,
      `Compacted ${r2(compactedVol)} m³ × ${compactionFactor} compaction × ${wasteFactor.toFixed(2)} waste`
    ),
  ];

  const labor: LaborLine[] = [
    makeLabor(
      ctx,
      'labor_road_base_m3',
      compactedVol,
      `Spreading, moisture conditioning & density-control crew (${r2(compactedVol)} m³)`
    ),
  ];

  const equipment: EquipmentLine[] = [
    makeEquipment(
      ctx,
      'equip_road_base_fleet_m3',
      compactedVol,
      'Motorized road grader, vibratory roller, payloader & water truck fleet'
    ),
  ];

  const marksSummary = formatMarksSummary(markBreakdown.map((b) => b.mark));

  return finalizeTakeoff(
    {
      tradeId: 'road_base',
      division: 'road_subbase',
      dpwhItemCode: meta.code,
      dpwhItemTitle: meta.title,
      primaryQty: r2(compactedVol),
      primaryUnit: 'm³',
      summaryBadge: `${r2(compactedVol)} m³ ${meta.short}`,
      marksSummary,
      markBreakdown,
      formulaNotes: [
        `${entries.length} station segment(s) (${r2(totalLengthM)} l.m.) → ${r2(compactedVol)} m³ compacted in-place.`,
        `Loose aggregate order = ${r2(compactedVol)} × ${compactionFactor} (compaction) × ${wasteFactor.toFixed(2)} (${pos(inputs.wastePct)}% waste) = ${r2(looseDeliveredVol)} m³.`,
        `Measured & paid per m³ compacted in-place per DPWH Blue Book ${meta.code}.`,
      ],
      materials,
      labor,
      equipment,
    },
    ctx
  );
}

// ============================================================
// 4. PART E — PCCP (Item 311) & ASPHALT (Item 310 + 301/302)
// ============================================================
export function calcRoadPavement(inputs: RoadPavementInputs, ctx: CalcContext): TakeoffResult {
  const entries = getRoadPavementEntries(inputs);
  const wasteFactor = 1 + pos(inputs.wastePct) / 100;

  let totalArea = 0;
  let totalLengthM = 0;
  let totalTransverseJointLm = 0;
  let totalLongitudinalJointLm = 0;
  let totalDowelCount = 0;
  let totalTieCount = 0;

  const jointSpacing = Math.max(2.5, pos(inputs.jointSpacingM) || 4.5);
  const markBreakdown: MarkBreakdownLine[] = [];

  entries.forEach((e, idx) => {
    const label = e.station.trim() || `SEG ${idx + 1}`;
    const L = pos(e.lengthM);
    const W = pos(e.carriagewayWidthM);
    const lanes = Math.max(1, Math.round(pos(e.lanes) || 2));
    const area = L * W;
    totalArea += area;
    totalLengthM += L;

    const transverseJoints = L > 0 ? Math.floor(L / jointSpacing) + 1 : 0;
    const dowelsPerJoint = W > 0 ? Math.max(2, Math.floor(W / 0.3)) : 0;
    const longJointLines = Math.max(0, lanes - 1);
    const tiesInSeg = longJointLines > 0 && L > 0 ? Math.ceil(L / 0.75) * longJointLines : 0;

    totalTransverseJointLm += transverseJoints * W;
    totalLongitudinalJointLm += L * longJointLines;
    totalDowelCount += transverseJoints * dowelsPerJoint;
    totalTieCount += tiesInSeg;

    markBreakdown.push({
      id: e.id,
      mark: label,
      elementLabel:
        inputs.pavementType === 'pccp_311'
          ? `PCCP ${inputs.pccpThicknessM.toFixed(2)}m (${lanes}-Lane)`
          : `Asphalt ${inputs.asphaltThicknessMm}mm (${lanes}-Lane)`,
      qty: r2(area),
      unit: 'm²',
      detail: `L ${L}m × W ${W}m = ${r2(area)} m²`,
    });
  });

  const materials: MaterialLine[] = [];
  const labor: LaborLine[] = [];
  const equipment: EquipmentLine[] = [];
  const formulaNotes: string[] = [];
  const marksSummary = formatMarksSummary(markBreakdown.map((b) => b.mark));

  if (inputs.pavementType === 'pccp_311') {
    const t = inputs.pccpThicknessM;
    const suffix = PCCP_ITEM_SUFFIX[t] ?? 'c';
    const daySuffix = inputs.curingDays === 7 ? '2' : '1';
    const dpwhCode = t === 0.15 ? 'Item 311(1)a' : `Item 311(1)${suffix}${daySuffix}`;
    const dpwhTitle = `Portland Cement Concrete Pavement (Unreinforced), ${t.toFixed(2)}m thick, ${inputs.curingDays} days`;

    const netVol = totalArea * t;
    const grossVol = netVol * wasteFactor;
    const cementBagsPerM3 = inputs.curingDays === 7 ? 10.5 : 9.5; // DPWH Class P (550 psi flexural)

    if (inputs.useReadyMix) {
      const rmcQty = inputs.curingDays === 7 ? grossVol * 1.06 : grossVol;
      materials.push(
        makeMaterial(
          ctx,
          'road_rmc_3500psi_m3',
          rmcQty,
          inputs.curingDays === 7
            ? `${r2(grossVol)} m³ Class P RMC × 1.06 (7-day high-early strength)`
            : `Class P (3,500 psi / 550 psi flexural) ready-mix concrete`
        )
      );
    } else {
      materials.push(
        makeMaterial(
          ctx,
          'cement_portland_40kg',
          grossVol * cementBagsPerM3,
          `DPWH Class P mix: ${cementBagsPerM3} bags/m³ (${inputs.curingDays}-day curing)`
        ),
        makeMaterial(ctx, 'sand_washed_m3', grossVol * 0.5, '0.50 m³ washed sand per m³ Class P'),
        makeMaterial(ctx, 'gravel_34_m3', grossVol * 1.0, '1.00 m³ crushed gravel per m³ Class P')
      );
    }

    if (inputs.includeDowelsAndTies && totalArea > 0) {
      // DPWH dowel size scales with pavement thickness
      const dowelMm = t >= 0.28 ? 32 : t >= 0.23 ? 28 : 25;
      const dowelKgPerM = dowelMm === 32 ? 6.313 : dowelMm === 28 ? 4.834 : 3.854;
      const dowelLengthM = 0.6;
      const dowelKg = totalDowelCount * dowelLengthM * dowelKgPerM;
      const tieLengthM = 0.75;
      const tieKg = totalTieCount * tieLengthM * 1.578; // 16mm deformed bar

      if (dowelKg > 0) {
        materials.push(
          makeMaterial(
            ctx,
            'road_dowel_bar_kg',
            dowelKg,
            `${totalDowelCount} pcs Ø${dowelMm}mm × 0.60m @ 0.30m O.C. across transverse joints (@ ${jointSpacing}m)`
          )
        );
      }
      if (tieKg > 0) {
        materials.push(
          makeMaterial(
            ctx,
            'road_tie_bar_kg',
            tieKg,
            `${totalTieCount} pcs Ø16mm × 0.75m @ 0.75m O.C. along longitudinal center joint`
          )
        );
      }
      formulaNotes.push(
        `Joint steel: ${totalDowelCount} transverse Ø${dowelMm}mm dowels (${r2(dowelKg)} kg) + ${totalTieCount} longitudinal Ø16mm tie bars (${r2(tieKg)} kg).`
      );
    }

    if (inputs.includeCuringAndSealant && totalArea > 0) {
      const curingL = totalArea * 0.25;
      const totalJointLm = totalTransverseJointLm + totalLongitudinalJointLm;
      const sealantL = totalJointLm * 0.45;
      const sideFormsLm = totalLengthM * 2;

      materials.push(
        makeMaterial(ctx, 'road_curing_compound_l', curingL, '0.25 L/m² liquid membrane curing'),
        makeMaterial(
          ctx,
          'road_asphalt_sealant_l',
          sealantL,
          `${r2(totalJointLm)} l.m. saw-cut transverse + longitudinal joints × 0.45 L/l.m.`
        ),
        makeMaterial(
          ctx,
          'road_steel_forms_lm',
          sideFormsLm,
          `${r2(sideFormsLm)} l.m. amortized steel side forms (both edges)`
        )
      );
    }

    const thickLaborScale = 0.75 + 0.25 * (t / 0.23);
    const thickEquipScale = 0.85 + 0.15 * (t / 0.23);
    labor.push(
      makeLabor(
        ctx,
        'labor_road_pccp_sqm',
        totalArea * thickLaborScale,
        `PCCP placing, vibrating, screeding, joint sawing & curing (${t.toFixed(2)}m)`
      )
    );
    equipment.push(
      makeEquipment(
        ctx,
        'equip_road_pccp_sqm',
        totalArea * thickEquipScale,
        'Transit/batch mixer, concrete vibrator, screeder, concrete saw & water truck'
      )
    );

    formulaNotes.unshift(
      `Paved Area = ${r2(totalArea)} m² (${r2(totalLengthM)} l.m.) × ${t.toFixed(2)}m = ${r2(netVol)} m³ net (${r2(grossVol)} m³ w/ ${pos(inputs.wastePct)}% waste).`
    );

    return finalizeTakeoff(
      {
        tradeId: 'road_pavement',
        division: 'road_pavement',
        dpwhItemCode: dpwhCode,
        dpwhItemTitle: dpwhTitle,
        primaryQty: r2(totalArea),
        primaryUnit: 'm²',
        summaryBadge: `${r2(totalArea)} m² PCCP (${t.toFixed(2)}m)`,
        marksSummary,
        markBreakdown,
        formulaNotes,
        materials,
        labor,
        equipment,
      },
      ctx
    );
  }

  // --- Mode B: Bituminous Concrete Surface Course (Hot-Laid Asphalt, Item 310) ---
  const tMm = inputs.asphaltThicknessMm;
  const tM = tMm / 1000;
  const asphaltCode =
    tMm === 50 ? 'Item 310(1)c' : tMm === 75 ? 'Item 310(1)d' : 'Item 310(1)e';
  const coatSuffix =
    inputs.coatType === 'prime_301'
      ? ' + 301(1)b'
      : inputs.coatType === 'tack_302'
        ? ' + 302(2)'
        : '';
  const dpwhCode = `${asphaltCode}${coatSuffix}`;
  const dpwhTitle = `Bituminous Concrete Surface Course, Hot-Laid (${tMm}mm)${
    inputs.coatType === 'prime_301'
      ? ' w/ Prime Coat'
      : inputs.coatType === 'tack_302'
        ? ' w/ Tack Coat'
        : ''
  }`;

  const compactedDensityMtPerM3 = 2.35;
  const asphaltTonnes = totalArea * tM * compactedDensityMtPerM3 * wasteFactor;
  materials.push(
    makeMaterial(
      ctx,
      'road_hotmix_asphalt_mt',
      asphaltTonnes,
      `${r2(totalArea)} m² × ${tM}m × 2.35 m.t./m³ × ${wasteFactor.toFixed(2)} waste`
    )
  );

  if (inputs.coatType === 'prime_301' && totalArea > 0) {
    materials.push(
      makeMaterial(
        ctx,
        'road_emulsified_asphalt_l',
        totalArea * 1.2,
        'DPWH Item 301(1)b Bituminous Prime Coat @ 1.20 L/m² (on aggregate base)'
      )
    );
  } else if (inputs.coatType === 'tack_302' && totalArea > 0) {
    materials.push(
      makeMaterial(
        ctx,
        'road_emulsified_asphalt_l',
        totalArea * 0.5,
        'DPWH Item 302(2) Bituminous Tack Coat @ 0.50 L/m² (on existing pavement)'
      )
    );
  }

  const asphaltScale = 0.85 + 0.15 * (tMm / 50);
  labor.push(
    makeLabor(
      ctx,
      'labor_road_asphalt_sqm',
      totalArea * asphaltScale,
      `Hot-mix asphalt laying, raking & rolling crew (${tMm}mm)`
    )
  );
  equipment.push(
    makeEquipment(
      ctx,
      'equip_road_asphalt_sqm',
      totalArea * asphaltScale,
      'Asphalt paver, tandem & pneumatic tire rollers, distributor & dump trucks'
    )
  );

  formulaNotes.push(
    `Asphalt Area = ${r2(totalArea)} m² (${r2(totalLengthM)} l.m.) @ ${tMm}mm compacted (${compactedDensityMtPerM3} m.t./m³) = ${r2(asphaltTonnes)} m.t. hot-mix.`
  );
  if (inputs.coatType !== 'none') {
    formulaNotes.push(
      inputs.coatType === 'prime_301'
        ? 'Includes Item 301(1)b Prime Coat @ 1.20 L/m² over aggregate base course.'
        : 'Includes Item 302(2) Tack Coat @ 0.50 L/m² for asphalt overlay bonding.'
    );
  }

  return finalizeTakeoff(
    {
      tradeId: 'road_pavement',
      division: 'road_pavement',
      dpwhItemCode: dpwhCode,
      dpwhItemTitle: dpwhTitle,
      primaryQty: r2(totalArea),
      primaryUnit: 'm²',
      summaryBadge: `${r2(totalArea)} m² Asphalt (${tMm}mm · ${r2(asphaltTonnes)} m.t.)`,
      marksSummary,
      markBreakdown,
      formulaNotes,
      materials,
      labor,
      equipment,
    },
    ctx
  );
}

// ============================================================
// 5. PART G — DRAINAGE & SLOPE PROTECTION (Items 500, 505, 506)
// ============================================================
export function calcRoadDrainage(inputs: RoadDrainageInputs, ctx: CalcContext): TakeoffResult {
  const entries = getRoadDrainageEntries(inputs);
  const meta = ROAD_DRAINAGE_LABELS[inputs.drainageType];
  const wasteFactor = 1 + pos(inputs.wastePct) / 100;

  const materials: MaterialLine[] = [];
  const labor: LaborLine[] = [];
  const equipment: EquipmentLine[] = [];
  const markBreakdown: MarkBreakdownLine[] = [];
  const formulaNotes: string[] = [];

  if (inputs.drainageType === 'rcpc_500') {
    const spec = RCPC_SPECS[inputs.rcpcDiameterMm] ?? RCPC_SPECS[910];
    let totalLm = 0;
    let totalHeadwallConcM3 = 0;

    entries.forEach((e, idx) => {
      const label = e.station.trim() || `CD ${idx + 1}`;
      const L = pos(e.lengthM);
      const barrels = Math.max(1, Math.round(pos(e.barrels) || 1));
      const runLm = L * barrels;
      totalLm += runLm;
      if (runLm > 0) {
        totalHeadwallConcM3 += spec.headwallConcM3 * (1 + (barrels - 1) * 0.55);
      }
      markBreakdown.push({
        id: e.id,
        mark: label,
        elementLabel: spec.label,
        qty: r2(runLm),
        unit: 'l.m.',
        detail: `${barrels} barrel(s) × ${L}m = ${r2(runLm)} l.m.`,
      });
    });

    materials.push(
      makeMaterial(
        ctx,
        spec.priceId,
        totalLm,
        `${ceilClean(totalLm)} pc(s) × 1.0m effective length (${spec.label})`
      )
    );

    // Joint mortar + optional headwalls
    let totalCementBags = totalLm * spec.mortarBagsPerLm;
    let totalSandM3 = totalLm * spec.mortarBagsPerLm * 0.085;
    let totalGravelM3 = 0;

    if (inputs.includeTrenchExcavation && totalLm > 0) {
      const trenchVol = totalLm * spec.trenchWidthM * spec.trenchDepthM;
      totalGravelM3 += totalLm * spec.beddingM3PerLm;
      labor.push(
        makeLabor(
          ctx,
          'labor_road_earthwork_m3',
          trenchVol,
          `Item 103 structure trench excavation & backfill (${r2(trenchVol)} m³)`
        )
      );
      equipment.push(
        makeEquipment(
          ctx,
          'equip_road_earthwork_m3',
          trenchVol,
          'Backhoe trench excavation & backfill compaction allowance'
        )
      );
      formulaNotes.push(
        `Includes Item 103 trench excavation (~${r2(trenchVol)} m³) + ${r2(totalLm * spec.beddingM3PerLm)} m³ granular bedding.`
      );
    }

    if (inputs.includeHeadwalls && totalHeadwallConcM3 > 0) {
      const hwVol = totalHeadwallConcM3 * wasteFactor;
      totalCementBags += hwVol * 9.0;
      totalSandM3 += hwVol * 0.5;
      totalGravelM3 += hwVol * 1.0;
      formulaNotes.push(
        `Includes Class A concrete inlet/outlet headwall pairs (~${r2(totalHeadwallConcM3)} m³ across ${entries.length} crossing(s)).`
      );
    }

    if (totalCementBags > 0) {
      materials.push(
        makeMaterial(
          ctx,
          'cement_portland_40kg',
          totalCementBags,
          inputs.includeHeadwalls
            ? 'Pipe collar joint mortar + Class A concrete headwalls'
            : 'Pipe collar joint mortar (1:2 cement-sand)'
        ),
        makeMaterial(ctx, 'sand_washed_m3', totalSandM3, 'Joint mortar & headwall washed sand')
      );
    }
    if (totalGravelM3 > 0) {
      materials.push(
        makeMaterial(
          ctx,
          'gravel_34_m3',
          totalGravelM3,
          'Pipe granular bedding & headwall coarse aggregate'
        )
      );
    }

    labor.push(
      makeLabor(
        ctx,
        'labor_road_rcpc_lm',
        totalLm * spec.laborFactor,
        `RCPC lowering, alignment, joint mortaring & headwall crew (${spec.label})`
      )
    );
    equipment.push(
      makeEquipment(
        ctx,
        'equip_road_crane_backhoe_lm',
        totalLm * spec.laborFactor,
        'Backhoe / boom truck pipe lifting & compaction equipment'
      )
    );

    formulaNotes.unshift(
      `Total RCPC = ${r2(totalLm)} l.m. (${ceilClean(totalLm)} pipes @ 1.0m) of ${spec.label}.`
    );

    const marksSummary = formatMarksSummary(markBreakdown.map((b) => b.mark));

    return finalizeTakeoff(
      {
        tradeId: 'road_drainage',
        division: 'road_drainage',
        dpwhItemCode: spec.code,
        dpwhItemTitle: `Pipe Culverts, ${spec.label}`,
        primaryQty: r2(totalLm),
        primaryUnit: 'l.m.',
        summaryBadge: `${r2(totalLm)} l.m. RCPC (${inputs.rcpcDiameterMm}mm Ø)`,
        marksSummary,
        markBreakdown,
        formulaNotes,
        materials,
        labor,
        equipment,
      },
      ctx
    );
  }

  // --- Grouted Riprap (Item 505) or Stone Masonry (Item 506) ---
  const isMasonry = inputs.drainageType === 'stone_masonry_506';
  let totalVol = 0;
  let totalExposedArea = 0;

  entries.forEach((e, idx) => {
    const label = e.station.trim() || `SLOPE ${idx + 1}`;
    const L = pos(e.lengthM);
    const H = pos(e.heightM);
    const T = pos(e.avgThicknessM);
    const sides = Math.max(1, Math.round(pos(e.barrels) || 1));
    const vol = L * H * T * sides;
    totalVol += vol;
    totalExposedArea += L * H * sides;
    markBreakdown.push({
      id: e.id,
      mark: label,
      elementLabel: meta.short,
      qty: r2(vol),
      unit: 'm³',
      detail: `${sides}× (L ${L}m × H ${H}m × t ${T}m) = ${r2(vol)} m³`,
    });
  });

  const cementPerM3 = isMasonry ? 4.5 : 3.0;
  const sandPerM3 = isMasonry ? 0.38 : 0.27;
  const grossVol = totalVol * wasteFactor;
  const weepholePcs = totalExposedArea > 0 ? Math.max(1, Math.ceil(totalExposedArea / 12)) : 0;

  materials.push(
    makeMaterial(
      ctx,
      'road_boulders_m3',
      grossVol,
      `1.00 m³ quarry boulders per m³ × ${wasteFactor.toFixed(2)} waste`
    ),
    makeMaterial(
      ctx,
      'cement_portland_40kg',
      grossVol * cementPerM3,
      `${cementPerM3} bags/m³ Class A mortar (${meta.code})`
    ),
    makeMaterial(ctx, 'sand_washed_m3', grossVol * sandPerM3, `${sandPerM3} m³ sand per m³`),
    makeMaterial(
      ctx,
      'road_weephole_pvc_pc',
      weepholePcs,
      `50mm Ø PVC weepholes w/ filter cloth (~1 pc per 12 m² wall face)`
    )
  );

  labor.push(
    makeLabor(
      ctx,
      'labor_road_riprap_m3',
      totalVol * (isMasonry ? 1.15 : 1.0),
      isMasonry
        ? 'Stone masonry stone-dressing, laying & pointing crew (1.15×)'
        : 'Grouted riprap hand-laying & grouting crew'
    )
  );

  equipment.push(
    makeEquipment(
      ctx,
      'equip_concrete_mixer_m3',
      totalVol * (isMasonry ? 0.45 : 0.35),
      'One-bagger mortar mixer & water truck allowance'
    )
  );

  formulaNotes.push(
    `${entries.length} slope/wall segment(s) → ${r2(totalVol)} m³ ${meta.short} (${r2(totalExposedArea)} m² face area).`,
    `DPWH ${meta.code} mix: 1.0 m³ boulders + ${cementPerM3} bags cement + ${sandPerM3} m³ sand per m³.`
  );

  const marksSummary = formatMarksSummary(markBreakdown.map((b) => b.mark));

  return finalizeTakeoff(
    {
      tradeId: 'road_drainage',
      division: 'road_drainage',
      dpwhItemCode: meta.code,
      dpwhItemTitle: meta.title,
      primaryQty: r2(totalVol),
      primaryUnit: 'm³',
      summaryBadge: `${r2(totalVol)} m³ ${meta.short}`,
      marksSummary,
      markBreakdown,
      formulaNotes,
      materials,
      labor,
      equipment,
    },
    ctx
  );
}

// ============================================================
// 6. PART H — CURBS, SIDEWALKS, GUARDRAIL & MARKINGS (600–612)
// ============================================================
export function calcRoadAppurtenances(
  inputs: RoadAppurtenancesInputs,
  ctx: CalcContext
): TakeoffResult {
  const entries = getRoadAppurtenanceEntries(inputs);
  const meta = ROAD_APPURTENANCE_LABELS[inputs.appurtenanceType];
  const wasteFactor = 1 + pos(inputs.wastePct) / 100;

  const materials: MaterialLine[] = [];
  const labor: LaborLine[] = [];
  const equipment: EquipmentLine[] = [];
  const markBreakdown: MarkBreakdownLine[] = [];
  const formulaNotes: string[] = [];

  if (inputs.appurtenanceType === 'curb_gutter_600') {
    let totalLm = 0;
    entries.forEach((e, idx) => {
      const label = e.station.trim() || `CG ${idx + 1}`;
      const L = pos(e.lengthM);
      const sides = e.sides === 2 ? 2 : 1;
      const run = L * sides;
      totalLm += run;
      markBreakdown.push({
        id: e.id,
        mark: label,
        elementLabel: 'Curb & Gutter',
        qty: r2(run),
        unit: 'l.m.',
        detail: `${sides} side(s) × ${L}m = ${r2(run)} l.m.`,
      });
    });

    // Standard DPWH curb & gutter cross-section ≈ 0.115 m³/l.m. Class A concrete
    const concVol = totalLm * 0.115 * wasteFactor;
    materials.push(
      makeMaterial(
        ctx,
        'cement_portland_40kg',
        concVol * 9.0,
        `Class A concrete (0.115 m³/l.m. × 9.0 bags/m³)`
      ),
      makeMaterial(ctx, 'sand_washed_m3', concVol * 0.5, '0.50 m³ washed sand per m³'),
      makeMaterial(ctx, 'gravel_34_m3', concVol * 1.0, '1.00 m³ gravel per m³'),
      makeMaterial(ctx, 'road_steel_forms_lm', totalLm, 'Amortized curb & gutter steel forms')
    );
    labor.push(makeLabor(ctx, 'labor_road_curb_lm', totalLm, 'Curb & gutter forming, pouring & finishing crew'));
    equipment.push(makeEquipment(ctx, 'equip_concrete_mixer_m3', concVol, 'One-bagger mixer & vibrator'));

    formulaNotes.push(
      `Total Curb & Gutter = ${r2(totalLm)} l.m. → ${r2(concVol)} m³ Class A concrete (0.115 m³/l.m. DPWH standard section).`
    );

    const marksSummary = formatMarksSummary(markBreakdown.map((b) => b.mark));
    return finalizeTakeoff(
      {
        tradeId: 'road_appurtenances',
        division: 'road_misc',
        dpwhItemCode: meta.code,
        dpwhItemTitle: meta.title,
        primaryQty: r2(totalLm),
        primaryUnit: 'l.m.',
        summaryBadge: `${r2(totalLm)} l.m. Curb & Gutter`,
        marksSummary,
        markBreakdown,
        formulaNotes,
        materials,
        labor,
        equipment,
      },
      ctx
    );
  }

  if (inputs.appurtenanceType === 'sidewalk_601') {
    const t = inputs.sidewalkThicknessM === 0.15 ? 0.15 : 0.1;
    let totalArea = 0;
    entries.forEach((e, idx) => {
      const label = e.station.trim() || `SW ${idx + 1}`;
      const L = pos(e.lengthM);
      const W = pos(e.widthM) || 1.2;
      const sides = e.sides === 2 ? 2 : 1;
      const area = L * W * sides;
      totalArea += area;
      markBreakdown.push({
        id: e.id,
        mark: label,
        elementLabel: `Sidewalk (${Math.round(t * 1000)}mm)`,
        qty: r2(area),
        unit: 'm²',
        detail: `${sides} side(s) × L ${L}m × W ${W}m = ${r2(area)} m²`,
      });
    });

    const concVol = totalArea * t * wasteFactor;
    const beddingVol = totalArea * 0.05;
    materials.push(
      makeMaterial(
        ctx,
        'cement_portland_40kg',
        concVol * 9.0,
        `Class A concrete (${Math.round(t * 1000)}mm thick × 9.0 bags/m³)`
      ),
      makeMaterial(ctx, 'sand_washed_m3', concVol * 0.5, '0.50 m³ washed sand per m³'),
      makeMaterial(
        ctx,
        'gravel_34_m3',
        concVol * 1.0 + beddingVol,
        `Concrete gravel (${r2(concVol)} m³) + 50mm bedding (${r2(beddingVol)} m³)`
      )
    );
    labor.push(
      makeLabor(ctx, 'labor_concrete_m3', concVol, 'Sidewalk sub-grading, screeding & broom-finish crew')
    );
    equipment.push(makeEquipment(ctx, 'equip_concrete_mixer_m3', concVol, 'One-bagger concrete mixer'));

    formulaNotes.push(
      `Total Concrete Sidewalk = ${r2(totalArea)} m² × ${t.toFixed(2)}m = ${r2(concVol)} m³ Class A concrete (w/ 50mm gravel bedding).`
    );

    const marksSummary = formatMarksSummary(markBreakdown.map((b) => b.mark));
    return finalizeTakeoff(
      {
        tradeId: 'road_appurtenances',
        division: 'road_misc',
        dpwhItemCode: meta.code,
        dpwhItemTitle: `${meta.title} (${Math.round(t * 1000)}mm thick)`,
        primaryQty: r2(totalArea),
        primaryUnit: 'm²',
        summaryBadge: `${r2(totalArea)} m² Sidewalk (${Math.round(t * 1000)}mm)`,
        marksSummary,
        markBreakdown,
        formulaNotes,
        materials,
        labor,
        equipment,
      },
      ctx
    );
  }

  if (inputs.appurtenanceType === 'guardrail_603') {
    let totalLm = 0;
    let runCount = 0;
    entries.forEach((e, idx) => {
      const label = e.station.trim() || `GR ${idx + 1}`;
      const L = pos(e.lengthM);
      const sides = e.sides === 2 ? 2 : 1;
      const run = L * sides;
      totalLm += run;
      if (run > 0) runCount += sides;
      markBreakdown.push({
        id: e.id,
        mark: label,
        elementLabel: 'W-Beam Guardrail',
        qty: r2(run),
        unit: 'l.m.',
        detail: `${sides} side(s) × ${L}m = ${r2(run)} l.m.`,
      });
    });

    const panelCount = totalLm > 0 ? Math.ceil(totalLm / 3.81) : 0;
    const postCount = panelCount > 0 ? panelCount + runCount : 0;
    materials.push(
      makeMaterial(
        ctx,
        'road_guardrail_beam_pc',
        panelCount,
        `${panelCount} W-beam panels @ 3.81m effective length`
      ),
      makeMaterial(
        ctx,
        'road_guardrail_post_pc',
        postCount,
        `${postCount} GI posts @ 3.81m spacing incl. end terminals`
      )
    );
    labor.push(
      makeLabor(ctx, 'labor_road_guardrail_lm', totalLm, 'Post installation & W-beam bolting crew')
    );

    formulaNotes.push(
      `Total Metal Guardrail = ${r2(totalLm)} l.m. → ${panelCount} W-beam panels (3.81m) + ${postCount} GI posts.`
    );

    const marksSummary = formatMarksSummary(markBreakdown.map((b) => b.mark));
    return finalizeTakeoff(
      {
        tradeId: 'road_appurtenances',
        division: 'road_misc',
        dpwhItemCode: meta.code,
        dpwhItemTitle: meta.title,
        primaryQty: r2(totalLm),
        primaryUnit: 'l.m.',
        summaryBadge: `${r2(totalLm)} l.m. Guardrail (${panelCount} panels)`,
        marksSummary,
        markBreakdown,
        formulaNotes,
        materials,
        labor,
        equipment,
      },
      ctx
    );
  }

  // --- Reflectorized Thermoplastic Pavement Markings (Item 612(1)/(2)) ---
  let totalArea = 0;
  entries.forEach((e, idx) => {
    const label = e.station.trim() || `MK ${idx + 1}`;
    const L = pos(e.lengthM);
    const W = pos(e.widthM);
    let area = 0;
    let detail = '';

    if (inputs.markingPattern === 'centerline_edge') {
      // 2 continuous 0.15m edge lines (0.30 m²/l.m.) + effective 0.10 m²/l.m. centerline
      area = L * 0.4;
      detail = `${L} l.m. × 0.40 m²/l.m. (2 edge + centerline) = ${r2(area)} m²`;
    } else if (inputs.markingPattern === 'centerline_only') {
      area = L * 0.15;
      detail = `${L} l.m. × 0.15 m²/l.m. centerline = ${r2(area)} m²`;
    } else if (inputs.markingPattern === 'pedestrian_crossing') {
      area = pos(e.directAreaSqm) > 0 ? pos(e.directAreaSqm) : L * (W || 3.0) * 0.5;
      detail =
        pos(e.directAreaSqm) > 0
          ? `Direct pedestrian crossing = ${r2(area)} m²`
          : `Zebra bars: L ${L}m × W ${W || 3.0}m × 50% = ${r2(area)} m²`;
    } else {
      area = pos(e.directAreaSqm) > 0 ? pos(e.directAreaSqm) : L * (W || 0.15);
      detail =
        pos(e.directAreaSqm) > 0
          ? `Direct marking area = ${r2(area)} m²`
          : `L ${L}m × W ${W || 0.15}m = ${r2(area)} m²`;
    }

    totalArea += area;
    markBreakdown.push({
      id: e.id,
      mark: label,
      elementLabel: 'Thermoplastic Markings',
      qty: r2(area),
      unit: 'm²',
      detail,
    });
  });

  const grossArea = totalArea * wasteFactor;
  const totalPowderKg = grossArea * 4.5; // DPWH standard 4.5 kg/m² @ 3.2mm thickness
  const dpwhCode =
    inputs.markingColor === 'white_612_1'
      ? 'Item 612(1)'
      : inputs.markingColor === 'yellow_612_2'
        ? 'Item 612(2)'
        : 'Item 612(1)/(2)';
  const dpwhTitle =
    inputs.markingColor === 'white_612_1'
      ? 'Reflectorized Thermoplastic Pavement Markings (White)'
      : inputs.markingColor === 'yellow_612_2'
        ? 'Reflectorized Thermoplastic Pavement Markings (Yellow)'
        : 'Reflectorized Thermoplastic Pavement Markings (White & Yellow)';

  if (inputs.markingColor === 'white_612_1') {
    materials.push(
      makeMaterial(
        ctx,
        'road_thermo_white_kg',
        totalPowderKg,
        '4.5 kg/m² white thermoplastic powder @ 3.2mm'
      )
    );
  } else if (inputs.markingColor === 'yellow_612_2') {
    materials.push(
      makeMaterial(
        ctx,
        'road_thermo_yellow_kg',
        totalPowderKg,
        '4.5 kg/m² yellow thermoplastic powder @ 3.2mm'
      )
    );
  } else {
    materials.push(
      makeMaterial(
        ctx,
        'road_thermo_white_kg',
        totalPowderKg * 0.7,
        'White thermoplastic (edge lines / crosswalks — 70%)'
      ),
      makeMaterial(
        ctx,
        'road_thermo_yellow_kg',
        totalPowderKg * 0.3,
        'Yellow thermoplastic (centerline / hazard — 30%)'
      )
    );
  }

  materials.push(
    makeMaterial(ctx, 'road_glass_beads_kg', grossArea * 0.4, '0.40 kg/m² drop-on glass beads'),
    makeMaterial(ctx, 'road_thermo_primer_l', grossArea * 0.2, '0.20 L/m² concrete tack primer')
  );

  labor.push(
    makeLabor(ctx, 'labor_road_marking_sqm', totalArea, 'Surface cleaning, pre-marking & applicator crew')
  );
  equipment.push(
    makeEquipment(
      ctx,
      'equip_road_thermo_sqm',
      totalArea,
      'Thermoplastic pre-heater kettle, applicator shoe & air blower'
    )
  );

  formulaNotes.push(
    `Total Marking Area = ${r2(totalArea)} m² (${ROAD_MARKING_PATTERN_LABELS[inputs.markingPattern]}).`,
    `DPWH Item 612 dosage (@ 3.2mm): 4.5 kg/m² thermoplastic powder + 0.40 kg/m² glass beads + 0.20 L/m² primer.`
  );

  const marksSummary = formatMarksSummary(markBreakdown.map((b) => b.mark));

  return finalizeTakeoff(
    {
      tradeId: 'road_appurtenances',
      division: 'road_misc',
      dpwhItemCode: dpwhCode,
      dpwhItemTitle: dpwhTitle,
      primaryQty: r2(totalArea),
      primaryUnit: 'm²',
      summaryBadge: `${r2(totalArea)} m² Markings`,
      marksSummary,
      markBreakdown,
      formulaNotes,
      materials,
      labor,
      equipment,
    },
    ctx
  );
}

/**
 * Splits a multi-station road schedule into individual 1-segment BOQ items.
 */
export function splitRoadScheduleByMark(
  tradeId:
    | 'road_general'
    | 'road_earthworks'
    | 'road_base'
    | 'road_pavement'
    | 'road_drainage'
    | 'road_appurtenances',
  inputs: AnyTradeInputs,
  baseTitle: string
): { mark: string; title: string; inputs: AnyTradeInputs }[] {
  const prefix = baseTitle.trim();
  const makeTitle = (mark: string, desc: string) =>
    prefix ? `${prefix} — ${mark} (${desc})` : `${mark} — ${desc}`;

  switch (tradeId) {
    case 'road_general':
      return [
        {
          mark: 'Part A/B',
          title: prefix || 'Part A/B — Road General Requirements',
          inputs,
        },
      ];
    case 'road_earthworks': {
      const v = inputs as RoadEarthworksInputs;
      const meta = ROAD_EARTHWORK_LABELS[v.workType];
      return getRoadEarthworkEntries(v).map((e) => ({
        mark: e.station,
        title: makeTitle(e.station, meta.short),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'road_base': {
      const v = inputs as RoadBaseInputs;
      const meta = ROAD_BASE_LABELS[v.courseType];
      return getRoadBaseEntries(v).map((e) => ({
        mark: e.station,
        title: makeTitle(e.station, `${meta.short} (${e.thicknessM}m)`),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'road_pavement': {
      const v = inputs as RoadPavementInputs;
      const desc =
        v.pavementType === 'pccp_311'
          ? `PCCP ${v.pccpThicknessM.toFixed(2)}m`
          : `Asphalt ${v.asphaltThicknessMm}mm`;
      return getRoadPavementEntries(v).map((e) => ({
        mark: e.station,
        title: makeTitle(e.station, desc),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'road_drainage': {
      const v = inputs as RoadDrainageInputs;
      const desc =
        v.drainageType === 'rcpc_500'
          ? `RCPC ${v.rcpcDiameterMm}mm Ø`
          : ROAD_DRAINAGE_LABELS[v.drainageType].short;
      return getRoadDrainageEntries(v).map((e) => ({
        mark: e.station,
        title: makeTitle(e.station, desc),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'road_appurtenances': {
      const v = inputs as RoadAppurtenancesInputs;
      const meta = ROAD_APPURTENANCE_LABELS[v.appurtenanceType];
      return getRoadAppurtenanceEntries(v).map((e) => ({
        mark: e.station,
        title: makeTitle(e.station, meta.short),
        inputs: { ...v, entries: [e] },
      }));
    }
  }
}
