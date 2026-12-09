import type {
  AnyTradeInputs,
  AreaScheduleEntry,
  CeilingDrywallInputs,
  ConcreteElementType,
  ConcreteEntry,
  ConcreteInputs,
  CustomBoqInputs,
  CustomBoqLineEntry,
  EarthworksElementType,
  EarthworksEntry,
  EarthworksInputs,
  EquipmentLine,
  FormworksElementType,
  FormworksEntry,
  FormworksInputs,
  LaborLine,
  MarkBreakdownLine,
  MasonryEntry,
  MasonryInputs,
  MasonryWallType,
  MaterialLine,
  PaintingInputs,
  RebarElementType,
  RebarEntry,
  RebarInputs,
  RoadAppurtenancesInputs,
  RoadBaseInputs,
  RoadDrainageInputs,
  RoadEarthworksInputs,
  RoadGeneralInputs,
  RoadPavementInputs,
  RoofingEntry,
  RoofingInputs,
  RoomEntry,
  RoomFinishesInputs,
  TakeoffResult,
  TilingInputs,
  TradeId,
  WallBuilderOptions,
  WallOpening,
} from '../types/estimator';
import { formatRebarPriceName, formatSteelGradeShort, resolvePriceCostKind } from '../data/phPriceBook';
import {
  calcClosedTieGeometry,
  calcSlabRebarDetailing,
  calcStirrupsPerMember,
  calcWallFootingRebarDetailing,
  classifySlabBehavior,
  resolveRebarModeForElement,
} from './rebarDetailing';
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
  WHOLE_UNITS,
} from './calcHelpers';
import { applyAdjustments, getAdjustments } from './adjustments';
import {
  calcRoadAppurtenances,
  calcRoadBase,
  calcRoadDrainage,
  calcRoadEarthworks,
  calcRoadGeneral,
  calcRoadPavement,
  splitRoadScheduleByMark,
} from './roadCalculators';

export type { CalcContext };

export const EARTHWORKS_TYPE_LABELS: Record<EarthworksElementType, string> = {
  footing: 'Isolated Footing',
  wall_footing: 'Wall Footing (Continuous)',
  tie_beam_trench: 'Tie Beam Trench',
  slab_bedding: 'Slab Bedding',
  septic_cistern: 'Septic / Cistern',
  general: 'General Area',
};

export const CONCRETE_TYPE_LABELS: Record<ConcreteElementType, string> = {
  footing: 'Isolated Footing',
  wall_footing: 'Wall Footing (Continuous)',
  column: 'Column',
  circular_column: 'Circular Column',
  beam: 'Beam / Girder',
  slab: 'Slab',
  wall: 'RC Wall / Retaining',
  direct: 'Direct Volume',
};

export const REBAR_TYPE_LABELS: Record<RebarElementType, string> = {
  column: 'Column',
  beam: 'Beam / Girder',
  footing: 'Isolated Footing',
  wall_footing: 'Wall Footing (Continuous)',
  slab: 'Slab',
  wall: 'RC Wall',
  direct: 'Bar Schedule',
};

export const FORMWORKS_TYPE_LABELS: Record<FormworksElementType, string> = {
  column: 'Column (4 Sides)',
  beam: 'Beam (Soffit + 2 Sides)',
  slab_soffit: 'Slab Soffit',
  footing: 'Isolated Footing (4 Sides)',
  wall_footing: 'Wall Footing (2 Sides)',
  wall_2side: 'RC Wall (2 Sides)',
  direct_area: 'Direct Contact m²',
};

export const MASONRY_WALL_LABELS: Record<MasonryWallType, string> = {
  exterior_wall: 'Exterior Wall',
  interior_partition: 'Interior Partition',
  firewall: 'Firewall',
  fence: 'Perimeter Fence',
  parapet: 'Parapet / Plantbox',
};

const REBAR_UNIT_WEIGHT: Record<number, number> = {
  10: 0.617,
  12: 0.888,
  16: 1.578,
  20: 2.466,
  25: 3.854,
  28: 4.834,
  32: 6.313,
};

const REBAR_PRICE_ID: Record<number, string> = {
  10: 'rebar_10mm_kg',
  12: 'rebar_12mm_kg',
  16: 'rebar_16mm_kg',
  20: 'rebar_20mm_kg',
  25: 'rebar_25mm_kg',
  28: 'rebar_28mm_kg',
  32: 'rebar_32mm_kg',
};

const CONCRETE_MIX = {
  AA: { label: 'Class AA (1:1.5:3 — 4000 psi)', cement: 12.0, sand: 0.5, gravel: 1.0, rmcId: 'rmc_4000psi_m3' },
  A: { label: 'Class A (1:2:4 — 3000 psi)', cement: 9.0, sand: 0.5, gravel: 1.0, rmcId: 'rmc_3000psi_m3' },
  B: { label: 'Class B (1:2.5:5 — 2500 psi)', cement: 7.5, sand: 0.5, gravel: 1.0, rmcId: 'rmc_2500psi_m3' },
  C: { label: 'Class C (1:3:6 — 2000 psi)', cement: 6.0, sand: 0.5, gravel: 1.0, rmcId: 'rmc_2500psi_m3' },
} as const;

const CHB_MORTAR = {
  '4': { label: '4" (100mm) CHB', cement: 0.522, sand: 0.0435, priceId: 'chb_4_pc' },
  '5': { label: '5" (125mm) CHB', cement: 0.75, sand: 0.0625, priceId: 'chb_5_pc' },
  '6': { label: '6" (150mm) CHB', cement: 1.018, sand: 0.0844, priceId: 'chb_6_pc' },
} as const;

const TILE_SIZES: Record<
  Exclude<TilingInputs['tileSizeKey'], 'custom'>,
  { wCm: number; hCm: number; priceId: string; label: string }
> = {
  '30x30': { wCm: 30, hCm: 30, priceId: 'tile_30x30_pc', label: '30×30 cm' },
  '40x40': { wCm: 40, hCm: 40, priceId: 'tile_40x40_pc', label: '40×40 cm' },
  '30x60': { wCm: 30, hCm: 60, priceId: 'tile_30x60_pc', label: '30×60 cm' },
  '60x60': { wCm: 60, hCm: 60, priceId: 'tile_60x60_pc', label: '60×60 cm' },
  '60x120': { wCm: 60, hCm: 120, priceId: 'tile_60x120_pc', label: '60×120 cm' },
  '20x100': { wCm: 20, hCm: 100, priceId: 'tile_20x100_pc', label: '20×100 cm' },
};

// --- Entry Normalizers (Backward compatible with legacy single-entry inputs) ---

export function getEarthworksEntries(inputs: EarthworksInputs): EarthworksEntry[] {
  if (Array.isArray(inputs.entries)) return inputs.entries;
  return [
    {
      id: 'ew_1',
      mark: inputs.workType === 'gravel_bedding' ? 'GB1' : 'F1',
      elementType: inputs.workType === 'gravel_bedding' ? 'slab_bedding' : 'footing',
      length: inputs.length,
      width: inputs.width,
      depth: inputs.depth,
      count: inputs.count,
    },
  ];
}

export function getConcreteEntries(inputs: ConcreteInputs): ConcreteEntry[] {
  if (Array.isArray(inputs.entries)) return inputs.entries;
  const elementType: ConcreteElementType =
    inputs.shape === 'column_beam'
      ? 'column'
      : inputs.shape === 'circular_column'
        ? 'circular_column'
        : inputs.shape === 'direct'
          ? 'direct'
          : 'slab';
  return [
    {
      id: 'conc_1',
      mark: elementType === 'column' || elementType === 'circular_column' ? 'C1' : elementType === 'direct' ? 'STR1' : 'S1',
      elementType,
      length: inputs.length,
      width: inputs.width,
      thickness: inputs.thickness,
      diameter: inputs.diameter,
      directVolume: inputs.directVolume,
      count: inputs.count,
    },
  ];
}

export function getRebarEntries(inputs: RebarInputs): RebarEntry[] {
  if (Array.isArray(inputs.entries)) {
    return inputs.entries.map((entry) => {
      const expectedMode = resolveRebarModeForElement(entry.elementType);
      return entry.mode === expectedMode ? entry : { ...entry, mode: expectedMode };
    });
  }
  const elementType: RebarElementType =
    inputs.mode === 'column_beam'
      ? 'column'
      : inputs.mode === 'wall_footing'
        ? 'wall_footing'
        : inputs.mode === 'direct_bar'
          ? 'direct'
          : 'slab';
  return [
    {
      id: 'rb_1',
      mark:
        elementType === 'column'
          ? 'C1'
          : elementType === 'wall_footing'
            ? 'WF1'
            : elementType === 'slab'
              ? 'S1'
              : 'RB1',
      elementType,
      mode: resolveRebarModeForElement(elementType),
      length: inputs.length,
      width: inputs.width,
      spacingX: inputs.spacingX,
      spacingY: inputs.spacingY,
      layers: inputs.layers,
      memberLength: inputs.memberLength,
      memberCount: inputs.mode === 'slab_mesh' || inputs.mode === 'wall_footing' ? 1 : inputs.memberCount,
      mainBarCount: inputs.mainBarCount,
      coreWidth: inputs.coreWidth,
      coreDepth: inputs.coreDepth,
      stirrupSpacing: inputs.stirrupSpacing,
      stirrupSizeMm: inputs.stirrupSizeMm,
      cutLength: inputs.cutLength,
      cutCount: inputs.cutCount,
      barSizeMm: inputs.barSizeMm,
    },
  ];
}

export function getFormworksEntries(inputs: FormworksInputs): FormworksEntry[] {
  if (Array.isArray(inputs.entries)) return inputs.entries;
  const defaultMark =
    inputs.elementType === 'column'
      ? 'C1'
      : inputs.elementType === 'beam'
        ? 'B1'
        : inputs.elementType === 'slab_soffit'
          ? 'S1'
          : 'FW1';
  return [
    {
      id: 'fw_1',
      mark: defaultMark,
      elementType: inputs.elementType,
      width: inputs.width,
      depth: inputs.depth,
      lengthOrHeight: inputs.lengthOrHeight,
      directArea: inputs.directArea,
      count: inputs.count,
    },
  ];
}

export function getMasonryEntries(inputs: MasonryInputs): MasonryEntry[] {
  if (Array.isArray(inputs.entries)) return inputs.entries;
  return [
    {
      id: 'chb_1',
      mark: 'W1',
      wallType: inputs.chbSize === '6' ? 'exterior_wall' : 'interior_partition',
      length: inputs.length,
      height: inputs.height,
      openingsArea: inputs.openingsArea,
      count: inputs.count,
    },
  ];
}

export function getTilingEntries(inputs: TilingInputs): AreaScheduleEntry[] {
  if (Array.isArray(inputs.entries)) return inputs.entries;
  return [
    {
      id: 'tile_1',
      mark: 'T1',
      label: 'Main Floor',
      inputMode: inputs.inputMode,
      length: inputs.length,
      widthOrHeight: inputs.width,
      deductionArea: inputs.deductionArea,
      directArea: inputs.directArea,
      count: inputs.count,
    },
  ];
}

export function getPaintingEntries(inputs: PaintingInputs): AreaScheduleEntry[] {
  if (Array.isArray(inputs.entries)) return inputs.entries;
  return [
    {
      id: 'pnt_1',
      mark: 'P1',
      label: 'Wall / Surface',
      inputMode: inputs.inputMode,
      length: inputs.length,
      widthOrHeight: inputs.height,
      deductionArea: inputs.openingsArea,
      directArea: inputs.directArea,
      count: inputs.count,
    },
  ];
}

export function getCeilingEntries(inputs: CeilingDrywallInputs): AreaScheduleEntry[] {
  if (Array.isArray(inputs.entries)) return inputs.entries;
  return [
    {
      id: 'cl_1',
      mark: inputs.mode === 'ceiling' ? 'CL1' : 'DW1',
      label: inputs.mode === 'ceiling' ? 'Main Ceiling' : 'Partition Wall',
      inputMode: 'dimensions',
      length: inputs.length,
      widthOrHeight: inputs.widthOrHeight,
      deductionArea: inputs.openingsArea,
      directArea: 0,
      count: inputs.count,
    },
  ];
}

export function getRoofingEntries(inputs: RoofingInputs): RoofingEntry[] {
  if (Array.isArray(inputs.entries)) return inputs.entries;
  return [
    {
      id: 'rf_1',
      mark: 'R1',
      roofStyle: inputs.roofStyle,
      planLength: inputs.planLength,
      planWidth: inputs.planWidth,
      pitchDeg: inputs.pitchDeg,
    },
  ];
}

export function getCustomBoqEntries(inputs: CustomBoqInputs): CustomBoqLineEntry[] {
  if (Array.isArray(inputs.entries)) return inputs.entries;
  return [];
}

// --- 1. EARTHWORKS ---
export function calcEarthworks(inputs: EarthworksInputs, ctx: CalcContext): TakeoffResult {
  const entries = getEarthworksEntries(inputs);
  const wasteFactor = 1 + pos(inputs.wastePct) / 100;
  const swellFactor =
    inputs.soilType === 'clay' ? 1.3 : inputs.soilType === 'sand_gravel' ? 1.15 : 1.25;
  const shrinkFactor =
    inputs.soilType === 'clay' ? 1.25 : inputs.soilType === 'sand_gravel' ? 1.12 : 1.2;

  let netVol = 0;
  const markBreakdown: MarkBreakdownLine[] = entries.map((e) => {
    const cnt = Math.max(1, pos(e.count));
    const vol = pos(e.length) * pos(e.width) * pos(e.depth) * cnt;
    netVol += vol;
    return {
      id: e.id,
      mark: e.mark || 'EW',
      elementLabel: EARTHWORKS_TYPE_LABELS[e.elementType],
      qty: r2(vol),
      unit: 'm³',
      detail: `${e.length}×${e.width}×${e.depth}m × ${cnt}`,
    };
  });

  const marksSummary = formatMarksSummary(markBreakdown.map((m) => m.mark));
  const markPrefix = entries.length > 1 ? `${entries.length} marks (${marksSummary}) • ` : '';

  const materials: MaterialLine[] = [];
  const labor: LaborLine[] = [];
  const equipment: EquipmentLine[] = [];
  const formulaNotes: string[] = [];

  if (inputs.workType === 'excavation') {
    const looseVol = r2(netVol * swellFactor);
    labor.push(makeLabor(ctx, 'labor_earthworks_m3', netVol, 'Excavation & trimming to grade'));
    if (inputs.useEquipment) {
      equipment.push(makeEquipment(ctx, 'equip_compactor_m3', netVol, 'Mini-backhoe / mechanical assist'));
    }
    formulaNotes.push(
      `Combined net bank volume across ${entries.length} mark(s) = ${r2(netVol)} m³.`,
      `Estimated loose hauling volume = ${looseVol} m³ (${Math.round((swellFactor - 1) * 100)}% soil swell factor).`
    );
    return finalizeTakeoff(
      {
        tradeId: 'earthworks',
        division: 'civil',
        dpwhItemCode: 'Item 803',
        dpwhItemTitle: 'Structure Excavation (Common Soil)',
        primaryQty: r2(netVol),
        primaryUnit: 'm³',
        summaryBadge: `${markPrefix}${r2(netVol)} m³ Bank (${looseVol} m³ Loose)`,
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

  if (inputs.workType === 'backfill') {
    const requiredFill = netVol * shrinkFactor * wasteFactor;
    materials.push(
      makeMaterial(
        ctx,
        'selected_fill_m3',
        requiredFill,
        `Includes ${Math.round((shrinkFactor - 1) * 100)}% compaction shrinkage + ${inputs.wastePct}% waste`
      )
    );
    labor.push(makeLabor(ctx, 'labor_earthworks_m3', netVol, 'Layer spreading, watering & compaction'));
    if (inputs.useEquipment) {
      equipment.push(makeEquipment(ctx, 'equip_compactor_m3', netVol, 'Plate compactor / tamping rammer'));
    }
    formulaNotes.push(
      `Compacted net volume across ${entries.length} mark(s) = ${r2(netVol)} m³; loose delivery = ${r2(requiredFill)} m³.`,
      `Shrinkage factor applied: ${shrinkFactor.toFixed(2)}× (${inputs.soilType.replace('_', ' ')}).`
    );
    return finalizeTakeoff(
      {
        tradeId: 'earthworks',
        division: 'civil',
        dpwhItemCode: 'Item 804(1)b',
        dpwhItemTitle: 'Embankment / Backfill from Borrow',
        primaryQty: r2(netVol),
        primaryUnit: 'm³',
        summaryBadge: `${markPrefix}${r2(netVol)} m³ Compacted Fill`,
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

  const grossGravel = netVol * wasteFactor;
  materials.push(makeMaterial(ctx, 'gravel_34_m3', grossGravel, `3/4" crushed gravel bedding (+${inputs.wastePct}% waste)`));
  labor.push(makeLabor(ctx, 'labor_earthworks_m3', netVol, 'Gravel spreading, leveling & tamping'));
  if (inputs.useEquipment) {
    equipment.push(makeEquipment(ctx, 'equip_compactor_m3', netVol, 'Plate compactor bedding consolidation'));
  }
  formulaNotes.push(
    `Gravel bedding net volume across ${entries.length} mark(s) = ${r2(netVol)} m³; order = ${r2(grossGravel)} m³ (+${inputs.wastePct}% waste).`
  );
  return finalizeTakeoff(
    {
      tradeId: 'earthworks',
      division: 'civil',
      dpwhItemCode: 'Item 804(4)',
      dpwhItemTitle: 'Gravel Fill / Bedding',
      primaryQty: r2(netVol),
      primaryUnit: 'm³',
      summaryBadge: `${markPrefix}${r2(netVol)} m³ Gravel Bedding`,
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

// --- 2. CONCRETE ---
export function calcConcreteEntryVol(e: ConcreteEntry): { vol: number; detail: string } {
  const cnt = Math.max(1, pos(e.count));
  if (e.elementType === 'circular_column') {
    const r = pos(e.diameter) / 2;
    const vol = Math.PI * r * r * pos(e.length) * cnt;
    return { vol, detail: `Ø${e.diameter}m × ${e.length}m Ht × ${cnt}` };
  }
  if (e.elementType === 'direct') {
    const vol = pos(e.directVolume) * cnt;
    return { vol, detail: `${e.directVolume} m³ × ${cnt}` };
  }
  if (e.elementType === 'column' || e.elementType === 'beam') {
    const vol = pos(e.width) * pos(e.thickness) * pos(e.length) * cnt;
    return { vol, detail: `${e.width}×${e.thickness}m × ${e.length}m × ${cnt}` };
  }
  // footing, wall_footing, slab, wall
  const vol = pos(e.length) * pos(e.width) * pos(e.thickness) * cnt;
  if (e.elementType === 'wall_footing') {
    return {
      vol,
      detail: `Cont. ${e.length}m × ${e.width}m × ${e.thickness}m${cnt > 1 ? ` × ${cnt}` : ''}`,
    };
  }
  if (e.elementType === 'slab' && pos(e.length) > 0 && pos(e.width) > 0) {
    const cls = classifySlabBehavior(e.length, e.width);
    const wayTag = cls.behavior === 'one_way' ? '1-Way' : '2-Way';
    return {
      vol,
      detail: `${e.length}×${e.width}×${e.thickness}m × ${cnt} (${wayTag}, L/S ${cls.aspectRatio.toFixed(2)})`,
    };
  }
  return { vol, detail: `${e.length}×${e.width}×${e.thickness}m × ${cnt}` };
}

export function calcConcrete(inputs: ConcreteInputs, ctx: CalcContext): TakeoffResult {
  const entries = getConcreteEntries(inputs);
  let netVol = 0;

  const markBreakdown: MarkBreakdownLine[] = entries.map((e) => {
    const { vol, detail } = calcConcreteEntryVol(e);
    netVol += vol;
    return {
      id: e.id,
      mark: e.mark || 'CONC',
      elementLabel: CONCRETE_TYPE_LABELS[e.elementType],
      qty: r2(vol),
      unit: 'm³',
      detail,
    };
  });

  const grossVol = netVol * (1 + pos(inputs.wastePct) / 100);
  const mix = CONCRETE_MIX[inputs.mixClass];
  const marksSummary = formatMarksSummary(markBreakdown.map((m) => m.mark));
  const markPrefix = entries.length > 1 ? `${entries.length} marks (${marksSummary}) • ` : '';

  const materials: MaterialLine[] = [];
  const labor: LaborLine[] = [];
  const equipment: EquipmentLine[] = [];
  const formulaNotes: string[] = [
    `Combined net concrete volume (${entries.length} mark${entries.length > 1 ? 's' : ''}) = ${r2(netVol)} m³; gross w/ ${inputs.wastePct}% waste = ${r2(grossVol)} m³.`,
  ];

  if (inputs.useReadyMix) {
    materials.push(makeMaterial(ctx, mix.rmcId, grossVol, `${mix.label} batched delivery`));
    labor.push(makeLabor(ctx, 'labor_concrete_rmc_m3', netVol, 'Placement, vibration, screeding & curing'));
    equipment.push(makeEquipment(ctx, 'equip_concrete_mixer_m3', r2(netVol * 0.45), 'Concrete vibrator & finishing tools'));
    formulaNotes.push(`Ready-Mix mode: ${mix.label}, ordered at ${r2(grossVol)} m³.`);
  } else {
    materials.push(
      makeMaterial(ctx, 'cement_portland_40kg', grossVol * mix.cement, `${mix.cement} bags/m³ (Fajardo 40 kg)`),
      makeMaterial(ctx, 'sand_washed_m3', grossVol * mix.sand, `${mix.sand} m³/m³ concrete`),
      makeMaterial(ctx, 'gravel_34_m3', grossVol * mix.gravel, `${mix.gravel} m³/m³ concrete`)
    );
    labor.push(makeLabor(ctx, 'labor_concrete_m3', netVol, 'Site mixing, hauling, pouring & curing'));
    equipment.push(makeEquipment(ctx, 'equip_concrete_mixer_m3', netVol, '1-bagger concrete mixer & vibrator'));
    formulaNotes.push(
      `Fajardo 40 kg Table 1-2 (${mix.label}): ${mix.cement} bags cement, ${mix.sand} m³ sand, ${mix.gravel} m³ gravel per m³.`
    );
  }

  return finalizeTakeoff(
    {
      tradeId: 'concrete',
      division: 'structural',
      dpwhItemCode: 'Item 900',
      dpwhItemTitle: `Structural Concrete (${mix.label})`,
      primaryQty: r2(netVol),
      primaryUnit: 'm³',
      summaryBadge: `${markPrefix}${r2(netVol)} m³ • Class ${inputs.mixClass}${inputs.useReadyMix ? ' RMC' : ''}`,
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

// --- 3. REINFORCING STEEL BARS (REBAR) ---
export function calcRebarEntryStats(
  e: RebarEntry,
  spliceWastePct: number,
  commercialLength: number
): {
  totalKg: number;
  byBarSizeMeters: Record<number, number>;
  detail: string;
} {
  const wasteFactor = 1 + pos(spliceWastePct) / 100;
  const commLen = Math.max(1, commercialLength);
  const byBarSizeMeters: Record<number, number> = {};
  const addMeters = (mm: number, m: number) => {
    if (m > 0) byBarSizeMeters[mm] = (byBarSizeMeters[mm] ?? 0) + m;
  };

  let detail = '';
  const effectiveMode = resolveRebarModeForElement(e.elementType);

  if (effectiveMode === 'wall_footing') {
    const wfDet = calcWallFootingRebarDetailing(e);
    const pcsParts: string[] = [];
    const sortedMm = Object.keys(wfDet.byBarSizeMetersRaw)
      .map(Number)
      .sort((a, b) => b - a);
    for (const mm of sortedMm) {
      const grossM = wfDet.byBarSizeMetersRaw[mm] * wasteFactor;
      addMeters(mm, grossM);
      const pcs = grossM > 0 ? Math.ceil(grossM / commLen) : 0;
      pcsParts.push(sortedMm.length > 1 ? `${pcs}×${mm}mm` : `${pcs} pcs`);
    }
    const pcsStr = pcsParts.length > 0 ? pcsParts.join(' + ') : '0 pcs';
    detail = `${wfDet.detailSummary} → ${pcsStr} (${commLen}m)`;
  } else if (effectiveMode === 'slab_mesh') {
    const slabDet = calcSlabRebarDetailing(e);
    const pcsParts: string[] = [];
    const sortedMm = Object.keys(slabDet.byBarSizeMetersRaw)
      .map(Number)
      .sort((a, b) => b - a);
    for (const mm of sortedMm) {
      const grossM = slabDet.byBarSizeMetersRaw[mm] * wasteFactor;
      addMeters(mm, grossM);
      const pcs = grossM > 0 ? Math.ceil(grossM / commLen) : 0;
      pcsParts.push(sortedMm.length > 1 ? `${pcs}×${mm}mm` : `${pcs} pcs`);
    }
    const pcsStr = pcsParts.length > 0 ? pcsParts.join(' + ') : '0 pcs';
    detail = `${slabDet.detailSummary} → ${pcsStr} (${commLen}m)`;
  } else if (effectiveMode === 'column_beam') {
    const mLen = pos(e.memberLength);
    const mCount = Math.max(1, pos(e.memberCount));
    const mainMeters = mLen * Math.max(1, pos(e.mainBarCount)) * mCount * wasteFactor;
    addMeters(e.barSizeMm, mainMeters);

    const tieGeom = calcClosedTieGeometry(e.coreWidth, e.coreDepth, e.stirrupSizeMm, true);
    const stirrupStats = calcStirrupsPerMember(e);
    const tiesPerMember = stirrupStats.totalPerMember;
    const stirrupMeters = tieGeom.cutLengthM * tiesPerMember * mCount * wasteFactor;
    addMeters(e.stirrupSizeMm, stirrupMeters);

    const mainPcs = mainMeters > 0 ? Math.ceil(mainMeters / commLen) : 0;
    const tiePcs = stirrupMeters > 0 ? Math.ceil(stirrupMeters / commLen) : 0;
    detail = `${e.mainBarCount}-${e.barSizeMm}mm (${mainPcs} pcs) + ${tiesPerMember}×${e.stirrupSizeMm}mm ties [${stirrupStats.shortNotation}] (${tiePcs} pcs) × ${mCount}`;
  } else {
    const grossMeters = pos(e.cutLength) * pos(e.cutCount) * wasteFactor;
    addMeters(e.barSizeMm, grossMeters);
    const pcs = grossMeters > 0 ? Math.ceil(grossMeters / commLen) : 0;
    detail = `${e.cutCount} × ${e.cutLength}m (${e.barSizeMm}mm) → ${pcs} pcs (${commLen}m)`;
  }

  let totalKg = 0;
  for (const [mmStr, m] of Object.entries(byBarSizeMeters)) {
    const mm = Number(mmStr);
    totalKg += m * (REBAR_UNIT_WEIGHT[mm] ?? 0.888);
  }

  return { totalKg, byBarSizeMeters, detail };
}

export function calcRebar(inputs: RebarInputs, ctx: CalcContext): TakeoffResult {
  const entries = getRebarEntries(inputs);
  const commLen = Math.max(1, inputs.commercialLength);
  const combinedMetersByMm: Record<number, number> = {};
  const markBreakdown: MarkBreakdownLine[] = [];
  let totalKg = 0;

  for (const e of entries) {
    const stats = calcRebarEntryStats(e, inputs.spliceWastePct, commLen);
    totalKg += stats.totalKg;
    for (const [mmStr, meters] of Object.entries(stats.byBarSizeMeters)) {
      const mm = Number(mmStr);
      combinedMetersByMm[mm] = (combinedMetersByMm[mm] ?? 0) + meters;
    }
    markBreakdown.push({
      id: e.id,
      mark: e.mark || 'RB',
      elementLabel: REBAR_TYPE_LABELS[e.elementType],
      qty: r2(stats.totalKg),
      unit: 'kg',
      detail: stats.detail,
    });
  }

  const materials: MaterialLine[] = [];
  const barSummaryParts: string[] = [];
  const sortedBarSizes = Object.keys(combinedMetersByMm)
    .map(Number)
    .sort((a, b) => b - a);

  for (const mm of sortedBarSizes) {
    const meters = combinedMetersByMm[mm];
    const unitW = REBAR_UNIT_WEIGHT[mm] ?? 0.888;
    const kg = meters * unitW;
    const pcs = meters > 0 ? Math.ceil(meters / commLen) : 0;
    barSummaryParts.push(`${pcs} pcs (${mm}mm)`);
    materials.push(
      makeMaterial(
        ctx,
        REBAR_PRICE_ID[mm] ?? 'rebar_12mm_kg',
        kg,
        `${r2(meters)} m → order ${pcs} pcs @ ${commLen}m (${unitW} kg/m)`
      )
    );
  }

  const tieWireKg = totalKg * pos(inputs.tieWireFactor);
  materials.push(
    makeMaterial(
      ctx,
      'tie_wire_16_kg',
      tieWireKg,
      `${r2(inputs.tieWireFactor * 100)}% of rebar weight (PH standard #16 G.I.)`
    )
  );

  const marksSummary = formatMarksSummary(markBreakdown.map((m) => m.mark));
  const markPrefix = entries.length > 1 ? `${entries.length} marks (${marksSummary}) • ` : '';

  const formulaNotes = [
    `Bar schedule across ${entries.length} mark(s) with ${inputs.spliceWastePct}% splice/hook allowance @ ${commLen}m commercial bars.`,
    ...sortedBarSizes.map((mm) => {
      const meters = combinedMetersByMm[mm];
      const pcs = Math.ceil(meters / commLen);
      return `${mm}mm Deformed Bar: ${r2(meters)} m (${r2(meters * (REBAR_UNIT_WEIGHT[mm] ?? 0.888))} kg) → ${pcs} pcs @ ${commLen}m.`;
    }),
  ];

  const labor = [makeLabor(ctx, 'labor_rebar_kg', totalKg, 'Cutting, bending, assembly & tying')];
  const equipment = [makeEquipment(ctx, 'equip_bar_cutter_kg', totalKg, 'Bar cutter & bar bender allowance')];

  return finalizeTakeoff(
    {
      tradeId: 'rebar',
      division: 'structural',
      dpwhItemCode: 'Item 902',
      dpwhItemTitle: `Reinforcing Steel (Deformed, ${formatSteelGradeShort(ctx.steelGrade)})`,
      primaryQty: r2(totalKg),
      primaryUnit: 'kg',
      summaryBadge: `${markPrefix}${r2(totalKg)} kg • ${barSummaryParts.join(' + ')}`,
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

// --- 4. FORMWORKS ---
export function calcFormworksEntryArea(e: FormworksEntry): {
  area: number;
  lumberFactor: number;
  detail: string;
} {
  const cnt = Math.max(1, pos(e.count));
  if (e.elementType === 'column') {
    const area = 2 * (pos(e.width) + pos(e.depth)) * pos(e.lengthOrHeight) * cnt;
    return { area, lumberFactor: 4.2, detail: `2×(${e.width}+${e.depth}) × ${e.lengthOrHeight}m × ${cnt}` };
  }
  if (e.elementType === 'beam') {
    const area = (pos(e.width) + 2 * pos(e.depth)) * pos(e.lengthOrHeight) * cnt;
    return { area, lumberFactor: 4.5, detail: `(${e.width}+2×${e.depth}) × ${e.lengthOrHeight}m × ${cnt}` };
  }
  if (e.elementType === 'slab_soffit') {
    const area = pos(e.width) * pos(e.lengthOrHeight) * cnt;
    return { area, lumberFactor: 4.8, detail: `${e.lengthOrHeight}×${e.width}m × ${cnt}` };
  }
  if (e.elementType === 'footing') {
    const area = 2 * (pos(e.width) + pos(e.lengthOrHeight)) * pos(e.depth) * cnt;
    return { area, lumberFactor: 3.5, detail: `2×(${e.lengthOrHeight}+${e.width}) × ${e.depth}m sides × ${cnt}` };
  }
  if (e.elementType === 'wall_footing') {
    const area = 2 * pos(e.lengthOrHeight) * pos(e.depth) * cnt;
    return {
      area,
      lumberFactor: 3.2,
      detail: `2 sides × ${e.lengthOrHeight}m × ${e.depth}m${cnt > 1 ? ` × ${cnt}` : ''}`,
    };
  }
  if (e.elementType === 'wall_2side') {
    const area = 2 * pos(e.lengthOrHeight) * pos(e.depth) * cnt;
    return { area, lumberFactor: 4.6, detail: `2 sides × ${e.lengthOrHeight}×${e.depth}m × ${cnt}` };
  }
  const area = pos(e.directArea) * cnt;
  return { area, lumberFactor: 4.2, detail: `${e.directArea} m² × ${cnt}` };
}

export function calcFormworks(inputs: FormworksInputs, ctx: CalcContext): TakeoffResult {
  const entries = getFormworksEntries(inputs);
  let contactArea = 0;
  let weightedLumberBdftBase = 0;

  const markBreakdown: MarkBreakdownLine[] = entries.map((e) => {
    const { area, lumberFactor, detail } = calcFormworksEntryArea(e);
    contactArea += area;
    weightedLumberBdftBase += area * lumberFactor;
    return {
      id: e.id,
      mark: e.mark || 'FW',
      elementLabel: FORMWORKS_TYPE_LABELS[e.elementType],
      qty: r2(area),
      unit: 'm²',
      detail,
    };
  });

  const reuses = Math.max(1, pos(inputs.reuses));
  const wasteFactor = 1 + pos(inputs.wastePct) / 100;
  const plywoodSheetArea = 1.22 * 2.44; // 2.9768 m²

  const plywoodId =
    inputs.plywoodType === 'phenolic_18'
      ? 'plywood_phenolic_18'
      : inputs.plywoodType === 'ordinary_12'
        ? 'plywood_ordinary_12'
        : 'plywood_phenolic_12';

  const sheets = (contactArea / plywoodSheetArea / reuses) * wasteFactor;
  const lumberBdft = (weightedLumberBdftBase / reuses) * wasteFactor;
  const avgLumberFactor = contactArea > 0 ? r2(weightedLumberBdftBase / contactArea) : 4.2;
  const nailsKg = contactArea * 0.28;
  const formOilLtr = contactArea * 0.08;

  const materials: MaterialLine[] = [
    makeMaterial(ctx, plywoodId, sheets, `2.98 m²/sheet ÷ ${reuses} reuse(s) + ${inputs.wastePct}% waste`),
    makeMaterial(ctx, 'form_lumber_bdft', lumberBdft, `~${avgLumberFactor} bd.ft/m² framing & shoring ÷ ${reuses} reuse(s)`),
    makeMaterial(ctx, 'cwn_nails_kg', nailsKg, '0.28 kg CWN per contact m²'),
    makeMaterial(ctx, 'form_oil_ltr', formOilLtr, '0.08 L/m² release oil'),
  ];

  const marksSummary = formatMarksSummary(markBreakdown.map((m) => m.mark));
  const markPrefix = entries.length > 1 ? `${entries.length} marks (${marksSummary}) • ` : '';

  const labor = [makeLabor(ctx, 'labor_formworks_sqm', contactArea, 'Fabrication, erection, bracing & stripping')];
  const formulaNotes = [
    `Combined formwork contact area (${entries.length} mark${entries.length > 1 ? 's' : ''}) = ${r2(contactArea)} m².`,
    `Materials amortized over ${reuses} reuse cycle(s) using 4'×8' (2.977 m²) sheets and avg ${avgLumberFactor} bd.ft/m² framing lumber.`,
  ];

  return finalizeTakeoff(
    {
      tradeId: 'formworks',
      division: 'structural',
      dpwhItemCode: 'Item 903',
      dpwhItemTitle: 'Formworks and Falseworks',
      primaryQty: r2(contactArea),
      primaryUnit: 'm²',
      summaryBadge: `${markPrefix}${r2(contactArea)} m² Contact Area (${reuses}× reuse)`,
      marksSummary,
      markBreakdown,
      formulaNotes,
      materials,
      labor,
      equipment: [],
    },
    ctx
  );
}

// --- 5. MASONRY ---
export function calcMasonry(inputs: MasonryInputs, ctx: CalcContext): TakeoffResult {
  const entries = getMasonryEntries(inputs);
  let totalGross = 0;
  let totalOpenings = 0;
  let netArea = 0;

  const openings = (inputs.openings ?? []).filter((o) => pos(o.width) > 0 && pos(o.height) > 0);
  const markBreakdown: MarkBreakdownLine[] = entries.map((e) => {
    const cnt = Math.max(1, pos(e.count));
    const gross = pos(e.length) * pos(e.height) * cnt;
    const open = pos(e.openingsArea) + wallOpeningArea(openings, e.mark) * cnt;
    const net = Math.max(0, gross - open);
    totalGross += gross;
    totalOpenings += open;
    netArea += net;
    return {
      id: e.id,
      mark: e.mark || 'W1',
      elementLabel: MASONRY_WALL_LABELS[e.wallType],
      qty: r2(net),
      unit: 'm²',
      detail: `${e.length}×${e.height}m × ${cnt}${open > 0 ? ` − ${r2(open)}m² open` : ''}`,
    };
  });

  const wasteFactor = 1 + pos(inputs.wastePct) / 100;
  const chbSpec = CHB_MORTAR[inputs.chbSize];

  const chbPcs = netArea * 12.5 * wasteFactor;
  const mortarCement = netArea * chbSpec.cement * wasteFactor;
  const mortarSand = netArea * chbSpec.sand * wasteFactor;

  const returnsArea =
    inputs.builder?.enabled && inputs.builder.plasterReturns && inputs.plasterSides > 0
      ? entries.reduce((sum, e) => {
          const cnt = Math.max(1, pos(e.count));
          return sum + openings.filter((o) => o.wallMark === e.mark).reduce((a, o) => {
            const perim = o.kind === 'door' ? 2 * pos(o.height) + pos(o.width) : 2 * (pos(o.height) + pos(o.width));
            return a + perim * CHB_THICKNESS_M[inputs.chbSize] * Math.max(1, pos(o.count));
          }, 0) * cnt;
        }, 0)
      : 0;
  const plasterArea = netArea * inputs.plasterSides + returnsArea;
  const plasterVol = plasterArea * (inputs.plasterThicknessMm / 1000);
  const plasterCement = plasterVol * 12.0 * wasteFactor;
  const plasterSand = plasterVol * 1.0 * wasteFactor;

  const totalCement = mortarCement + plasterCement;
  const totalSand = mortarSand + plasterSand;

  const materials: MaterialLine[] = [
    makeMaterial(ctx, chbSpec.priceId, chbPcs, `12.5 pcs/m² + ${inputs.wastePct}% breakage waste`),
    makeMaterial(
      ctx,
      'cement_portland_40kg',
      totalCement,
      inputs.plasterSides > 0
        ? `Mortar ${r2(mortarCement)} + Plaster (${inputs.plasterSides} side, ${inputs.plasterThicknessMm}mm) ${r2(plasterCement)} bags`
        : `Class B (1:3) CHB mortar @ ${chbSpec.cement} bags/m²`
    ),
    makeMaterial(
      ctx,
      'sand_washed_m3',
      totalSand,
      inputs.plasterSides > 0
        ? `Mortar ${r2(mortarSand)} + Plaster ${r2(plasterSand)} m³`
        : `Class B (1:3) mortar sand @ ${chbSpec.sand} m³/m²`
    ),
  ];

  const labor: LaborLine[] = [
    makeLabor(ctx, 'labor_chb_laying_sqm', netArea, `${chbSpec.label} laying & mortar core filling`),
  ];

  const formulaNotes: string[] = [
    `Combined net CHB wall area (${entries.length} wall tag${entries.length > 1 ? 's' : ''}) = ${r2(netArea)} m² (Gross ${r2(totalGross)} m² − ${r2(totalOpenings)} m² openings).`,
    `Fajardo CHB factor: 12.5 pcs/m²; ${chbSpec.label} mortar = ${chbSpec.cement} bags cement & ${chbSpec.sand} m³ sand/m².`,
  ];

  if (inputs.includeRebar && netArea > 0) {
    const rebarSpacing = Math.max(0.2, pos(inputs.rebarSpacing) || 0.6);
    const metersPerSqm = 1 / rebarSpacing + 1 / 0.6;
    const rebarMeters = netArea * metersPerSqm * 1.1;
    const rebarPcs6m = Math.ceil(rebarMeters / 6);
    const rebarKg = rebarMeters * REBAR_UNIT_WEIGHT[10];
    const tieWireKg = rebarKg * 0.015;
    materials.push(
      makeMaterial(
        ctx,
        'rebar_10mm_kg',
        rebarKg,
        `Vert @ ${rebarSpacing}m + Horiz @ 3 layers: ${r2(rebarMeters)} m → ${rebarPcs6m} pcs (6m)`
      ),
      makeMaterial(ctx, 'tie_wire_16_kg', tieWireKg, 'CHB wall steel tie wire #16')
    );
    labor.push(makeLabor(ctx, 'labor_rebar_kg', rebarKg, 'CHB dowel & horizontal rebar placement'));
    formulaNotes.push(
      `Wall reinforcement: 10mm vertical @ ${rebarSpacing}m O.C. & horizontal every 3 CHB layers (0.60m) = ${rebarPcs6m} pcs (6m).`
    );
  }

  if (inputs.plasterSides > 0 && plasterArea > 0) {
    labor.push(
      makeLabor(
        ctx,
        'labor_plastering_sqm',
        plasterArea,
        `${inputs.plasterSides}-side smooth cement plaster (${inputs.plasterThicknessMm}mm)`
      )
    );
    formulaNotes.push(
      `Plastering (${inputs.plasterSides} side${inputs.plasterSides > 1 ? 's' : ''}, ${inputs.plasterThicknessMm}mm Class B 1:3): ${r2(plasterArea)} m² = ${r2(plasterCement)} bags cement & ${r2(plasterSand)} m³ sand.`
    );
  }

  const equipment: EquipmentLine[] = [];
  let builderBadge = '';
  if (inputs.builder?.enabled) {
    const extra = buildWallExtras(inputs, entries, openings, inputs.builder, ctx);
    mergeLines(materials, extra.materials, labor, extra.labor, equipment, extra.equipment);
    formulaNotes.push(...extra.notes);
    markBreakdown.push(...extra.breakdown);
    builderBadge = extra.badge;
  }

  const marksSummary = formatMarksSummary(entries.map((m) => m.mark || 'W1'));
  const markPrefix = entries.length > 1 ? `${entries.length} walls (${marksSummary}) • ` : '';

  return finalizeTakeoff(
    {
      tradeId: 'masonry',
      division: 'architectural',
      dpwhItemCode: inputs.plasterSides > 0 ? 'Item 1046 / 1027' : 'Item 1046',
      dpwhItemTitle:
        inputs.plasterSides > 0
          ? `CHB Masonry (${chbSpec.label}) w/ Cement Plaster Finish`
          : `CHB Masonry (${chbSpec.label})`,
      primaryQty: r2(netArea),
      primaryUnit: 'm²',
      summaryBadge: `${markPrefix}${r2(netArea)} m² • ${chbSpec.label}${inputs.plasterSides > 0 ? ` + ${inputs.plasterSides}S Plaster` : ''}${builderBadge}`,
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

// Helper for area-based schedules (Tiling, Painting, Ceiling/Drywall)
function evalAreaEntry(e: AreaScheduleEntry): { area: number; perimeter: number; detail: string } {
  const cnt = Math.max(1, pos(e.count));
  if (e.inputMode === 'direct_area') {
    const area = pos(e.directArea) * cnt;
    const approxSide = Math.sqrt(Math.max(0, pos(e.directArea)));
    return {
      area,
      perimeter: 4 * approxSide * cnt,
      detail: `${e.directArea} m² × ${cnt}`,
    };
  }
  const gross = pos(e.length) * pos(e.widthOrHeight) * cnt;
  const ded = pos(e.deductionArea);
  const area = Math.max(0, gross - ded);
  const perimeter = 2 * (pos(e.length) + pos(e.widthOrHeight)) * cnt;
  return {
    area,
    perimeter,
    detail: `${e.length}×${e.widthOrHeight}m × ${cnt}${ded > 0 ? ` − ${ded}m²` : ''}`,
  };
}

// --- 6. TILING ---
export function calcTiling(inputs: TilingInputs, ctx: CalcContext): TakeoffResult {
  const entries = getTilingEntries(inputs);
  let netArea = 0;

  const markBreakdown: MarkBreakdownLine[] = entries.map((e) => {
    const { area, detail } = evalAreaEntry(e);
    netArea += area;
    return {
      id: e.id,
      mark: e.mark || 'T1',
      elementLabel: e.label || 'Tiled Zone',
      qty: r2(area),
      unit: 'm²',
      detail,
    };
  });

  const wasteFactor = 1 + pos(inputs.wastePct) / 100;
  let wCm = pos(inputs.customTileWcm) || 60;
  let hCm = pos(inputs.customTileHcm) || 60;
  let tilePriceId = 'tile_custom_pc';
  let sizeLabel = `${wCm}×${hCm} cm`;

  if (inputs.tileSizeKey !== 'custom') {
    const spec = TILE_SIZES[inputs.tileSizeKey];
    wCm = spec.wCm;
    hCm = spec.hCm;
    tilePriceId = spec.priceId;
    sizeLabel = spec.label;
  }

  const singleTileArea = (wCm / 100) * (hCm / 100);
  const tilePcs = singleTileArea > 0 ? (netArea / singleTileArea) * wasteFactor : 0;

  const materials: MaterialLine[] = [
    makeMaterial(ctx, tilePriceId, tilePcs, `${sizeLabel} (${r2(1 / singleTileArea)} pcs/m² + ${inputs.wastePct}% cut waste)`),
  ];

  if (inputs.settingMethod === 'adhesive') {
    const cov = Math.max(1, pos(inputs.adhesiveCoverageSqm));
    materials.push(
      makeMaterial(ctx, 'tile_adhesive_25kg', netArea / cov, `25 kg bag @ ${cov} m²/bag coverage`)
    );
  } else {
    materials.push(
      makeMaterial(ctx, 'cement_portland_40kg', netArea * 0.3 * wasteFactor, '25mm 1:3 mortar bed (0.30 bag/m²)'),
      makeMaterial(ctx, 'sand_washed_m3', netArea * 0.025 * wasteFactor, '25mm mortar bed sand (0.025 m³/m²)')
    );
  }

  const groutCov = Math.max(1, pos(inputs.groutCoverageSqm));
  materials.push(
    makeMaterial(ctx, 'tile_grout_2kg', netArea / groutCov, `2 kg grout pack @ ${groutCov} m²/pack`)
  );

  const marksSummary = formatMarksSummary(markBreakdown.map((m) => m.mark));
  const markPrefix = entries.length > 1 ? `${entries.length} zones (${marksSummary}) • ` : '';

  const labor = [makeLabor(ctx, 'labor_tiling_sqm', netArea, 'Layout, cutting, tile setting & grouting')];
  const formulaNotes = [
    `Combined net tiled area (${entries.length} zone${entries.length > 1 ? 's' : ''}) = ${r2(netArea)} m²; tile unit area = ${r2(singleTileArea)} m² (${sizeLabel}).`,
    `Setting method: ${inputs.settingMethod === 'adhesive' ? `Tile Adhesive (${inputs.adhesiveCoverageSqm} m²/25kg bag)` : 'Conventional 25mm Cement-Sand Mortar Bed (1:3)'}.`,
  ];

  return finalizeTakeoff(
    {
      tradeId: 'tiling',
      division: 'architectural',
      dpwhItemCode: 'Item 1018',
      dpwhItemTitle: `Ceramic / Porcelain Tile Works (${sizeLabel})`,
      primaryQty: r2(netArea),
      primaryUnit: 'm²',
      summaryBadge: `${markPrefix}${r2(netArea)} m² • ${sizeLabel} Tiles`,
      marksSummary,
      markBreakdown,
      formulaNotes,
      materials,
      labor,
      equipment: [],
    },
    ctx
  );
}

// --- 7. PAINTING ---
export function calcPainting(inputs: PaintingInputs, ctx: CalcContext): TakeoffResult {
  const entries = getPaintingEntries(inputs);
  let netArea = 0;

  const markBreakdown: MarkBreakdownLine[] = entries.map((e) => {
    const { area, detail } = evalAreaEntry(e);
    netArea += area;
    return {
      id: e.id,
      mark: e.mark || 'P1',
      elementLabel: e.label || 'Painted Surface',
      qty: r2(area),
      unit: 'm²',
      detail,
    };
  });

  const wasteFactor = 1 + pos(inputs.wastePct) / 100;
  const sysMap = {
    interior_latex: { label: 'Interior Acrylic Latex', primerCov: 25, topCov: 28, topId: 'paint_latex_top_gal' },
    exterior_elastomeric: { label: 'Exterior Elastomeric', primerCov: 22, topCov: 22, topId: 'paint_elastomeric_gal' },
    ceiling_latex: { label: 'Ceiling Flat/Semi-Gloss Latex', primerCov: 25, topCov: 28, topId: 'paint_latex_top_gal' },
    wood_steel_enamel: { label: 'Wood / Steel Enamel', primerCov: 28, topCov: 30, topId: 'paint_enamel_gal' },
  } as const;

  const sys = sysMap[inputs.system];
  const materials: MaterialLine[] = [];
  const labor: LaborLine[] = [makeLabor(ctx, 'labor_painting_sqm', netArea, `Sanding, ${inputs.primerCoats} primer + ${inputs.topcoatCoats} finish coats`)];

  if (inputs.includeSkimcoat && inputs.system !== 'wood_steel_enamel' && netArea > 0) {
    materials.push(makeMaterial(ctx, 'skimcoat_20kg', (netArea / 14) * wasteFactor, '~14 m² per 20 kg bag (2 thin passes)'));
    labor.push(makeLabor(ctx, 'labor_skimcoat_sqm', netArea, 'Skimcoat leveling & sanding prep'));
  }

  if (inputs.primerCoats > 0 && netArea > 0) {
    const primerGal = ((netArea * inputs.primerCoats) / sys.primerCov) * wasteFactor;
    materials.push(
      makeMaterial(
        ctx,
        'paint_primer_gal',
        primerGal,
        `${inputs.primerCoats} coat(s) @ ${sys.primerCov} m²/gal (~${r2(primerGal / 4)} 4-gal pails)`
      )
    );
  }

  if (inputs.topcoatCoats > 0 && netArea > 0) {
    const topGal = ((netArea * inputs.topcoatCoats) / sys.topCov) * wasteFactor;
    materials.push(
      makeMaterial(
        ctx,
        sys.topId,
        topGal,
        `${inputs.topcoatCoats} coat(s) @ ${sys.topCov} m²/gal (~${r2(topGal / 4)} 4-gal pails)`
      )
    );
  }

  materials.push(makeMaterial(ctx, 'paint_consumables_sqm', netArea, 'Rollers, brushes, sandpaper, masking tape'));

  const marksSummary = formatMarksSummary(markBreakdown.map((m) => m.mark));
  const markPrefix = entries.length > 1 ? `${entries.length} zones (${marksSummary}) • ` : '';

  const formulaNotes = [
    `Combined painted area (${entries.length} zone${entries.length > 1 ? 's' : ''}) = ${r2(netArea)} m² (${sys.label}).`,
    `Coverage basis (PH Boysen/Davies): Primer ${sys.primerCov} m²/gal × ${inputs.primerCoats} coat; Topcoat ${sys.topCov} m²/gal × ${inputs.topcoatCoats} coats.`,
  ];

  return finalizeTakeoff(
    {
      tradeId: 'painting',
      division: 'architectural',
      dpwhItemCode: 'Item 1032',
      dpwhItemTitle: `Painting Works (${sys.label})`,
      primaryQty: r2(netArea),
      primaryUnit: 'm²',
      summaryBadge: `${markPrefix}${r2(netArea)} m² • ${sys.label}`,
      marksSummary,
      markBreakdown,
      formulaNotes,
      materials,
      labor,
      equipment: [],
    },
    ctx
  );
}

// --- 8. CEILING & DRYWALL ---
export function calcCeilingDrywall(inputs: CeilingDrywallInputs, ctx: CalcContext): TakeoffResult {
  const entries = getCeilingEntries(inputs);
  let netArea = 0;
  let totalPerimeter = 0;
  let totalDrywallLinearLen = 0;
  let weightedStudMeters = 0;

  const framingSpacing = Math.max(0.2, pos(inputs.framingSpacing) || 0.4);

  const markBreakdown: MarkBreakdownLine[] = entries.map((e) => {
    const { area, perimeter, detail } = evalAreaEntry(e);
    const cnt = Math.max(1, pos(e.count));
    netArea += area;
    totalPerimeter += perimeter;
    if (e.inputMode === 'dimensions') {
      const lenTotal = pos(e.length) * cnt;
      totalDrywallLinearLen += lenTotal;
      const studLines = lenTotal > 0 ? Math.ceil(lenTotal / framingSpacing) + cnt : 0;
      weightedStudMeters += studLines * pos(e.widthOrHeight);
    } else if (area > 0) {
      const approxH = 2.8;
      const approxLen = area / approxH;
      totalDrywallLinearLen += approxLen;
      weightedStudMeters += (approxLen / framingSpacing + 1) * approxH;
    }

    return {
      id: e.id,
      mark: e.mark || (inputs.mode === 'ceiling' ? 'CL1' : 'DW1'),
      elementLabel: e.label || (inputs.mode === 'ceiling' ? 'Ceiling' : 'Drywall'),
      qty: r2(area),
      unit: 'm²',
      detail,
    };
  });

  const wasteFactor = 1 + pos(inputs.wastePct) / 100;
  const boardArea = 1.22 * 2.44; // 2.9768 m²

  const boardPriceMap = {
    gypsum_9mm: 'gypsum_9mm_sheet',
    gypsum_12mm: 'gypsum_12mm_sheet',
    ficem_4_5mm: 'ficem_4_5mm_sheet',
    ficem_6mm: 'ficem_6mm_sheet',
  } as const;
  const boardId = boardPriceMap[inputs.boardType];

  const materials: MaterialLine[] = [];
  const formulaNotes: string[] = [];
  let laborArea = netArea;
  let modeLabel = 'Suspended Ceiling';

  if (inputs.mode === 'ceiling') {
    const sheets = (netArea / boardArea) * wasteFactor;
    const furringPcs = (netArea / framingSpacing / 5.0) * 1.1;
    const carryingPcs = (netArea / 1.2 / 5.0) * 1.1;
    const wallAnglePcs = (totalPerimeter / 3.0) * 1.08;

    materials.push(
      makeMaterial(ctx, boardId, sheets, `4'×8' (2.98 m²) board + ${inputs.wastePct}% waste`),
      makeMaterial(ctx, 'metal_furring_5m', furringPcs, `@ ${framingSpacing}m O.C. (5m length)`),
      makeMaterial(ctx, 'carrying_channel_5m', carryingPcs, '@ 1.20m O.C. main runner (5m length)'),
      makeMaterial(ctx, 'wall_angle_3m', wallAnglePcs, `Perimeter ${r2(totalPerimeter)} m ÷ 3.0m`),
      makeMaterial(ctx, 'drywall_kit_sqm', netArea, 'W-clips, hanger rods, rivets, screws, mesh tape & putty')
    );
    formulaNotes.push(
      `Combined ceiling area (${entries.length} zone${entries.length > 1 ? 's' : ''}) = ${r2(netArea)} m²; Metal furring @ ${framingSpacing}m O.C. & carrying channels @ 1.20m O.C.`
    );
  } else {
    const faces = inputs.mode === 'drywall_double' ? 2 : 1;
    modeLabel = faces === 2 ? 'Double-Faced Drywall' : 'Single-Faced Drywall';
    const sheets = ((netArea * faces) / boardArea) * wasteFactor;
    const studPcs = (weightedStudMeters / 3.0) * 1.1;
    const trackPcs = ((2 * totalDrywallLinearLen) / 3.0) * 1.08;
    laborArea = faces === 2 ? netArea * 1.25 : netArea;

    materials.push(
      makeMaterial(ctx, boardId, sheets, `${faces} face(s) × 4'×8' board + ${inputs.wastePct}% waste`),
      makeMaterial(ctx, 'metal_stud_3m', studPcs, `Vertical studs @ ${framingSpacing}m O.C. (3m length)`),
      makeMaterial(ctx, 'metal_track_3m', trackPcs, 'Top & bottom runner tracks (3m length)'),
      makeMaterial(ctx, 'drywall_kit_sqm', netArea * (faces === 2 ? 1.4 : 1), 'Gypsum screws, mesh tape & joint compound')
    );
    formulaNotes.push(
      `${modeLabel} combined area (${entries.length} tag${entries.length > 1 ? 's' : ''}) = ${r2(netArea)} m² (${faces}× boarding); metal studs @ ${framingSpacing}m O.C.`
    );
  }

  const marksSummary = formatMarksSummary(markBreakdown.map((m) => m.mark));
  const markPrefix = entries.length > 1 ? `${entries.length} zones (${marksSummary}) • ` : '';
  const labor = [makeLabor(ctx, 'labor_ceiling_sqm', laborArea, `${modeLabel} framing, boarding & jointing`)];

  return finalizeTakeoff(
    {
      tradeId: 'ceiling_drywall',
      division: 'architectural',
      dpwhItemCode: 'Item 1003',
      dpwhItemTitle: `Carpentry & Joinery (${modeLabel})`,
      primaryQty: r2(netArea),
      primaryUnit: 'm²',
      summaryBadge: `${markPrefix}${r2(netArea)} m² • ${modeLabel}`,
      marksSummary,
      markBreakdown,
      formulaNotes,
      materials,
      labor,
      equipment: [],
    },
    ctx
  );
}

// --- 9. ROOFING ---
export function calcRoofing(inputs: RoofingInputs, ctx: CalcContext): TakeoffResult {
  const entries = getRoofingEntries(inputs);
  const effW = Math.max(0.5, pos(inputs.effectiveWidthM));
  const wasteFactor = 1 + pos(inputs.wastePct) / 100;

  let totalPlanArea = 0;
  let totalRoofArea = 0;
  let totalRidge = 0;
  let totalGutter = 0;
  let totalFlashing = 0;
  let totalPurlinM = 0;

  const markBreakdown: MarkBreakdownLine[] = entries.map((e) => {
    const planL = pos(e.planLength);
    const planW = pos(e.planWidth);
    const pitch = Math.min(60, Math.max(0, e.pitchDeg));
    const slopeFactor = 1 / Math.cos((pitch * Math.PI) / 180);
    const planArea = planL * planW;
    const roofArea = planArea * slopeFactor;

    totalPlanArea += planArea;
    totalRoofArea += roofArea;

    if (e.roofStyle === 'single_slope') {
      totalGutter += planL;
      totalFlashing += planL + 2 * planW * slopeFactor;
    } else if (e.roofStyle === 'gable') {
      totalRidge += planL;
      totalGutter += 2 * planL;
      totalFlashing += 2 * planW * slopeFactor;
    } else {
      // Exact 3D Hip Roof geometry: ridge = |L - W| + 4 hip rafters each of length (W/2)*sqrt(2 + tan²(pitch))
      const longSide = Math.max(planL, planW);
      const shortSide = Math.min(planL, planW);
      const tanPitch = Math.tan((pitch * Math.PI) / 180);
      totalRidge += (longSide - shortSide) + 2 * shortSide * Math.sqrt(2 + tanPitch * tanPitch);
      totalGutter += 2 * (planL + planW);
    }

    if (inputs.includePurlins && roofArea > 0) {
      const slopeWidth = planW * slopeFactor;
      const pSpace = Math.max(0.3, pos(inputs.purlinSpacingM));
      const lines = Math.ceil(slopeWidth / pSpace) + (e.roofStyle === 'single_slope' ? 1 : 2);
      totalPurlinM += lines * planL * 1.08;
    }

    return {
      id: e.id,
      mark: e.mark || 'R1',
      elementLabel: e.roofStyle === 'single_slope' ? 'Single Slope' : e.roofStyle === 'gable' ? 'Gable Roof' : 'Hip Roof',
      qty: r2(roofArea),
      unit: 'm²',
      detail: `${planL}×${planW}m @ ${pitch}° (×${slopeFactor.toFixed(3)})`,
    };
  });

  const sheetPriceId = inputs.sheetProfile === 'tile_span' ? 'roof_tilespan_ga26_lnm' : 'roof_rib_ga26_lnm';
  const linearMeters = (totalRoofArea / effW) * wasteFactor;
  const totalBendedMeters = totalRidge + totalGutter + totalFlashing;
  const bendedPcs = totalBendedMeters > 0 ? (totalBendedMeters / 2.44) * 1.1 : 0;
  const tekscrews = totalRoofArea * 7;
  const sealants = totalRoofArea > 0 ? Math.max(1, totalRoofArea / 25) : 0;

  const materials: MaterialLine[] = [
    makeMaterial(
      ctx,
      sheetPriceId,
      linearMeters,
      `Eff. width ${effW}m (+${inputs.wastePct}% overlap/waste)`
    ),
    makeMaterial(
      ctx,
      'roof_bended_244m',
      bendedPcs,
      `Ridge ${r2(totalRidge)}m + Gutter ${r2(totalGutter)}m + Flashing ${r2(totalFlashing)}m (2.44m/pc)`
    ),
    makeMaterial(ctx, 'tekscrew_pc', tekscrews, '7 pcs/m² roofing tekscrews'),
    makeMaterial(ctx, 'roof_sealant_tube', sealants, 'Lap sealant & blind rivets'),
  ];

  const labor: LaborLine[] = [makeLabor(ctx, 'labor_roofing_sqm', totalRoofArea, 'Long-span roofing & bended accessories installation')];
  const equipment: EquipmentLine[] = [];

  if (inputs.includeInsulation && totalRoofArea > 0) {
    materials.push(makeMaterial(ctx, 'pe_foam_roll', (totalRoofArea * 1.08) / 50, '50 m² per roll (1m × 50m, +8% lap)'));
  }

  let purlinPcs = 0;
  if (inputs.includePurlins && totalRoofArea > 0) {
    purlinPcs = Math.ceil(totalPurlinM / 6);
    materials.push(
      makeMaterial(ctx, 'cpurlin_2x4_6m', purlinPcs, `@ ${inputs.purlinSpacingM}m O.C. (${r2(totalPurlinM)}m ÷ 6m)`)
    );
    labor.push(makeLabor(ctx, 'labor_purlins_pc', purlinPcs, 'C-Purlin cutting, priming & welding'));
    equipment.push(makeEquipment(ctx, 'equip_welding_pc', purlinPcs, 'Welding machine, rods & cutting discs'));
  }

  const marksSummary = formatMarksSummary(markBreakdown.map((m) => m.mark));
  const markPrefix = entries.length > 1 ? `${entries.length} roofs (${marksSummary}) • ` : '';

  const formulaNotes = [
    `Combined plan area = ${r2(totalPlanArea)} m² → sloped roof area = ${r2(totalRoofArea)} m² across ${entries.length} roof mark(s).`,
    `Sheet requirement = ${r2(linearMeters)} ln.m (${inputs.sheetProfile === 'tile_span' ? 'Tile-Span' : 'Rib-Type'}, eff. width ${effW}m).`,
    ...(inputs.includePurlins ? [`Steel C-Purlins @ ${inputs.purlinSpacingM}m O.C. = ${purlinPcs} pcs (6m).`] : []),
  ];

  return finalizeTakeoff(
    {
      tradeId: 'roofing',
      division: 'architectural',
      dpwhItemCode: inputs.includePurlins ? 'Item 1014 / 1047' : 'Item 1014',
      dpwhItemTitle: 'Prepainted Metal Roofing Sheets & Accessories',
      primaryQty: r2(totalRoofArea),
      primaryUnit: 'm²',
      summaryBadge: `${markPrefix}${r2(totalRoofArea)} m² Roof`,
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

// --- 10. PRICE BOOK / CUSTOM BOQ LINKED ITEMS ---
export function calcCustomBoq(inputs: CustomBoqInputs, ctx: CalcContext): TakeoffResult {
  const entries = getCustomBoqEntries(inputs);
  const materials: MaterialLine[] = [];
  const labor: LaborLine[] = [];
  const equipment: EquipmentLine[] = [];
  const markBreakdown: MarkBreakdownLine[] = [];
  const formulaNotes: string[] = [];

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const safePriceId = String(e.priceId ?? '');
    const liveItem = ctx.priceMap[safePriceId];
    const costKind = liveItem
      ? resolvePriceCostKind(liveItem)
      : (e.fallbackCostKind ?? 'material');
    const baseName = liveItem?.name ?? e.fallbackName ?? (safePriceId || `Item ${i + 1}`);
    const displayName = safePriceId.startsWith('rebar_')
      ? formatRebarPriceName(baseName, ctx.steelGrade)
      : baseName;
    const unit = liveItem?.unit ?? e.fallbackUnit ?? 'unit';
    const baseUnitPrice = liveItem?.unitPrice ?? e.fallbackUnitPrice ?? 0;
    const rawQty = pos(e.qty);
    const wastePct = costKind === 'material' ? pos(e.wastePct) : 0;
    const effectiveQty = rawQty * (1 + wastePct / 100);

    const noteParts: string[] = [];
    if (e.note?.trim()) noteParts.push(e.note.trim());
    if (wastePct > 0) noteParts.push(`+${wastePct}% waste`);
    if (!liveItem) noteParts.push('Snapshot rate (item removed from Price Book)');
    const note = noteParts.length > 0 ? noteParts.join(' • ') : 'Linked live to Price Book';

    let displayRate = r2(baseUnitPrice);
    let shownQty = r2(effectiveQty);

    if (costKind === 'material') {
      if (liveItem) {
        const matLine = makeMaterial(ctx, safePriceId, effectiveQty, note);
        materials.push(matLine);
        shownQty = matLine.orderQty;
        displayRate = matLine.unitPrice;
      } else {
        const orderQty =
          effectiveQty === 0 ? 0 : WHOLE_UNITS.has(unit) ? ceilClean(effectiveQty) : r2(effectiveQty);
        materials.push({
          priceId: safePriceId,
          name: displayName,
          unit,
          rawQty: r2(effectiveQty),
          orderQty,
          unitPrice: baseUnitPrice,
          total: r2(orderQty * baseUnitPrice),
          note,
        });
        shownQty = orderQty;
      }
    } else if (costKind === 'labor') {
      const rate = r2(baseUnitPrice * ctx.laborRegionMultiplier);
      displayRate = rate;
      const cleanQty = r2(effectiveQty);
      shownQty = cleanQty;
      labor.push({
        priceId: safePriceId,
        role: displayName,
        unit,
        qty: cleanQty,
        rate,
        total: r2(cleanQty * rate),
        note:
          ctx.laborRegionMultiplier !== 1
            ? `${note} (${ctx.laborRegionMultiplier.toFixed(2)}× regional factor)`
            : note,
      });
    } else {
      const rate = r2(baseUnitPrice);
      const cleanQty = r2(effectiveQty);
      shownQty = cleanQty;
      equipment.push({
        priceId: safePriceId,
        name: displayName,
        unit,
        qty: cleanQty,
        rate,
        total: r2(cleanQty * rate),
        note,
      });
    }

    const kindLabel =
      costKind === 'labor' ? 'Labor' : costKind === 'equipment' ? 'Equipment' : 'Material';
    markBreakdown.push({
      id: e.id,
      mark: e.mark || `PB${i + 1}`,
      elementLabel: displayName,
      qty: shownQty,
      unit,
      detail: `${kindLabel} @ ₱${displayRate.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/${unit}${wastePct > 0 ? ` (+${wastePct}% waste)` : ''}`,
    });
  }

  const marksSummary = formatMarksSummary(markBreakdown.map((m) => m.mark));
  const customQty = pos(inputs.primaryQtyOverride ?? 0);
  let primaryQty = 0;
  let primaryUnit = inputs.primaryUnit?.trim() || 'lot';

  if (customQty > 0) {
    primaryQty = r2(customQty);
  } else if (entries.length === 1 && markBreakdown[0]) {
    primaryQty = markBreakdown[0].qty;
    primaryUnit = markBreakdown[0].unit || primaryUnit;
  } else if (entries.length > 1) {
    primaryQty = 1;
  }

  const division = inputs.division || 'architectural';
  const dpwhItemCode = inputs.dpwhItemCode?.trim() || 'Custom';
  const summaryBadge =
    entries.length === 1 && markBreakdown[0]
      ? `${markBreakdown[0].qty} ${markBreakdown[0].unit} • ${markBreakdown[0].elementLabel}`
      : `${entries.length} Price Book line${entries.length === 1 ? '' : 's'} (${primaryQty} ${primaryUnit})`;

  formulaNotes.push(
    `Live-linked to ${entries.length} Price Book item${entries.length === 1 ? '' : 's'} (editing rates in Price Book updates this BOQ item automatically).`,
    `Breakdown: ${materials.length} material, ${labor.length} labor, ${equipment.length} equipment line(s).`
  );

  // Preserve exact linked Material / Labor / Equipment lines without overriding via global % of material
  return finalizeTakeoff(
    {
      tradeId: 'custom_boq',
      division,
      dpwhItemCode,
      dpwhItemTitle: 'Custom / Price-Book-Linked Work Item',
      primaryQty,
      primaryUnit,
      summaryBadge,
      marksSummary,
      markBreakdown,
      formulaNotes,
      materials,
      labor,
      equipment,
    },
    { ...ctx, laborPctOverride: null }
  );
}

export function calculateTrade(
  tradeId: TradeId,
  inputs: AnyTradeInputs,
  ctx: CalcContext
): TakeoffResult {
  const raw = calculateTradeRaw(tradeId, inputs, ctx);
  const adj = tradeId === 'custom_boq' ? undefined : getAdjustments(inputs);
  return adj ? applyAdjustments(raw, adj, ctx) : raw;
}

/** The trade's automatic takeoff, before manual locks and added lines */
export function calculateTradeRaw(
  tradeId: TradeId,
  inputs: AnyTradeInputs,
  ctx: CalcContext
): TakeoffResult {
  switch (tradeId) {
    case 'earthworks':
      return calcEarthworks(inputs as EarthworksInputs, ctx);
    case 'concrete':
      return calcConcrete(inputs as ConcreteInputs, ctx);
    case 'rebar':
      return calcRebar(inputs as RebarInputs, ctx);
    case 'formworks':
      return calcFormworks(inputs as FormworksInputs, ctx);
    case 'masonry':
      return calcMasonry(inputs as MasonryInputs, ctx);
    case 'tiling':
      return calcTiling(inputs as TilingInputs, ctx);
    case 'painting':
      return calcPainting(inputs as PaintingInputs, ctx);
    case 'ceiling_drywall':
      return calcCeilingDrywall(inputs as CeilingDrywallInputs, ctx);
    case 'roofing':
      return calcRoofing(inputs as RoofingInputs, ctx);
    case 'room_finishes':
      return calcRoomFinishes(inputs as RoomFinishesInputs, ctx);
    case 'road_general':
      return calcRoadGeneral(inputs as RoadGeneralInputs, ctx);
    case 'road_earthworks':
      return calcRoadEarthworks(inputs as RoadEarthworksInputs, ctx);
    case 'road_base':
      return calcRoadBase(inputs as RoadBaseInputs, ctx);
    case 'road_pavement':
      return calcRoadPavement(inputs as RoadPavementInputs, ctx);
    case 'road_drainage':
      return calcRoadDrainage(inputs as RoadDrainageInputs, ctx);
    case 'road_appurtenances':
      return calcRoadAppurtenances(inputs as RoadAppurtenancesInputs, ctx);
    case 'custom_boq':
      return calcCustomBoq(inputs as CustomBoqInputs, ctx);
  }
}

/**
 * Splits a multi-mark schedule calculator state into individual 1-mark inputs
 * so the user can add C1, C2, B1, B2 as separate BOQ line items in one click.
 */
export function splitScheduleByMark(
  tradeId: TradeId,
  inputs: AnyTradeInputs,
  baseTitle: string
): { mark: string; title: string; inputs: AnyTradeInputs }[] {
  const parts = splitScheduleByMarkRaw(tradeId, inputs, baseTitle);
  // Manual locks / added lines stay on the first split item only, so nothing is counted twice
  return parts.map((p, i) => {
    if (i === 0 || !('adjust' in (p.inputs as object))) return p;
    const { adjust: _a, ...rest } = p.inputs as AnyTradeInputs & { adjust?: unknown };
    return { ...p, inputs: rest as AnyTradeInputs };
  });
}

function splitScheduleByMarkRaw(
  tradeId: TradeId,
  inputs: AnyTradeInputs,
  baseTitle: string
): { mark: string; title: string; inputs: AnyTradeInputs }[] {
  const prefix = baseTitle.trim();
  const makeTitle = (mark: string, desc: string) =>
    prefix ? `${prefix} — ${mark} (${desc})` : `${mark} — ${desc}`;

  switch (tradeId) {
    case 'earthworks': {
      const v = inputs as EarthworksInputs;
      return getEarthworksEntries(v).map((e) => ({
        mark: e.mark,
        title: makeTitle(e.mark, EARTHWORKS_TYPE_LABELS[e.elementType]),
        inputs: { ...v, length: e.length, width: e.width, depth: e.depth, count: e.count, entries: [e] },
      }));
    }
    case 'concrete': {
      const v = inputs as ConcreteInputs;
      return getConcreteEntries(v).map((e) => ({
        mark: e.mark,
        title: makeTitle(e.mark, `${CONCRETE_TYPE_LABELS[e.elementType]} Concrete Class ${v.mixClass}`),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'rebar': {
      const v = inputs as RebarInputs;
      return getRebarEntries(v).map((e) => ({
        mark: e.mark,
        title: makeTitle(e.mark, `${REBAR_TYPE_LABELS[e.elementType]} Rebar (${e.barSizeMm}mm)`),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'formworks': {
      const v = inputs as FormworksInputs;
      return getFormworksEntries(v).map((e) => ({
        mark: e.mark,
        title: makeTitle(e.mark, `${FORMWORKS_TYPE_LABELS[e.elementType]} Formworks`),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'masonry': {
      const v = inputs as MasonryInputs;
      return getMasonryEntries(v).map((e) => ({
        mark: e.mark,
        title: makeTitle(e.mark, `${v.chbSize}" CHB ${MASONRY_WALL_LABELS[e.wallType]}`),
        inputs: { ...v, entries: [e], openings: v.openings?.filter((o) => o.wallMark === e.mark) },
      }));
    }
    case 'tiling': {
      const v = inputs as TilingInputs;
      return getTilingEntries(v).map((e) => ({
        mark: e.mark,
        title: makeTitle(e.mark, `${e.label || 'Tiling'} (${v.tileSizeKey})`),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'painting': {
      const v = inputs as PaintingInputs;
      return getPaintingEntries(v).map((e) => ({
        mark: e.mark,
        title: makeTitle(e.mark, `${e.label || 'Painting'}`),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'ceiling_drywall': {
      const v = inputs as CeilingDrywallInputs;
      return getCeilingEntries(v).map((e) => ({
        mark: e.mark,
        title: makeTitle(e.mark, `${e.label || 'Ceiling / Drywall'}`),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'roofing': {
      const v = inputs as RoofingInputs;
      return getRoofingEntries(v).map((e) => ({
        mark: e.mark,
        title: makeTitle(e.mark, `Roofing (${e.roofStyle.replace('_', ' ')})`),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'room_finishes': {
      const v = inputs as RoomFinishesInputs;
      return (v.entries ?? []).map((e) => ({
        mark: e.mark,
        title: makeTitle(e.mark, `${e.label || 'Room'} finishes`),
        inputs: { ...v, entries: [e] },
      }));
    }
    case 'road_general':
    case 'road_earthworks':
    case 'road_base':
    case 'road_pavement':
    case 'road_drainage':
    case 'road_appurtenances':
      return splitRoadScheduleByMark(tradeId, inputs, baseTitle);
    case 'custom_boq': {
      const v = inputs as CustomBoqInputs;
      return getCustomBoqEntries(v).map((e, idx) => ({
        mark: e.mark || `PB${idx + 1}`,
        title: makeTitle(e.mark || `PB${idx + 1}`, e.fallbackName || e.priceId),
        inputs: { ...v, primaryQtyOverride: 0, entries: [e] },
      }));
    }
  }
}


// --- WALL BUILDER (CHB wall → openings, lintels, stiffeners, paint, wall tiles) ---

const CHB_THICKNESS_M: Record<MasonryInputs['chbSize'], number> = { '4': 0.1, '5': 0.125, '6': 0.15 };

export const DEFAULT_WALL_BUILDER: WallBuilderOptions = {
  enabled: true,
  lintels: true,
  lintelDepth: 0.2,
  lintelBearing: 0.2,
  stiffeners: true,
  stiffenerSpacing: 3.0,
  stiffenerDepth: 0.2,
  plasterReturns: true,
  paintSides: 2,
  paintSystem: 'interior_latex',
  paintSkimcoat: true,
  tileSides: 0,
  tileHeight: 1.5,
  tileSizeKey: '30x60',
};

/** Area (m²) of doors/windows assigned to a wall mark, for ONE copy of that wall */
export function wallOpeningArea(openings: WallOpening[], wallMark: string): number {
  return openings
    .filter((o) => o.wallMark === wallMark)
    .reduce((sum, o) => sum + pos(o.width) * pos(o.height) * Math.max(1, pos(o.count)), 0);
}

/** Stiffener columns on one copy of a wall: both ends, every `spacing`, and both jambs of each opening */
export function wallStiffenerCount(length: number, spacing: number, openingsOnWall: number): number {
  const L = pos(length);
  if (L <= 0) return 0;
  const bays = Math.max(1, Math.ceil(L / Math.max(0.5, spacing)));
  return bays + 1 + 2 * openingsOnWall;
}

function mergeInto<T extends { priceId: string; total: number }>(
  target: T[],
  extra: T[],
  add: (a: T, b: T) => void
) {
  for (const line of extra) {
    const hit = target.find((t) => t.priceId === line.priceId && line.priceId !== 'labor_pakyaw_pct');
    if (hit) add(hit, line);
    else target.push({ ...line });
  }
}

function mergeLines(
  mats: MaterialLine[],
  extraMats: MaterialLine[],
  labor: LaborLine[],
  extraLabor: LaborLine[],
  equip: EquipmentLine[],
  extraEquip: EquipmentLine[]
) {
  const joinNotes = (x?: string, y?: string) => Array.from(new Set([x, y].filter(Boolean))).join(' + ');
  mergeInto(mats, extraMats, (a, b) => {
    a.rawQty = r2(a.rawQty + b.rawQty);
    // Sum the raw need first, then round up once, so whole units are not over-ordered per source
    a.orderQty = a.rawQty === 0 ? 0 : WHOLE_UNITS.has(a.unit) ? ceilClean(a.rawQty) : a.rawQty;
    a.total = r2(a.orderQty * a.unitPrice);
    a.note = joinNotes(a.note, b.note);
  });
  mergeInto(labor, extraLabor, (a, b) => {
    a.qty = r2(a.qty + b.qty);
    a.total = r2(a.total + b.total);
    a.note = joinNotes(a.note, b.note);
  });
  mergeInto(equip, extraEquip, (a, b) => {
    a.qty = r2(a.qty + b.qty);
    a.total = r2(a.total + b.total);
  });
}

function buildWallExtras(
  inputs: MasonryInputs,
  entries: MasonryEntry[],
  openings: WallOpening[],
  opt: WallBuilderOptions,
  ctx: CalcContext
) {
  const sub: CalcContext = { ...ctx, laborPctOverride: null };
  const thk = CHB_THICKNESS_M[inputs.chbSize];
  const materials: MaterialLine[] = [];
  const labor: LaborLine[] = [];
  const equipment: EquipmentLine[] = [];
  const notes: string[] = [];
  const breakdown: MarkBreakdownLine[] = [];
  const badges: string[] = [];
  const add = (t: TakeoffResult) => mergeLines(materials, t.materials, labor, t.labor, equipment, t.equipment);

  const concreteEntries: ConcreteEntry[] = [];
  const formEntries: FormworksEntry[] = [];
  const rebarEntries: RebarEntry[] = [];
  const cover = 0.025;
  const rebarEntry = (id: string, mark: string, type: 'column' | 'beam', len: number, n: number, w: number, d: number): RebarEntry => ({
    id, mark, elementType: type, mode: 'column_beam',
    length: 0, width: 0, spacingX: 0.2, spacingY: 0.2, layers: 1,
    memberLength: r2(len), memberCount: n, mainBarCount: 4,
    coreWidth: r2(Math.max(0.05, w - 2 * cover)), coreDepth: r2(Math.max(0.05, d - 2 * cover)),
    stirrupSpacing: 0.2, stirrupSizeMm: 10, stirrupPattern: 'uniform', clearSpansPerMember: 1,
    cutLength: 6, cutCount: 0, barSizeMm: 10,
  });

  // Lintels over every door and window
  if (opt.lintels) {
    let lintelLen = 0;
    let lintelPcs = 0;
    for (const e of entries) {
      const cnt = Math.max(1, pos(e.count));
      for (const o of openings.filter((x) => x.wallMark === e.mark)) {
        const n = Math.max(1, pos(o.count)) * cnt;
        const len = pos(o.width) + 2 * pos(opt.lintelBearing);
        const mark = `L-${o.mark}`;
        concreteEntries.push({ id: `lc_${e.id}_${o.id}`, mark, elementType: 'beam', length: r2(len), width: thk, thickness: opt.lintelDepth, diameter: 0, directVolume: 0, count: n });
        formEntries.push({ id: `lf_${e.id}_${o.id}`, mark, elementType: 'beam', width: thk, depth: opt.lintelDepth, lengthOrHeight: r2(len), directArea: 0, count: n });
        rebarEntries.push(rebarEntry(`lr_${e.id}_${o.id}`, mark, 'beam', len, n, thk, opt.lintelDepth));
        lintelLen += len * n;
        lintelPcs += n;
      }
    }
    if (lintelPcs > 0) {
      breakdown.push({ id: 'wb_lintels', mark: 'Lintels', elementLabel: 'Lintel beams over openings', qty: r2(lintelLen), unit: 'l.m.', detail: `${lintelPcs} pcs • ${thk}×${opt.lintelDepth}m • ${opt.lintelBearing}m bearing each side` });
      notes.push(`Lintels: ${lintelPcs} pcs over doors/windows, opening width + ${opt.lintelBearing}m bearing each side, ${thk * 1000}×${opt.lintelDepth * 1000}mm, 4-10mm bars + 10mm ties @ 200mm.`);
      badges.push(`${lintelPcs} lintels`);
    }
  }

  // Stiffener columns
  if (opt.stiffeners) {
    let total = 0;
    for (const e of entries) {
      const cnt = Math.max(1, pos(e.count));
      const onWall = openings.filter((x) => x.wallMark === e.mark).reduce((a, o) => a + Math.max(1, pos(o.count)), 0);
      const n = wallStiffenerCount(e.length, opt.stiffenerSpacing, onWall) * cnt;
      if (n <= 0 || pos(e.height) <= 0) continue;
      const mark = `SC-${e.mark}`;
      concreteEntries.push({ id: `sc_${e.id}`, mark, elementType: 'column', length: pos(e.height), width: thk, thickness: opt.stiffenerDepth, diameter: 0, directVolume: 0, count: n });
      formEntries.push({ id: `sf_${e.id}`, mark, elementType: 'column', width: thk, depth: opt.stiffenerDepth, lengthOrHeight: pos(e.height), directArea: 0, count: n });
      rebarEntries.push(rebarEntry(`sr_${e.id}`, mark, 'column', pos(e.height), n, thk, opt.stiffenerDepth));
      total += n;
    }
    if (total > 0) {
      breakdown.push({ id: 'wb_stiff', mark: 'Stiffeners', elementLabel: 'Stiffener columns', qty: total, unit: 'pcs', detail: `Ends, every ${opt.stiffenerSpacing}m and both sides of each opening • ${thk}×${opt.stiffenerDepth}m` });
      notes.push(`Stiffener columns: ${total} pcs at wall ends, max ${opt.stiffenerSpacing}m apart and at both jambs of every opening. Walls meeting at a corner may share one column — lower the count there if so.`);
      badges.push(`${total} stiffeners`);
    }
  }

  if (concreteEntries.length > 0) {
    add(calcConcrete({ shape: 'column_beam', length: 0, width: 0, thickness: 0, diameter: 0, directVolume: 0, count: 1, mixClass: 'A', useReadyMix: false, wastePct: 5, entries: concreteEntries }, sub));
    add(calcFormworks({ elementType: 'column', width: 0, depth: 0, lengthOrHeight: 0, directArea: 0, count: 1, plywoodType: 'ordinary_12', reuses: 3, wastePct: 10, entries: formEntries }, sub));
    add(calcRebar({ mode: 'column_beam', length: 0, width: 0, spacingX: 0.2, spacingY: 0.2, layers: 1, memberLength: 0, memberCount: 0, mainBarCount: 4, coreWidth: 0.1, coreDepth: 0.1, stirrupSpacing: 0.2, stirrupSizeMm: 10, cutLength: 6, cutCount: 0, barSizeMm: 10, commercialLength: 6, spliceWastePct: 10, tieWireFactor: 0.015, entries: rebarEntries }, sub));
    notes.push('Lintel and stiffener concrete uses Class A (1:2:4), ordinary 12mm plywood forms with 3 reuses.');
  }

  // Wall tiles (tile height band) and paint (rest of the wall) per side
  let tileArea = 0;
  let paintArea = 0;
  for (const e of entries) {
    const cnt = Math.max(1, pos(e.count));
    const ops = openings.filter((x) => x.wallMark === e.mark);
    const net = Math.max(0, pos(e.length) * pos(e.height) - pos(e.openingsArea) - wallOpeningArea(ops, e.mark));
    const tileH = Math.min(pos(opt.tileHeight), pos(e.height));
    const doorInBand = ops.filter((o) => o.kind === 'door').reduce((a, o) => a + pos(o.width) * Math.min(pos(o.height), tileH) * Math.max(1, pos(o.count)), 0);
    const bandArea = Math.max(0, pos(e.length) * tileH - doorInBand);
    const sidesTiled = Math.min(opt.tileSides, 2);
    tileArea += bandArea * sidesTiled * cnt;
    paintArea += (net * opt.paintSides - bandArea * Math.min(sidesTiled, opt.paintSides)) * cnt;
  }
  paintArea = Math.max(0, paintArea);

  if (opt.tileSides > 0 && tileArea > 0) {
    const t = calcTiling({ inputMode: 'direct_area', length: 0, width: 0, count: 1, deductionArea: 0, directArea: r2(tileArea), tileSizeKey: opt.tileSizeKey, customTileWcm: 30, customTileHcm: 60, settingMethod: 'adhesive', adhesiveCoverageSqm: 4.5, groutCoverageSqm: 7, wastePct: 10, entries: [{ id: 'wb_tile', mark: 'WT', label: 'Wall tiles', inputMode: 'direct_area', length: 0, widthOrHeight: 0, deductionArea: 0, directArea: r2(tileArea), count: 1 }] }, sub);
    add(t);
    breakdown.push({ id: 'wb_tiles', mark: 'Wall tiles', elementLabel: `Wall tiles ${opt.tileSizeKey} cm`, qty: r2(tileArea), unit: 'm²', detail: `${opt.tileSides} side${opt.tileSides > 1 ? 's' : ''} up to ${opt.tileHeight}m, minus doors` });
    notes.push(`Wall tiles: ${r2(tileArea)} m² (${opt.tileSides} side, up to ${opt.tileHeight}m high, door openings deducted) with tile adhesive and grout.`);
    badges.push(`${r2(tileArea)} m² tiles`);
  }

  if (opt.paintSides > 0 && paintArea > 0) {
    const pnt = calcPainting({ inputMode: 'direct_area', length: 0, height: 0, count: 1, openingsArea: 0, directArea: r2(paintArea), system: opt.paintSystem, includeSkimcoat: opt.paintSkimcoat, primerCoats: 1, topcoatCoats: 2, wastePct: 5, entries: [{ id: 'wb_paint', mark: 'WP', label: 'Wall paint', inputMode: 'direct_area', length: 0, widthOrHeight: 0, deductionArea: 0, directArea: r2(paintArea), count: 1 }] }, sub);
    add(pnt);
    breakdown.push({ id: 'wb_paint', mark: 'Paint', elementLabel: 'Wall painting', qty: r2(paintArea), unit: 'm²', detail: `${opt.paintSides} side${opt.paintSides > 1 ? 's' : ''}${opt.paintSkimcoat ? ' + skimcoat' : ''}, 1 primer + 2 top coats, tiled band excluded` });
    notes.push(`Painting: ${r2(paintArea)} m² (${opt.paintSides} side, openings and tiled areas excluded).`);
    badges.push(`${r2(paintArea)} m² paint`);
  }

  return { materials, labor, equipment, notes, breakdown, badge: badges.length ? ` • ${badges.join(' • ')}` : '' };
}

/** Lintel and stiffener members a Wall Builder wall needs (shared with the Cutting List) */
export function wallBuilderMembers(inputs: MasonryInputs): {
  key: string; mark: string; kind: 'lintel' | 'stiffener'; length: number; count: number; width: number; depth: number;
}[] {
  const opt = inputs.builder;
  if (!opt?.enabled) return [];
  const thk = CHB_THICKNESS_M[inputs.chbSize];
  const openings = (inputs.openings ?? []).filter((o) => pos(o.width) > 0 && pos(o.height) > 0);
  const out: ReturnType<typeof wallBuilderMembers> = [];
  for (const e of getMasonryEntries(inputs)) {
    const cnt = Math.max(1, pos(e.count));
    const ops = openings.filter((o) => o.wallMark === e.mark);
    if (opt.lintels) {
      for (const o of ops) {
        out.push({ key: `L_${e.id}_${o.id}`, mark: `L-${o.mark}`, kind: 'lintel', length: r2(pos(o.width) + 2 * pos(opt.lintelBearing)), count: Math.max(1, pos(o.count)) * cnt, width: thk, depth: opt.lintelDepth });
      }
    }
    if (opt.stiffeners && pos(e.height) > 0) {
      const onWall = ops.reduce((a, o) => a + Math.max(1, pos(o.count)), 0);
      const n = wallStiffenerCount(e.length, opt.stiffenerSpacing, onWall) * cnt;
      if (n > 0) out.push({ key: `S_${e.id}`, mark: `SC-${e.mark}`, kind: 'stiffener', length: pos(e.height), count: n, width: thk, depth: opt.stiffenerDepth });
    }
  }
  return out;
}


// --- ROOM BUILDER (room → floor, skirting, walls, ceiling, cornice, waterproofing) ---

export interface RoomQuantities {
  floorArea: number;
  perimeter: number;
  wallNet: number;
  wallTileArea: number;
  paintArea: number;
  skirting: number;
  cornice: number;
  ceilingArea: number;
  waterproofArea: number;
}

/** Quantities for ONE copy of a room (multiply by count) */
export function roomQuantities(e: RoomEntry): RoomQuantities {
  const floorArea = pos(e.areaOverride) > 0 ? pos(e.areaOverride) : pos(e.length) * pos(e.width);
  const perimeter = pos(e.perimeterOverride) > 0 ? pos(e.perimeterOverride) : 2 * (pos(e.length) + pos(e.width));
  const h = pos(e.height);
  const doors = Math.max(0, Math.round(pos(e.doors)));
  const doorW = pos(e.doorWidth);
  const doorH = Math.min(pos(e.doorHeight), h);
  const doorArea = doors * doorW * doorH;
  const wallNet = Math.max(0, perimeter * h - doorArea - pos(e.windowArea));

  let wallTileArea = 0;
  if (e.walls === 'tile_full') wallTileArea = wallNet;
  else if (e.walls === 'tile_partial') {
    const th = Math.min(pos(e.wallTileHeight), h);
    wallTileArea = Math.max(0, perimeter * th - doors * doorW * Math.min(doorH, th));
  }
  const paintArea = e.walls === 'paint' ? wallNet : e.walls === 'tile_partial' ? Math.max(0, wallNet - wallTileArea) : 0;
  const skirting = e.skirting !== 'none' && e.walls !== 'tile_full' ? Math.max(0, perimeter - doors * doorW) : 0;
  const cornice = e.cornice && e.ceiling !== 'none' ? perimeter : 0;
  const ceilingArea = e.ceiling !== 'none' ? floorArea : 0;
  const waterproofArea = e.waterproofing ? floorArea + Math.max(0, perimeter - doors * doorW) * 0.3 : 0;
  return { floorArea, perimeter, wallNet, wallTileArea, paintArea, skirting, cornice, ceilingArea, waterproofArea };
}

export function calcRoomFinishes(inputs: RoomFinishesInputs, ctx: CalcContext): TakeoffResult {
  const entries = inputs.entries ?? [];
  const sub: CalcContext = { ...ctx, laborPctOverride: null };
  const materials: MaterialLine[] = [];
  const labor: LaborLine[] = [];
  const equipment: EquipmentLine[] = [];
  const notes: string[] = [];
  const add = (t: TakeoffResult) => mergeLines(materials, t.materials, labor, t.labor, equipment, t.equipment);
  const breakdown: MarkBreakdownLine[] = [];

  const floorTiles = new Map<string, number>();
  const wallTiles = new Map<string, number>();
  let topping = 0, paint = 0, skirtTile = 0, skirtWood = 0, cornice = 0, ceilPaint = 0, waterproof = 0, totalFloor = 0;
  const ceilings: Record<'gypsum' | 'fiber_cement', number> = { gypsum: 0, fiber_cement: 0 };

  for (const e of entries) {
    const n = Math.max(1, pos(e.count));
    const q = roomQuantities(e);
    totalFloor += q.floorArea * n;
    if (e.floor === 'tile') floorTiles.set(e.floorTile, (floorTiles.get(e.floorTile) ?? 0) + q.floorArea * n);
    if (e.floor === 'plain_cement') topping += q.floorArea * n;
    if (q.wallTileArea > 0) wallTiles.set(e.wallTile, (wallTiles.get(e.wallTile) ?? 0) + q.wallTileArea * n);
    paint += q.paintArea * n;
    if (e.skirting === 'tile') skirtTile += q.skirting * n;
    if (e.skirting === 'wood') skirtWood += q.skirting * n;
    cornice += q.cornice * n;
    if (e.ceiling !== 'none') {
      ceilings[e.ceiling] += q.ceilingArea * n;
      if (e.ceilingPaint) ceilPaint += q.ceilingArea * n;
    }
    waterproof += q.waterproofArea * n;
    const bits = [
      e.floor === 'tile' ? `${e.floorTile} floor` : e.floor === 'plain_cement' ? 'cement floor' : '',
      e.walls === 'paint' ? 'painted walls' : e.walls === 'tile_full' ? 'tiled walls' : e.walls === 'tile_partial' ? `tiles to ${e.wallTileHeight}m` : '',
      e.ceiling === 'gypsum' ? 'gypsum ceiling' : e.ceiling === 'fiber_cement' ? 'fiber-cement ceiling' : '',
      e.waterproofing ? 'waterproofed' : '',
    ].filter(Boolean);
    breakdown.push({
      id: e.id,
      mark: e.mark || 'R1',
      elementLabel: e.label || 'Room',
      qty: r2(q.floorArea * n),
      unit: 'm²',
      detail: `${pos(e.areaOverride) > 0 ? `${e.areaOverride} m²` : `${e.length}×${e.width}m`} × ${n} • ${bits.join(', ')}`,
    });
  }

  const tile = (area: number, size: string, id: string, label: string) =>
    add(calcTiling({ inputMode: 'direct_area', length: 0, width: 0, count: 1, deductionArea: 0, directArea: r2(area), tileSizeKey: size as RoomEntry['floorTile'], customTileWcm: 60, customTileHcm: 60, settingMethod: 'adhesive', adhesiveCoverageSqm: 4.5, groutCoverageSqm: 7, wastePct: inputs.tileWastePct, entries: [{ id, mark: id, label, inputMode: 'direct_area', length: 0, widthOrHeight: 0, deductionArea: 0, directArea: r2(area), count: 1 }] }, sub));
  for (const [size, area] of floorTiles) {
    tile(area, size, `ft_${size}`, 'Floor tiles');
    notes.push(`Floor tiles ${size} cm: ${r2(area)} m².`);
  }
  for (const [size, area] of wallTiles) {
    tile(area, size, `wt_${size}`, 'Wall tiles');
    notes.push(`Wall tiles ${size} cm: ${r2(area)} m² (door openings deducted).`);
  }
  if (topping > 0) {
    const vol = topping * (pos(inputs.toppingMm) / 1000) * 1.05;
    mergeLines(materials, [makeMaterial(sub, 'cement_portland_40kg', vol * 14.5, `Floor topping 1:2 (${inputs.toppingMm}mm) @ 14.5 bags/m³`), makeMaterial(sub, 'sand_washed_m3', vol * 1.0, 'Floor topping sand @ 1.0 m³/m³')], labor, [], equipment, []);
    labor.push(makeLabor(sub, 'labor_floor_topping_sqm', topping, `${r2(topping)} m² plain cement finish`));
    notes.push(`Plain cement floor: ${r2(topping)} m² × ${inputs.toppingMm}mm topping.`);
  }
  const paintRun = (area: number, system: RoomFinishesInputs['paintSystem'], skim: boolean, id: string) =>
    add(calcPainting({ inputMode: 'direct_area', length: 0, height: 0, count: 1, openingsArea: 0, directArea: r2(area), system, includeSkimcoat: skim, primerCoats: 1, topcoatCoats: 2, wastePct: 5, entries: [{ id, mark: id, label: id, inputMode: 'direct_area', length: 0, widthOrHeight: 0, deductionArea: 0, directArea: r2(area), count: 1 }] }, sub));
  if (paint > 0) {
    paintRun(paint, inputs.paintSystem, inputs.skimcoat, 'Walls');
    notes.push(`Wall paint: ${r2(paint)} m² (doors, windows and tiled areas deducted).`);
  }
  for (const k of ['gypsum', 'fiber_cement'] as const) {
    if (ceilings[k] <= 0) continue;
    add(calcCeilingDrywall({ mode: 'ceiling', length: 0, widthOrHeight: 0, count: 1, openingsArea: 0, boardType: k === 'gypsum' ? 'gypsum_9mm' : 'ficem_4_5mm', framingSpacing: 0.6, wastePct: 10, entries: [{ id: `cl_${k}`, mark: 'CL', label: 'Ceiling', inputMode: 'direct_area', length: 0, widthOrHeight: 0, deductionArea: 0, directArea: r2(ceilings[k]), count: 1 }] }, sub));
    notes.push(`${k === 'gypsum' ? 'Gypsum 9mm' : 'Fiber-cement 4.5mm'} ceiling: ${r2(ceilings[k])} m² with metal framing.`);
  }
  if (ceilPaint > 0) {
    paintRun(ceilPaint, 'ceiling_latex', false, 'Ceiling');
    notes.push(`Ceiling paint: ${r2(ceilPaint)} m².`);
  }
  const lm = (priceId: string, laborId: string, qty: number, label: string) => {
    if (qty <= 0) return;
    mergeLines(materials, [makeMaterial(sub, priceId, qty * 1.05, `${label} + 5% cutting waste`)], labor, [makeLabor(sub, laborId, qty, label)], equipment, []);
  };
  lm('skirting_tile_lm', 'labor_skirting_lm', skirtTile, `${r2(skirtTile)} l.m. tile skirting`);
  lm('skirting_wood_lm', 'labor_skirting_lm', skirtWood, `${r2(skirtWood)} l.m. wood/PVC skirting`);
  lm('cornice_lm', 'labor_cornice_lm', cornice, `${r2(cornice)} l.m. cornice`);
  if (skirtTile + skirtWood > 0) notes.push(`Skirting: ${r2(skirtTile + skirtWood)} l.m. (room perimeter minus doors; not added where walls are fully tiled).`);
  if (cornice > 0) notes.push(`Cornice: ${r2(cornice)} l.m. around ceilings.`);
  if (waterproof > 0) {
    mergeLines(materials, [makeMaterial(sub, 'waterproofing_cementitious_20kg', waterproof / 10, `2 coats ≈ 10 m²/pail`)], labor, [makeLabor(sub, 'labor_waterproofing_sqm', waterproof, 'Floor + 300mm wall upturn')], equipment, []);
    notes.push(`Waterproofing: ${r2(waterproof)} m² (floor + 300mm up the walls, minus doors).`);
  }

  const marksSummary = formatMarksSummary(entries.map((e) => e.mark || 'R1'));
  const parts = [
    `${entries.length} room${entries.length === 1 ? '' : 's'} (${marksSummary})`,
    `${r2(totalFloor)} m² floor`,
    paint > 0 ? `${r2(paint)} m² paint` : '',
    skirtTile + skirtWood > 0 ? `${r2(skirtTile + skirtWood)} l.m. skirting` : '',
  ].filter(Boolean);

  return finalizeTakeoff(
    {
      tradeId: 'room_finishes',
      division: 'architectural',
      dpwhItemCode: 'Item 1018 / 1032 / 1003',
      dpwhItemTitle: 'Room Finishes (Floor, Walls, Ceiling)',
      primaryQty: r2(totalFloor),
      primaryUnit: 'm²',
      summaryBadge: parts.join(' • '),
      marksSummary,
      markBreakdown: breakdown,
      formulaNotes: notes,
      materials,
      labor,
      equipment,
    },
    ctx
  );
}
