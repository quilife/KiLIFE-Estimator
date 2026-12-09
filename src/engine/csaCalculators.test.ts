import { describe, expect, it } from 'vitest';
import { createPriceMap, DEFAULT_PH_PRICE_BOOK } from '../data/phPriceBook';
import { createSamplePhResidenceProject } from '../data/tradesMeta';
import {
  calcCeilingDrywall,
  calcConcrete,
  calcEarthworks,
  calcFormworks,
  calcMasonry,
  calcPainting,
  calcRebar,
  calcRoofing,
  calcTiling,
  splitScheduleByMark,
  type CalcContext,
} from './csaCalculators';
import { evaluateProject, getDpwhAutoBrackets, MANUAL_CUTS_BOQ_ITEM_ID } from './projectSummary';
import { DEFAULT_CUTTING_SETTINGS } from './cuttingList';
import { mergePriceBookWithDefaults } from '../utils/storage';

const priceMap = createPriceMap(DEFAULT_PH_PRICE_BOOK);
const ncrCtx: CalcContext = {
  priceMap,
  laborRegionMultiplier: 1.0,
  laborPctOverride: null,
};

describe('Philippine CSA Calculators (Fajardo & DPWH Standards)', () => {
  it('computes Fajardo 40kg Class A concrete mix accurately', () => {
    // 10m × 5m × 0.2m = 10.0 m³ net; 0% waste -> 90 bags cement, 5 m³ sand, 10 m³ gravel
    const res = calcConcrete(
      {
        shape: 'slab',
        length: 10,
        width: 5,
        thickness: 0.2,
        diameter: 0.4,
        directVolume: 10,
        count: 1,
        mixClass: 'A',
        useReadyMix: false,
        wastePct: 0,
      },
      ncrCtx
    );

    expect(res.primaryQty).toBe(10);
    const cement = res.materials.find((m) => m.priceId === 'cement_portland_40kg');
    const sand = res.materials.find((m) => m.priceId === 'sand_washed_m3');
    const gravel = res.materials.find((m) => m.priceId === 'gravel_34_m3');
    expect(cement?.orderQty).toBe(90);
    expect(sand?.orderQty).toBe(5);
    expect(gravel?.orderQty).toBe(10);
    expect(res.directCost).toBeGreaterThan(0);
  });

  it('computes 6" CHB masonry with Fajardo mortar + 2-side 16mm plastering + rebar', () => {
    // 10m × 3m = 30 m² wall, 0 openings, 0% waste -> 375 CHB pcs
    const res = calcMasonry(
      {
        length: 10,
        height: 3,
        count: 1,
        openingsArea: 0,
        chbSize: '6',
        includeRebar: true,
        rebarSpacing: 0.6,
        plasterSides: 2,
        plasterThicknessMm: 16,
        wastePct: 0,
      },
      ncrCtx
    );

    expect(res.primaryQty).toBe(30);
    const chb = res.materials.find((m) => m.priceId === 'chb_6_pc');
    expect(chb?.orderQty).toBe(375);
    // Mortar cement: 30 * 1.018 = 30.54; Plaster cement: 60 m² * 0.016m * 12 = 11.52 -> total = 42.06 -> ceil 43 bags
    const cement = res.materials.find((m) => m.priceId === 'cement_portland_40kg');
    expect(cement?.orderQty).toBe(43);
    const rebar = res.materials.find((m) => m.priceId === 'rebar_10mm_kg');
    expect(rebar?.orderQty).toBeGreaterThan(60);
  });

  it('computes rebar kg, commercial bar count & #16 tie wire for column + stirrups', () => {
    const res = calcRebar(
      {
        mode: 'column_beam',
        length: 10,
        width: 6,
        spacingX: 0.15,
        spacingY: 0.15,
        layers: 1,
        memberLength: 3.0,
        memberCount: 4,
        mainBarCount: 6,
        coreWidth: 0.22,
        coreDepth: 0.22,
        stirrupSpacing: 0.15,
        stirrupSizeMm: 10,
        cutLength: 6,
        cutCount: 10,
        barSizeMm: 16,
        commercialLength: 6,
        spliceWastePct: 10,
        tieWireFactor: 0.015,
      },
      ncrCtx
    );

    // Main bars: 3.0 * 6 * 4 * 1.1 = 79.2m * 1.578 kg/m = 124.98 kg
    const main = res.materials.find((m) => m.priceId === 'rebar_16mm_kg');
    const ties = res.materials.find((m) => m.priceId === 'rebar_10mm_kg');
    const wire = res.materials.find((m) => m.priceId === 'tie_wire_16_kg');
    expect(main?.rawQty).toBeCloseTo(124.98, 1);
    expect(ties?.rawQty).toBeGreaterThan(50);
    expect(wire?.rawQty).toBeCloseTo(res.primaryQty * 0.015, 1);
  });

  it('computes earthworks, formworks, tiling, painting, ceiling & roofing without NaN', () => {
    const ew = calcEarthworks(
      {
        workType: 'excavation',
        length: 2,
        width: 2,
        depth: 1.5,
        count: 4,
        soilType: 'common_soil',
        useEquipment: true,
        wastePct: 5,
      },
      ncrCtx
    );
    expect(ew.primaryQty).toBe(24);
    expect(ew.laborCost).toBeGreaterThan(0);

    const fw = calcFormworks(
      {
        elementType: 'column',
        width: 0.3,
        depth: 0.3,
        lengthOrHeight: 3,
        directArea: 0,
        count: 10,
        plywoodType: 'phenolic_12',
        reuses: 3,
        wastePct: 10,
      },
      ncrCtx
    );
    // 2*(0.3+0.3)*3*10 = 36 m²
    expect(fw.primaryQty).toBe(36);

    const tile = calcTiling(
      {
        inputMode: 'direct_area',
        length: 0,
        width: 0,
        count: 1,
        deductionArea: 0,
        directArea: 36,
        tileSizeKey: '60x60',
        customTileWcm: 60,
        customTileHcm: 60,
        settingMethod: 'adhesive',
        adhesiveCoverageSqm: 4.5,
        groutCoverageSqm: 6,
        wastePct: 10,
      },
      ncrCtx
    );
    // 36 / 0.36 = 100 * 1.1 = 110 pcs
    const tileMat = tile.materials.find((m) => m.priceId === 'tile_60x60_pc');
    expect(tileMat?.orderQty).toBe(110);

    const paint = calcPainting(
      {
        inputMode: 'direct_area',
        length: 0,
        height: 0,
        count: 1,
        openingsArea: 0,
        directArea: 100,
        system: 'interior_latex',
        includeSkimcoat: true,
        primerCoats: 1,
        topcoatCoats: 2,
        wastePct: 0,
      },
      ncrCtx
    );
    expect(paint.materials.find((m) => m.priceId === 'paint_primer_gal')?.orderQty).toBe(4);
    expect(paint.materials.find((m) => m.priceId === 'paint_latex_top_gal')?.orderQty).toBe(8);

    const ceil = calcCeilingDrywall(
      {
        mode: 'ceiling',
        length: 10,
        widthOrHeight: 6,
        count: 1,
        openingsArea: 0,
        boardType: 'gypsum_9mm',
        framingSpacing: 0.4,
        wastePct: 10,
      },
      ncrCtx
    );
    expect(ceil.primaryQty).toBe(60);
    expect(ceil.materials.length).toBeGreaterThanOrEqual(4);

    const roof = calcRoofing(
      {
        planLength: 10,
        planWidth: 6,
        pitchDeg: 25,
        roofStyle: 'gable',
        sheetProfile: 'rib_type',
        effectiveWidthM: 1.0,
        includeInsulation: true,
        includePurlins: true,
        purlinSpacingM: 0.8,
        wastePct: 8,
      },
      ncrCtx
    );
    // 60 / cos(25°) ≈ 66.20 m²
    expect(roof.primaryQty).toBeCloseTo(66.2, 1);
    expect(roof.equipmentCost).toBeGreaterThan(0);
  });

  it('switches cleanly between Private Contractor & DPWH DUPA modes and consolidates BOM', () => {
    const sample = createSamplePhResidenceProject();

    // Private mode evaluation
    const privRes = evaluateProject({ ...sample, mode: 'private' }, priceMap);
    expect(privRes.evaluatedItems.length).toBe(sample.items.length);
    expect(privRes.summary.grandTotal).toBeGreaterThan(privRes.summary.totalDirectCost);
    expect(privRes.summary.costPerSqm).toBeGreaterThan(0);

    // Consolidated cement should merge concrete + CHB mortar + plaster into 1 BOM row
    const cementRows = privRes.bom.filter((r) => r.priceId === 'cement_portland_40kg');
    expect(cementRows.length).toBe(1);
    expect(cementRows[0].usedInItems.length).toBeGreaterThanOrEqual(3);

    // DPWH mode evaluation
    const dpwhRes = evaluateProject({ ...sample, mode: 'dpwh' }, priceMap);
    const brackets = getDpwhAutoBrackets(dpwhRes.summary.totalDirectCost);
    expect(dpwhRes.summary.effectiveOcmPct).toBe(brackets.ocmPct);
    expect(dpwhRes.summary.effectiveProfitPct).toBe(brackets.profitPct);
    expect(dpwhRes.summary.vatPct).toBe(5);
    expect(dpwhRes.summary.vatAmount).toBeCloseTo(
      (dpwhRes.summary.totalDirectCost + dpwhRes.summary.totalIndirectBeforeVat) * 0.05,
      1
    );
  });

  it('calculates multi-mark structural schedules (C1, C2, B1, B2) and splits cleanly by mark', () => {
    const concInputs = {
      shape: 'column_beam' as const,
      length: 3,
      width: 0.3,
      thickness: 0.3,
      diameter: 0.4,
      directVolume: 0,
      count: 1,
      mixClass: 'A' as const,
      useReadyMix: false,
      wastePct: 0,
      entries: [
        // C1: 0.35 * 0.35 * 3.0 * 4 = 1.47 m³
        { id: 'c1', mark: 'C1', elementType: 'column' as const, width: 0.35, thickness: 0.35, length: 3.0, diameter: 0, directVolume: 0, count: 4 },
        // C2: 0.25 * 0.30 * 3.0 * 2 = 0.45 m³
        { id: 'c2', mark: 'C2', elementType: 'column' as const, width: 0.25, thickness: 0.3, length: 3.0, diameter: 0, directVolume: 0, count: 2 },
        // B1: 0.25 * 0.40 * 20 * 1 = 2.00 m³
        { id: 'b1', mark: 'B1', elementType: 'beam' as const, width: 0.25, thickness: 0.4, length: 20, diameter: 0, directVolume: 0, count: 1 },
        // B2: 0.20 * 0.35 * 10 * 1 = 0.70 m³
        { id: 'b2', mark: 'B2', elementType: 'beam' as const, width: 0.2, thickness: 0.35, length: 10, diameter: 0, directVolume: 0, count: 1 },
      ],
    };

    const res = calcConcrete(concInputs, ncrCtx);
    expect(res.primaryQty).toBeCloseTo(4.62, 2);
    expect(res.marksSummary).toBe('C1, C2, B1, B2');
    expect(res.markBreakdown.map((m) => m.mark)).toEqual(['C1', 'C2', 'B1', 'B2']);
    expect(res.markBreakdown[0].qty).toBeCloseTo(1.47, 2);
    expect(res.markBreakdown[2].qty).toBeCloseTo(2.0, 2);

    // Split into 4 individual BOQ items and verify volumes sum back to 4.62 m³
    const split = splitScheduleByMark('concrete', concInputs, '2F Frame');
    expect(split.length).toBe(4);
    expect(split.map((s) => s.mark)).toEqual(['C1', 'C2', 'B1', 'B2']);
    const splitSum = split.reduce(
      (sum, s) => sum + calcConcrete(s.inputs as typeof concInputs, ncrCtx).primaryQty,
      0
    );
    expect(splitSum).toBeCloseTo(4.62, 2);

    // Multi-mark rebar mixing 16mm (C1) + 12mm (B2) + 10mm stirrups
    const rbRes = calcRebar(
      {
        mode: 'column_beam',
        length: 0,
        width: 0,
        spacingX: 0.15,
        spacingY: 0.15,
        layers: 1,
        memberLength: 3,
        memberCount: 1,
        mainBarCount: 4,
        coreWidth: 0.2,
        coreDepth: 0.2,
        stirrupSpacing: 0.15,
        stirrupSizeMm: 10,
        cutLength: 6,
        cutCount: 1,
        barSizeMm: 16,
        commercialLength: 6,
        spliceWastePct: 10,
        tieWireFactor: 0.015,
        entries: [
          {
            id: 'r1', mark: 'C1', elementType: 'column', mode: 'column_beam',
            length: 0, width: 0, spacingX: 0.15, spacingY: 0.15, layers: 1,
            memberLength: 3.2, memberCount: 4, mainBarCount: 6, coreWidth: 0.25, coreDepth: 0.25,
            stirrupSpacing: 0.15, stirrupSizeMm: 10, cutLength: 0, cutCount: 0, barSizeMm: 16,
          },
          {
            id: 'r2', mark: 'B2', elementType: 'beam', mode: 'column_beam',
            length: 0, width: 0, spacingX: 0.15, spacingY: 0.15, layers: 1,
            memberLength: 15, memberCount: 1, mainBarCount: 4, coreWidth: 0.15, coreDepth: 0.25,
            stirrupSpacing: 0.15, stirrupSizeMm: 10, cutLength: 0, cutCount: 0, barSizeMm: 12,
          },
        ],
      },
      ncrCtx
    );
    expect(rbRes.marksSummary).toBe('C1, B2');
    expect(rbRes.materials.some((m) => m.priceId === 'rebar_16mm_kg')).toBe(true);
    expect(rbRes.materials.some((m) => m.priceId === 'rebar_12mm_kg')).toBe(true);
    expect(rbRes.materials.some((m) => m.priceId === 'rebar_10mm_kg')).toBe(true);
  });

  it('computes exact 3D hip roof ridge & 4 hip rafters symmetrically for L×W and W×L', () => {
    // 10m × 6m hip roof @ 22°: ridge = 4m, 4 hip rafters = 2 * 6 * sqrt(2 + tan²(22°)) ≈ 17.65m -> total ridge+hips ≈ 21.65m
    const hipA = calcRoofing(
      {
        planLength: 10,
        planWidth: 6,
        pitchDeg: 22,
        roofStyle: 'hip',
        sheetProfile: 'tile_span',
        effectiveWidthM: 0.95,
        includeInsulation: false,
        includePurlins: false,
        purlinSpacingM: 0.8,
        wastePct: 0,
      },
      ncrCtx
    );
    const hipB = calcRoofing(
      {
        planLength: 6,
        planWidth: 10,
        pitchDeg: 22,
        roofStyle: 'hip',
        sheetProfile: 'tile_span',
        effectiveWidthM: 0.95,
        includeInsulation: false,
        includePurlins: false,
        purlinSpacingM: 0.8,
        wastePct: 0,
      },
      ncrCtx
    );

    const bendedA = hipA.materials.find((m) => m.priceId === 'roof_bended_244m');
    const bendedB = hipB.materials.find((m) => m.priceId === 'roof_bended_244m');
    expect(bendedA).toBeDefined();
    expect(bendedA!.note).toContain('Ridge 21.65m');
    expect(bendedB!.note).toContain('Ridge 21.65m');
    expect(bendedA!.orderQty).toBe(bendedB!.orderQty);
  });

  it('guards against zero-area phantom drywall studs and zero-spacing divisions', () => {
    const emptyDrywall = calcCeilingDrywall(
      {
        mode: 'drywall_double',
        length: 0,
        widthOrHeight: 0,
        count: 1,
        openingsArea: 0,
        boardType: 'gypsum_12mm',
        framingSpacing: 0 as unknown as 0.4,
        wastePct: 10,
        entries: [
          {
            id: 'dw0',
            mark: 'DW1',
            label: 'Empty',
            inputMode: 'direct_area',
            length: 0,
            widthOrHeight: 0,
            deductionArea: 0,
            directArea: 0,
            count: 1,
          },
        ],
      },
      ncrCtx
    );
    expect(emptyDrywall.primaryQty).toBe(0);
    expect(emptyDrywall.directCost).toBe(0);
    expect(emptyDrywall.materials.every((m) => m.orderQty === 0 && Number.isFinite(m.total))).toBe(true);

    const safeMasonry = calcMasonry(
      {
        length: 10,
        height: 3,
        count: 1,
        openingsArea: 0,
        chbSize: '4',
        includeRebar: true,
        rebarSpacing: 0 as unknown as 0.6,
        plasterSides: 1,
        plasterThicknessMm: 16,
        wastePct: 5,
      },
      ncrCtx
    );
    expect(Number.isFinite(safeMasonry.directCost)).toBe(true);
    expect(safeMasonry.directCost).toBeGreaterThan(0);
  });

  it('verifies every priceId across all 9 trades & variants resolves in DEFAULT_PH_PRICE_BOOK with zero NaN', () => {
    const assertValidTakeoff = (res: ReturnType<typeof calcConcrete>) => {
      expect(Number.isFinite(res.directCost)).toBe(true);
      expect(Number.isFinite(res.unitDirectCost)).toBe(true);
      for (const m of res.materials) {
        expect(priceMap[m.priceId], `Missing material priceId: ${m.priceId}`).toBeDefined();
        expect(m.unitPrice).toBeGreaterThan(0);
        expect(Number.isFinite(m.total)).toBe(true);
      }
      for (const l of res.labor) {
        expect(priceMap[l.priceId], `Missing labor priceId: ${l.priceId}`).toBeDefined();
        expect(l.rate).toBeGreaterThan(0);
        expect(Number.isFinite(l.total)).toBe(true);
      }
      for (const eq of res.equipment) {
        expect(priceMap[eq.priceId], `Missing equipment priceId: ${eq.priceId}`).toBeDefined();
        expect(eq.rate).toBeGreaterThan(0);
        expect(Number.isFinite(eq.total)).toBe(true);
      }
    };

    // Earthworks all 3 modes
    for (const workType of ['excavation', 'backfill', 'gravel_bedding'] as const) {
      assertValidTakeoff(
        calcEarthworks(
          { workType, length: 5, width: 2, depth: 1, count: 2, soilType: 'clay', useEquipment: true, wastePct: 5 },
          ncrCtx
        )
      );
    }

    // Concrete all 4 classes × site-mix & RMC
    for (const mixClass of ['AA', 'A', 'B', 'C'] as const) {
      for (const useReadyMix of [false, true]) {
        assertValidTakeoff(
          calcConcrete(
            { shape: 'slab', length: 6, width: 4, thickness: 0.15, diameter: 0.4, directVolume: 5, count: 1, mixClass, useReadyMix, wastePct: 5 },
            ncrCtx
          )
        );
      }
    }

    // Rebar all 7 diameters
    for (const barSizeMm of [10, 12, 16, 20, 25, 28, 32] as const) {
      assertValidTakeoff(
        calcRebar(
          {
            mode: 'direct_bar', length: 5, width: 5, spacingX: 0.15, spacingY: 0.15, layers: 1,
            memberLength: 3, memberCount: 2, mainBarCount: 4, coreWidth: 0.2, coreDepth: 0.2,
            stirrupSpacing: 0.15, stirrupSizeMm: 10, cutLength: 6, cutCount: 10,
            barSizeMm, commercialLength: 6, spliceWastePct: 10, tieWireFactor: 0.015,
          },
          ncrCtx
        )
      );
    }

    // Formworks all 3 plywood types
    for (const plywoodType of ['phenolic_12', 'phenolic_18', 'ordinary_12'] as const) {
      assertValidTakeoff(
        calcFormworks(
          { elementType: 'column', width: 0.3, depth: 0.3, lengthOrHeight: 3, directArea: 10, count: 4, plywoodType, reuses: 3, wastePct: 10 },
          ncrCtx
        )
      );
    }

    // Masonry 4"/5"/6"
    for (const chbSize of ['4', '5', '6'] as const) {
      assertValidTakeoff(
        calcMasonry(
          { length: 10, height: 3, count: 1, openingsArea: 2, chbSize, includeRebar: true, rebarSpacing: 0.6, plasterSides: 2, plasterThicknessMm: 16, wastePct: 5 },
          ncrCtx
        )
      );
    }

    // Tiling all sizes + mortar bed
    for (const tileSizeKey of ['30x30', '40x40', '30x60', '60x60', '60x120', '20x100', 'custom'] as const) {
      assertValidTakeoff(
        calcTiling(
          {
            inputMode: 'direct_area', length: 5, width: 4, count: 1, deductionArea: 0, directArea: 25,
            tileSizeKey, customTileWcm: 50, customTileHcm: 50,
            settingMethod: tileSizeKey === 'custom' ? 'mortar_bed' : 'adhesive',
            adhesiveCoverageSqm: 4.5, groutCoverageSqm: 7, wastePct: 10,
          },
          ncrCtx
        )
      );
    }

    // Painting all 4 systems
    for (const system of ['interior_latex', 'exterior_elastomeric', 'ceiling_latex', 'wood_steel_enamel'] as const) {
      assertValidTakeoff(
        calcPainting(
          { inputMode: 'direct_area', length: 5, height: 3, count: 1, openingsArea: 0, directArea: 80, system, includeSkimcoat: true, primerCoats: 1, topcoatCoats: 2, wastePct: 5 },
          ncrCtx
        )
      );
    }

    // Ceiling & Drywall all boards & modes
    for (const boardType of ['gypsum_9mm', 'gypsum_12mm', 'ficem_4_5mm', 'ficem_6mm'] as const) {
      assertValidTakeoff(
        calcCeilingDrywall(
          { mode: boardType.includes('12') ? 'drywall_double' : 'ceiling', length: 8, widthOrHeight: 4, count: 1, openingsArea: 0, boardType, framingSpacing: 0.4, wastePct: 10 },
          ncrCtx
        )
      );
    }

    // Roofing both profiles
    for (const sheetProfile of ['rib_type', 'tile_span'] as const) {
      assertValidTakeoff(
        calcRoofing(
          { planLength: 10, planWidth: 6, pitchDeg: 20, roofStyle: 'hip', sheetProfile, effectiveWidthM: 0.95, includeInsulation: true, includePurlins: true, purlinSpacingM: 0.8, wastePct: 8 },
          ncrCtx
        )
      );
    }

    // Backup price book merge fills missing defaults & rejects negatives
    const merged = mergePriceBookWithDefaults([
      { ...DEFAULT_PH_PRICE_BOOK[0], unitPrice: 310 },
      { ...DEFAULT_PH_PRICE_BOOK[1], unitPrice: -50 },
    ]);
    expect(merged.length).toBe(DEFAULT_PH_PRICE_BOOK.length);
    expect(merged[0].unitPrice).toBe(310);
    expect(merged[1].unitPrice).toBe(DEFAULT_PH_PRICE_BOOK[1].unitPrice);
  });

  it('reconciles Cutting List commercial bars into BOQ & whole-bar BOM, auto-picks optimal stock length, and unifies steel grade labels', () => {
    const sample = createSamplePhResidenceProject();

    // 1. Auto-optimal stock length picks the recommended lowest-cost/lowest-waste bar length per diameter
    const resAuto = evaluateProject(sample, priceMap);
    const resFixed6m = evaluateProject(
      {
        ...sample,
        cuttingConfig: {
          ...DEFAULT_CUTTING_SETTINGS,
          autoOptimizeStockLength: false,
          stockLengthM: 6,
          perDiameterStockLength: {},
        },
      },
      priceMap
    );

    const auto16 = resAuto.cuttingPlan.byDiameter.find((d) => d.barSizeMm === 16)!;
    const fixed16 = resFixed6m.cuttingPlan.byDiameter.find((d) => d.barSizeMm === 16)!;
    expect(auto16.stockLengthM).toBe(9);
    expect(auto16.wastePct).toBeLessThan(fixed16.wastePct);
    expect(auto16.estimatedMaterialCost).toBeLessThan(fixed16.estimatedMaterialCost);
    expect(resAuto.summary.totalMaterial).toBeLessThan(resFixed6m.summary.totalMaterial);

    // Every diameter picks its own recommended stock length under auto-optimal mode
    for (const d of resAuto.cuttingPlan.byDiameter) {
      const rec = d.comparisons.find((c) => c.isRecommended)!;
      expect(d.stockLengthM).toBe(rec.stockLengthM);
    }

    // 2. Exact centavo match: BOQ rebar total === BOM rebar total === Cutting List ordered cost
    for (const res of [resAuto, resFixed6m]) {
      const boqRebarCost =
        Math.round(
          res.evaluatedItems
            .flatMap((e) => e.takeoff.materials)
            .filter((m) => m.priceId.startsWith('rebar_'))
            .reduce((s, m) => s + m.total, 0) * 100
        ) / 100;
      const bomRebarRows = res.bom.filter((r) => r.priceId.startsWith('rebar_'));
      const bomRebarCost =
        Math.round(bomRebarRows.reduce((s, r) => s + r.totalCost, 0) * 100) / 100;

      expect(boqRebarCost).toBeCloseTo(res.cuttingPlan.totals.totalOrderedCost, 2);
      expect(bomRebarCost).toBeCloseTo(res.cuttingPlan.totals.totalOrderedCost, 2);

      // 3. BOM orders every rebar diameter in whole commercial pieces (pcs), never decimal kg
      for (const row of bomRebarRows) {
        const d = res.cuttingPlan.byDiameter.find(
          (x) => `rebar_${x.barSizeMm}mm_kg` === row.priceId
        )!;
        expect(row.unit).toBe('pc');
        expect(Number.isInteger(row.totalOrderQty)).toBe(true);
        expect(row.totalOrderQty).toBe(d.barsToOrder);
        expect(row.orderPieces).toBe(d.barsToOrder);
        expect(row.stockLengthM).toBe(d.stockLengthM);
        expect(row.orderWeightKg).toBe(d.totalOrderedWeightKg);
        expect(row.pricePerPiece).toBeGreaterThan(0);
      }
    }

    // 4. Consistent steel grade labels across BOQ, BOM, and calculators (Grade 40 vs Grade 60)
    const rebarNamesG40 = [
      ...resAuto.bom.filter((r) => r.priceId.startsWith('rebar_')).map((r) => r.name),
      ...resAuto.evaluatedItems
        .flatMap((e) => e.takeoff.materials)
        .filter((m) => m.priceId.startsWith('rebar_'))
        .map((m) => m.name),
    ];
    expect(rebarNamesG40.length).toBeGreaterThan(0);
    for (const name of rebarNamesG40) {
      expect(name).toContain('(Grade 40)');
      expect(name).not.toMatch(/33\/40|40\/60/);
    }

    const resG60 = evaluateProject(
      {
        ...sample,
        cuttingConfig: {
          ...DEFAULT_CUTTING_SETTINGS,
          steelGrade: 'grade60',
        },
      },
      priceMap
    );
    for (const row of resG60.bom.filter((r) => r.priceId.startsWith('rebar_'))) {
      expect(row.name).toContain('(Grade 60)');
      expect(row.name).not.toContain('Grade 40');
    }

    // 5. Custom manual cuts also reconcile into BOQ & BOM without losing centavos
    const resManual = evaluateProject(
      {
        ...sample,
        manualBarCuts: [
          {
            id: 'mc_1',
            mark: 'ST1',
            description: 'Stair Waist Bars',
            barSizeMm: 12,
            cutLengthM: 4.0,
            qty: 10,
            hasEndHooks: true,
            bendShape: 'u_hook_90',
            memberRole: 'main',
          },
        ],
      },
      priceMap
    );
    expect(resManual.evaluatedItems.some((e) => e.item.id === MANUAL_CUTS_BOQ_ITEM_ID)).toBe(true);
    const manualBoqRebarCost =
      Math.round(
        resManual.evaluatedItems
          .flatMap((e) => e.takeoff.materials)
          .filter((m) => m.priceId.startsWith('rebar_'))
          .reduce((s, m) => s + m.total, 0) * 100
      ) / 100;
    expect(manualBoqRebarCost).toBeCloseTo(resManual.cuttingPlan.totals.totalOrderedCost, 2);

    // 6. Per-diameter manual override stays respected over auto-optimal
    const resOverride = evaluateProject(
      {
        ...sample,
        cuttingConfig: {
          ...DEFAULT_CUTTING_SETTINGS,
          autoOptimizeStockLength: true,
          perDiameterStockLength: { 16: 6 },
        },
      },
      priceMap
    );
    expect(resOverride.cuttingPlan.byDiameter.find((d) => d.barSizeMm === 16)?.stockLengthM).toBe(6);

    // 7. When CHB rebar is excluded from Cutting List, BOM still orders residual 10mm rebar in whole pcs
    const chbOnly = {
      ...sample,
      items: sample.items.filter((i) => i.tradeId === 'masonry'),
      cuttingConfig: {
        ...DEFAULT_CUTTING_SETTINGS,
        includeChbRebar: false,
      },
    };
    const resChbExcluded = evaluateProject(chbOnly, priceMap);
    const chbRebarRow = resChbExcluded.bom.find((r) => r.priceId === 'rebar_10mm_kg');
    expect(chbRebarRow).toBeDefined();
    expect(chbRebarRow!.unit).toBe('pc');
    expect(Number.isInteger(chbRebarRow!.totalOrderQty)).toBe(true);
  });
});
