import { describe, expect, it } from 'vitest';
import { createPriceMap, DEFAULT_PH_PRICE_BOOK } from '../data/phPriceBook';
import { createSampleDpwhRoadProject, TRADES_BY_ID } from '../data/tradesMeta';
import { calculateTrade, splitScheduleByMark } from './csaCalculators';
import { evaluateProject } from './projectSummary';
import type {
  RoadAppurtenancesInputs,
  RoadBaseInputs,
  RoadDrainageInputs,
  RoadEarthworksInputs,
  RoadGeneralInputs,
  RoadPavementInputs,
} from '../types/estimator';

const priceMap = createPriceMap(DEFAULT_PH_PRICE_BOOK);
const ncrCtx = { priceMap, laborRegionMultiplier: 1.0, laborPctOverride: null };

describe('DPWH Blue Book Vol. II Road Calculators', () => {
  it('calculates Part A/B Road General Requirements without inflating fixed provisions', () => {
    const inputs: RoadGeneralInputs = {
      durationMonths: 3,
      includeFieldOffice: true,
      billboardCount: 2,
      includeSafetyHealth: true,
      includeTrafficMgmt: true,
      includeMobDemob: true,
      mobDemobLots: 1,
    };
    const res = calculateTrade('road_general', inputs, {
      ...ncrCtx,
      laborPctOverride: 40, // Should NOT add 40% pakyaw labor onto general requirements
    });

    expect(res.division).toBe('road_general');
    expect(res.primaryQty).toBe(1);
    expect(res.primaryUnit).toBe('lot');
    expect(res.laborCost).toBe(0);
    expect(res.markBreakdown.length).toBe(5);
    expect(res.dpwhItemCode).toContain('A.1.1(8)');
    expect(res.dpwhItemCode).toContain('B.9');
    expect(res.directCost).toBeGreaterThan(400_000);
  });

  it('calculates Part C Road Earthworks across Clearing, Cut, Borrow Embankment, and Subgrade Prep', () => {
    const cutInputs: RoadEarthworksInputs = {
      workType: 'surplus_excavation',
      soilCondition: 'common',
      compactionFactor: 1.0,
      entries: [
        { id: 'c1', station: 'STA 0+000 – 0+200', lengthM: 200, widthM: 9.1, avgDepthM: 0.5 },
      ],
    };
    const cut = calculateTrade('road_earthworks', cutInputs, ncrCtx);
    expect(cut.dpwhItemCode).toBe('Item 102(2)');
    expect(cut.primaryQty).toBeCloseTo(910, 1);
    expect(cut.primaryUnit).toBe('m³');
    // Direct unit cost should fall within realistic PH DPWH Item 102(2) direct rate (₱160–₱280/m³)
    expect(cut.unitDirectCost).toBeGreaterThan(160);
    expect(cut.unitDirectCost).toBeLessThan(280);

    const rockCut = calculateTrade(
      'road_earthworks',
      { ...cutInputs, soilCondition: 'soft_rock' },
      ncrCtx
    );
    expect(rockCut.dpwhItemCode).toBe('Item 102(3)a');
    expect(rockCut.directCost).toBeGreaterThan(cut.directCost * 1.45);

    const borrowFill = calculateTrade(
      'road_earthworks',
      {
        workType: 'embankment',
        soilCondition: 'borrow_haul',
        compactionFactor: 1.2,
        entries: [{ id: 'e1', station: 'STA 0+200 – 0+400', lengthM: 200, widthM: 9.1, avgDepthM: 0.4 }],
      },
      ncrCtx
    );
    expect(borrowFill.dpwhItemCode).toBe('Item 104(2)a');
    expect(borrowFill.materials.some((m) => m.priceId === 'road_borrow_fill_m3')).toBe(true);
    expect(borrowFill.primaryQty).toBeCloseTo(728, 1);

    const subgrade = calculateTrade(
      'road_earthworks',
      {
        workType: 'subgrade_prep',
        soilCondition: 'common',
        compactionFactor: 1.0,
        entries: [{ id: 's1', station: 'STA 0+000 – 0+500', lengthM: 500, widthM: 9.1, avgDepthM: 0 }],
      },
      ncrCtx
    );
    expect(subgrade.dpwhItemCode).toBe('Item 105(1)a');
    expect(subgrade.primaryUnit).toBe('m²');
    expect(subgrade.primaryQty).toBeCloseTo(4550, 1);
  });

  it('calculates Part D Aggregate Subbase (200) & Base (201) with compaction and waste', () => {
    const subbaseInputs: RoadBaseInputs = {
      courseType: 'item_200_subbase',
      compactionFactor: 1.25,
      wastePct: 5,
      entries: [
        { id: 'sb1', station: 'STA 0+000 – 0+500', lengthM: 500, widthM: 9.1, thicknessM: 0.2 },
      ],
    };
    const subbase = calculateTrade('road_base', subbaseInputs, ncrCtx);
    expect(subbase.dpwhItemCode).toBe('Item 200(1)');
    expect(subbase.primaryQty).toBeCloseTo(910, 1);
    expect(subbase.primaryUnit).toBe('m³');
    // Loose ordered material = 910 * 1.25 * 1.05 = 1194.375 m³
    expect(subbase.materials[0].orderQty).toBeCloseTo(1194.38, 1);
    // Realistic PH direct cost ~₱1,800–₱2,300/m³
    expect(subbase.unitDirectCost).toBeGreaterThan(1700);
    expect(subbase.unitDirectCost).toBeLessThan(2400);

    const base = calculateTrade(
      'road_base',
      { ...subbaseInputs, courseType: 'item_201_base' },
      ncrCtx
    );
    expect(base.dpwhItemCode).toBe('Item 201(1)');
    expect(base.unitDirectCost).toBeGreaterThan(subbase.unitDirectCost);
  });

  it('calculates Part E PCCP 0.23m (311(1)c1) & 0.28m (311(1)e1) with dowels/ties isolated from building rebar', () => {
    const pccp23Inputs: RoadPavementInputs = {
      pavementType: 'pccp_311',
      pccpThicknessM: 0.23,
      curingDays: 14,
      useReadyMix: false,
      jointSpacingM: 4.5,
      includeDowelsAndTies: true,
      includeCuringAndSealant: true,
      asphaltThicknessMm: 50,
      coatType: 'none',
      wastePct: 5,
      entries: [
        { id: 'p1', station: 'STA 0+000 – 0+500', lengthM: 500, carriagewayWidthM: 6.1, lanes: 2 },
      ],
    };
    const pccp23 = calculateTrade('road_pavement', pccp23Inputs, ncrCtx);
    expect(pccp23.dpwhItemCode).toBe('Item 311(1)c1');
    expect(pccp23.primaryQty).toBeCloseTo(3050, 1);
    expect(pccp23.primaryUnit).toBe('m²');
    // Direct cost for 0.23m PCCP should be realistic PH benchmark (~₱1,550–₱2,100/m² direct; ~₱2,100–₱2,650/m² ABC)
    expect(pccp23.unitDirectCost).toBeGreaterThan(1550);
    expect(pccp23.unitDirectCost).toBeLessThan(2100);
    // PCCP steel must use road_dowel_bar_kg / road_tie_bar_kg — NOT building rebar_*_kg
    expect(pccp23.materials.some((m) => m.priceId === 'road_dowel_bar_kg')).toBe(true);
    expect(pccp23.materials.some((m) => m.priceId === 'road_tie_bar_kg')).toBe(true);
    expect(pccp23.materials.some((m) => m.priceId.startsWith('rebar_'))).toBe(false);

    const pccp28 = calculateTrade(
      'road_pavement',
      { ...pccp23Inputs, pccpThicknessM: 0.28, curingDays: 7 },
      ncrCtx
    );
    expect(pccp28.dpwhItemCode).toBe('Item 311(1)e2');
    expect(pccp28.unitDirectCost).toBeGreaterThan(pccp23.unitDirectCost);
  });

  it('calculates Part E Hot-Laid Asphalt (Item 310) with Prime Coat (301) and Tack Coat (302)', () => {
    const asphaltInputs: RoadPavementInputs = {
      pavementType: 'asphalt_310',
      pccpThicknessM: 0.23,
      curingDays: 14,
      useReadyMix: false,
      jointSpacingM: 4.5,
      includeDowelsAndTies: false,
      includeCuringAndSealant: false,
      asphaltThicknessMm: 50,
      coatType: 'prime_301',
      wastePct: 5,
      entries: [
        { id: 'a1', station: 'STA 0+000 – 0+200', lengthM: 200, carriagewayWidthM: 6.7, lanes: 2 },
      ],
    };
    const asphalt = calculateTrade('road_pavement', asphaltInputs, ncrCtx);
    expect(asphalt.dpwhItemCode).toBe('Item 310(1)c + 301(1)b');
    expect(asphalt.primaryQty).toBeCloseTo(1340, 1);
    expect(asphalt.materials.some((m) => m.priceId === 'road_hotmix_asphalt_mt')).toBe(true);
    expect(asphalt.materials.some((m) => m.priceId === 'road_emulsified_asphalt_l')).toBe(true);
    expect(asphalt.unitDirectCost).toBeGreaterThan(1100);
    expect(asphalt.unitDirectCost).toBeLessThan(1800);
  });

  it('calculates Part G RCPC 910mm Culvert (500) and Grouted Riprap (505) & Stone Masonry (506)', () => {
    const rcpcInputs: RoadDrainageInputs = {
      drainageType: 'rcpc_500',
      rcpcDiameterMm: 910,
      includeTrenchExcavation: true,
      includeHeadwalls: true,
      wastePct: 5,
      entries: [
        { id: 'd1', station: 'STA 0+180 Cross Drain', lengthM: 10, barrels: 1, heightM: 2, avgThicknessM: 0.5 },
        { id: 'd2', station: 'STA 0+390 Cross Drain', lengthM: 10, barrels: 2, heightM: 2, avgThicknessM: 0.5 },
      ],
    };
    const rcpc = calculateTrade('road_drainage', rcpcInputs, ncrCtx);
    expect(rcpc.dpwhItemCode).toBe('Item 500(1)b3');
    expect(rcpc.primaryQty).toBe(30); // 10*1 + 10*2
    expect(rcpc.primaryUnit).toBe('l.m.');
    expect(rcpc.materials.find((m) => m.priceId === 'rcpc_910mm_pc')?.orderQty).toBe(30);

    const riprap = calculateTrade(
      'road_drainage',
      {
        drainageType: 'grouted_riprap_505',
        rcpcDiameterMm: 910,
        includeTrenchExcavation: false,
        includeHeadwalls: false,
        wastePct: 5,
        entries: [{ id: 'rr1', station: 'STA 0+280 – 0+380', lengthM: 100, barrels: 1, heightM: 2.0, avgThicknessM: 0.5 }],
      },
      ncrCtx
    );
    expect(riprap.dpwhItemCode).toBe('Item 505(2)a');
    expect(riprap.primaryQty).toBe(100);
    expect(riprap.primaryUnit).toBe('m³');
    expect(riprap.materials.some((m) => m.priceId === 'road_boulders_m3')).toBe(true);
  });

  it('calculates Part H Curb & Gutter (600), Sidewalk (601), Guardrail (603) & Thermoplastic Markings (612)', () => {
    const curb = calculateTrade(
      'road_appurtenances',
      {
        appurtenanceType: 'curb_gutter_600',
        sidewalkThicknessM: 0.1,
        markingPattern: 'centerline_edge',
        markingColor: 'both_white_yellow',
        wastePct: 5,
        entries: [{ id: 'cg1', station: 'STA 0+000 – 0+200', lengthM: 200, sides: 2, widthM: 0.45, directAreaSqm: 0 }],
      } as RoadAppurtenancesInputs,
      ncrCtx
    );
    expect(curb.dpwhItemCode).toBe('Item 600(4)');
    expect(curb.primaryQty).toBe(400);
    expect(curb.primaryUnit).toBe('l.m.');

    const markings = calculateTrade(
      'road_appurtenances',
      {
        appurtenanceType: 'thermo_markings_612',
        sidewalkThicknessM: 0.1,
        markingPattern: 'centerline_edge',
        markingColor: 'both_white_yellow',
        wastePct: 5,
        entries: [{ id: 'mk1', station: 'STA 0+000 – 0+500', lengthM: 500, sides: 2, widthM: 0.15, directAreaSqm: 0 }],
      } as RoadAppurtenancesInputs,
      ncrCtx
    );
    expect(markings.dpwhItemCode).toBe('Item 612(1)/(2)');
    expect(markings.primaryQty).toBeCloseTo(200, 1); // 500 * 0.40 m²/l.m.
    expect(markings.unitDirectCost).toBeGreaterThan(850);
    expect(markings.unitDirectCost).toBeLessThan(1400);
  });

  it('splits multi-station road schedules per segment via splitScheduleByMark', () => {
    const split = splitScheduleByMark(
      'road_pavement',
      TRADES_BY_ID.road_pavement.defaultInputs,
      'Main Highway'
    );
    expect(split.length).toBe(2);
    expect(split[0].mark).toContain('STA 0+000');
    expect(split[1].mark).toContain('STA 0+250');
  });

  it('evaluates the complete 500m Sample DPWH PCCP Road POW project accurately in DPWH DUPA mode', () => {
    const roadProject = createSampleDpwhRoadProject();
    const evaluated = evaluateProject(roadProject, priceMap);

    expect(roadProject.mode).toBe('dpwh');
    expect(evaluated.evaluatedItems.length).toBe(11);
    expect(evaluated.bom.length).toBeGreaterThan(10);
    // Building cutting plan should remain completely empty (road dowels/ties are isolated)
    expect(evaluated.cuttingPlan.totals.totalOrderedWeightKg).toBe(0);
    // A realistic 500m 2-lane DPWH PCCP road POW (incl. Part A/B, cut/fill, subbase, 0.23m PCCP, RCPC, riprap, curb, markings)
    // lands roughly in the ₱10M – ₱18M PHP ABC range
    expect(evaluated.summary.grandTotal).toBeGreaterThan(9_000_000);
    expect(evaluated.summary.grandTotal).toBeLessThan(20_000_000);
    // Auto-bracket DPWH D.O. 197 for ₱5M–₱50M EDC should apply OCM 12%, Profit 8%, VAT 5%
    expect(evaluated.summary.effectiveOcmPct).toBe(12);
    expect(evaluated.summary.effectiveProfitPct).toBe(8);
    // Every material, labor, and equipment line across the entire road project must resolve to a real non-zero Price Book item
    for (const ev of evaluated.evaluatedItems) {
      for (const m of ev.takeoff.materials) {
        expect(priceMap[m.priceId], `Missing material priceId: ${m.priceId}`).toBeDefined();
        expect(m.unitPrice).toBeGreaterThan(0);
      }
      for (const l of ev.takeoff.labor) {
        expect(priceMap[l.priceId], `Missing labor priceId: ${l.priceId}`).toBeDefined();
        expect(l.rate).toBeGreaterThan(0);
      }
      for (const e of ev.takeoff.equipment) {
        expect(priceMap[e.priceId], `Missing equipment priceId: ${e.priceId}`).toBeDefined();
        expect(e.rate).toBeGreaterThan(0);
      }
    }
  });
});
