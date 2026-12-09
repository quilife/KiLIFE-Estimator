import { describe, expect, it } from 'vitest';
import { createPriceMap, DEFAULT_PH_PRICE_BOOK } from '../data/phPriceBook';
import { createSamplePhResidenceProject } from '../data/tradesMeta';
import {
  buildProjectCuttingPlan,
  computeSpliceSpec,
  DEFAULT_CUTTING_SETTINGS,
  expandContinuousRunToCuts,
  optimize1DStock,
} from './cuttingList';
import {
  calc90HookGeometry,
  calcClosedTieGeometry,
  calcManualShapeGeometry,
  calcStirrupsPerMember,
  checkRebarEntryNscpCompliance,
  parseStirrupNotation,
} from './rebarDetailing';
import { syncConcreteToFormworks, syncConcreteToRebar } from './memberSync';

const priceMap = createPriceMap(DEFAULT_PH_PRICE_BOOK);

describe('NSCP 2015 Rebar Cutting List, Splices & 1D Optimizer', () => {
  it('enforces exact NSCP 2015 Table 425.4.2.2 / 425.5.2.1 / 425.5.5.1 lap splices & 300mm minimum', () => {
    // 10mm Custom 20d (=0.20m -> clamped to NSCP 300mm minimum!)
    const minSpec = computeSpliceSpec(10, {
      ...DEFAULT_CUTTING_SETTINGS,
      spliceClass: 'custom',
      customSpliceD: 20,
    });
    expect(minSpec.lapLengthM).toBe(0.3);

    // 16mm Grade 40 (275 MPa), 21 MPa Class B Tension:
    // ld = 275 / (2.1 * sqrt(21)) * 16 = 457.2mm -> Class B = 1.3 * 457.2 = 594.4mm -> rounded up to 50mm = 0.60m
    const g40_16 = computeSpliceSpec(16, {
      ...DEFAULT_CUTTING_SETTINGS,
      steelGrade: 'grade40',
      concreteMpa: 21,
      spliceClass: 'tension_B',
    });
    expect(g40_16.lapLengthM).toBe(0.6);

    // 16mm Grade 60 (415 MPa), 21 MPa Class B Tension:
    // ld = 415 / (2.1 * sqrt(21)) * 16 = 690.0mm -> Class B = 897.0mm -> 0.90m
    const g60_16 = computeSpliceSpec(16, {
      ...DEFAULT_CUTTING_SETTINGS,
      steelGrade: 'grade60',
      concreteMpa: 21,
      spliceClass: 'tension_B',
    });
    expect(g60_16.lapLengthM).toBe(0.9);
    expect(g60_16.lapLengthM).toBeGreaterThan(g40_16.lapLengthM);

    // 25mm Grade 60 (415 MPa), 21 MPa uses 1.7 divisor (NSCP Table 425.4.2.2 >=25mm):
    // ld = 415 / (1.7 * sqrt(21)) * 25 = 1331.8mm -> Class B = 1731.3mm -> 1.75m
    const g60_25 = computeSpliceSpec(25, {
      ...DEFAULT_CUTTING_SETTINGS,
      steelGrade: 'grade60',
      concreteMpa: 21,
      spliceClass: 'tension_B',
    });
    expect(g60_25.lapLengthM).toBe(1.75);

    // NSCP 425.5.5.1 Compression splice: 0.071 * fy * db; +1/3 when fc' < 21 MPa
    const comp21 = computeSpliceSpec(20, {
      ...DEFAULT_CUTTING_SETTINGS,
      steelGrade: 'grade60',
      concreteMpa: 21,
      spliceClass: 'compression',
    });
    const comp17 = computeSpliceSpec(20, {
      ...DEFAULT_CUTTING_SETTINGS,
      steelGrade: 'grade60',
      concreteMpa: 17,
      spliceClass: 'compression',
    });
    // 0.071 * 415 * 20 = 589.3mm -> 0.60m; at 17 MPa (* 4/3) = 785.7mm -> 0.80m
    expect(comp21.lapLengthM).toBe(0.6);
    expect(comp17.lapLengthM).toBe(0.8);

    // Top bar 1.3x increases tension lap length
    const g40Top = computeSpliceSpec(16, {
      ...DEFAULT_CUTTING_SETTINGS,
      steelGrade: 'grade40',
      concreteMpa: 21,
      spliceClass: 'tension_B',
      topBarFactor: true,
    });
    expect(g40Top.lapLengthM).toBeGreaterThan(g40_16.lapLengthM);

    // 10mm NSCP Table 425.3.2 seismic 135° ties straight extension = 2 * max(6d, 75mm) = 0.15m
    expect(g40_16.seismic135TieTotalHookM).toBeCloseTo(0.192, 2);

    // 32mm coupler advisory
    const bigBar = computeSpliceSpec(32, DEFAULT_CUTTING_SETTINGS);
    expect(bigBar.couplerWarning).toBeTruthy();

    // NSCP 418.6.4.4 compliance warning when 1st tie offset > 50mm
    const badOffsetChecks = checkRebarEntryNscpCompliance({
      id: 'chk1',
      mark: 'C1',
      elementType: 'column',
      mode: 'column_beam',
      length: 0,
      width: 0,
      spacingX: 0.15,
      spacingY: 0.15,
      layers: 1,
      memberLength: 3.2,
      memberCount: 1,
      mainBarCount: 6,
      coreWidth: 0.27,
      coreDepth: 0.27,
      stirrupSpacing: 0.15,
      stirrupSizeMm: 10,
      stirrupPattern: 'zoned',
      stirrupFirstOffsetMm: 100,
      stirrupZone1Count: 3,
      stirrupZone1SpacingMm: 100,
      stirrupZone2Count: 5,
      stirrupZone2SpacingMm: 150,
      stirrupRestSpacingMm: 200,
      stirrupBothEnds: true,
      clearSpansPerMember: 1,
      cutLength: 0,
      cutCount: 0,
      barSizeMm: 16,
    });
    expect(badOffsetChecks.some((c) => c.section === 'NSCP 418.6.4.4' && c.severity === 'warn')).toBe(true);
    expect(badOffsetChecks.some((c) => c.section === 'NSCP 418.7.5.5')).toBe(true);
  });

  it('preserves exact continuous run length and obeys <= stockLength with 50/50 staggered splices', () => {
    const cases = [
      { runLengthM: 7.65, qtyRuns: 6, stockLengthM: 6, lapLengthM: 0.65, staggerSplices: true },
      { runLengthM: 22.4, qtyRuns: 6, stockLengthM: 6, lapLengthM: 0.65, staggerSplices: true },
      { runLengthM: 14.0, qtyRuns: 4, stockLengthM: 9, lapLengthM: 0.9, staggerSplices: true },
      { runLengthM: 10.5, qtyRuns: 5, stockLengthM: 6, lapLengthM: 0.5, staggerSplices: false },
      { runLengthM: 4.2, qtyRuns: 8, stockLengthM: 6, lapLengthM: 0.65, staggerSplices: true },
    ];

    for (const c of cases) {
      const res = expandContinuousRunToCuts(c);
      const totalRuns = res.sets.reduce((s, set) => s + set.runCount, 0);
      expect(totalRuns).toBe(c.qtyRuns);

      for (const set of res.sets) {
        // Every individual cut must fit in commercial stock
        for (const cut of set.cutLengthsM) {
          expect(cut).toBeGreaterThan(0);
          expect(cut).toBeLessThanOrEqual(c.stockLengthM + 1e-4);
        }
        // Net covered run === sum(cuts) - splices * lapLengthM
        const sumCuts = set.cutLengthsM.reduce((a, b) => a + b, 0);
        const covered = sumCuts - set.splicesPerRun * c.lapLengthM;
        expect(covered).toBeCloseTo(c.runLengthM, 2);
      }

      // Verify stagger separation >= 1.3 * lapLengthM when 2 sets produced
      if (res.sets.length === 2) {
        const splicePosA = res.sets[0].cutLengthsM[0];
        const splicePosB = res.sets[1].cutLengthsM[0];
        expect(Math.abs(splicePosA - splicePosB)).toBeGreaterThanOrEqual(1.3 * c.lapLengthM - 0.05);
      }
    }
  });

  it('conserves exact steel length in 1D Best-Fit Decreasing optimization', () => {
    const pieces = [
      ...Array.from({ length: 8 }, () => ({ mark: 'C1', role: 'main' as const, label: 'C1 Bar', lengthM: 3.6 })),
      ...Array.from({ length: 8 }, () => ({ mark: 'B2', role: 'main' as const, label: 'B2 Bar', lengthM: 2.3 })),
      ...Array.from({ length: 12 }, () => ({ mark: 'C1', role: 'stirrup' as const, label: 'C1 Tie', lengthM: 1.15 })),
    ];

    const packed = optimize1DStock(pieces, 6.0, 0, 0.6);
    const totalInputLen = pieces.reduce((s, p) => s + p.lengthM, 0);
    expect(packed.totalNetCutM).toBeCloseTo(totalInputLen, 2);
    // Conservation: net cut + reusable offcut + scrap === barsToOrder * stockLengthM
    expect(packed.totalNetCutM + packed.reusableOffcutM + packed.scrapM).toBeCloseTo(
      packed.barsToOrder * 6.0,
      1
    );
    // 8×(3.6+2.3=5.9m) packs into 8 bars, plus 12×1.15m packs 5 per bar (3 bars) -> 11 bars total!
    expect(packed.barsToOrder).toBe(11);
    expect(packed.wastePct).toBeLessThan(8);
  });

  it('builds complete multi-diameter cutting plan, stock comparisons & C-Purlin plan for Sample PH Residence', () => {
    const sample = createSamplePhResidenceProject();
    const plan = buildProjectCuttingPlan(sample, priceMap);

    // Sample house uses 16mm, 12mm, 10mm rebar
    expect(plan.byDiameter.map((d) => d.barSizeMm)).toEqual([16, 12, 10]);
    expect(plan.totals.totalBarsToOrder).toBeGreaterThan(100);
    expect(plan.totals.totalSplices).toBeGreaterThan(0);

    for (const d of plan.byDiameter) {
      // Every diameter compares all 4 PH stock lengths and flags 1 recommended
      expect(d.comparisons.length).toBe(4);
      expect(d.comparisons.filter((c) => c.isRecommended).length).toBe(1);
      expect(d.patterns.length).toBeGreaterThan(0);
      expect(d.bbsRows.length).toBeGreaterThan(0);
    }

    // Roofing C-Purlins plan should also be auto-extracted
    expect(plan.purlinPlan).not.toBeNull();
    expect(plan.purlinPlan!.barsToOrder).toBeGreaterThan(0);
  });

  it('computes exact zoned seismic stirrup counts (1@50, 3@100, 5@150, rest@200 both ends) and multi-storey spans', () => {
    // Column clear height 3.20m (3200mm), both ends: 1@50 + 3@100 (300) + 5@150 (750) = 1100mm each end (2200mm total)
    // Remaining middle gap = 1000mm @ 200mm -> 5 spaces -> 4 interior ties
    // Total = 9 ties × 2 ends + 4 mid = 22 ties!
    const stats = calcStirrupsPerMember({
      id: 'c1',
      mark: 'C1',
      elementType: 'column',
      mode: 'column_beam',
      length: 0,
      width: 0,
      spacingX: 0.15,
      spacingY: 0.15,
      layers: 1,
      memberLength: 3.2,
      memberCount: 1,
      mainBarCount: 6,
      coreWidth: 0.27,
      coreDepth: 0.27,
      stirrupSpacing: 0.15,
      stirrupSizeMm: 10,
      stirrupPattern: 'zoned',
      stirrupFirstOffsetMm: 50,
      stirrupZone1Count: 3,
      stirrupZone1SpacingMm: 100,
      stirrupZone2Count: 5,
      stirrupZone2SpacingMm: 150,
      stirrupRestSpacingMm: 200,
      stirrupBothEnds: true,
      clearSpansPerMember: 1,
      cutLength: 0,
      cutCount: 0,
      barSizeMm: 16,
    });
    expect(stats.perSpan).toBe(22);
    expect(stats.midTiesPerSpan).toBe(4);
    expect(stats.totalPerMember).toBe(22);

    // 2-storey column (6.40m = 2 clear spans of 3.20m) -> 2 × 22 = 44 ties
    const twoStorey = calcStirrupsPerMember({
      id: 'c2',
      mark: 'C1',
      elementType: 'column',
      mode: 'column_beam',
      length: 0,
      width: 0,
      spacingX: 0.15,
      spacingY: 0.15,
      layers: 1,
      memberLength: 6.4,
      memberCount: 1,
      mainBarCount: 6,
      coreWidth: 0.27,
      coreDepth: 0.27,
      stirrupSpacing: 0.15,
      stirrupSizeMm: 10,
      stirrupPattern: 'zoned',
      stirrupFirstOffsetMm: 50,
      stirrupZone1Count: 3,
      stirrupZone1SpacingMm: 100,
      stirrupZone2Count: 5,
      stirrupZone2SpacingMm: 150,
      stirrupRestSpacingMm: 200,
      stirrupBothEnds: true,
      clearSpansPerMember: 2,
      cutLength: 0,
      cutCount: 0,
      barSizeMm: 16,
    });
    expect(twoStorey.totalPerMember).toBe(44);
  });

  it('accounts for NSCP mandrel pin diameters & centerline bend deductions on 90°, 45° and 135° seismic bends', () => {
    // Closed 10mm seismic tie on 270×270mm outer core (Pin Ø40mm, 2×75mm seismic ext)
    const tieWithDed = calcClosedTieGeometry(0.27, 0.27, 10, true);
    const tieGross = calcClosedTieGeometry(0.27, 0.27, 10, false);
    expect(tieWithDed.pinDiameterMm).toBe(40);
    expect(tieWithDed.seismicHookExtMm).toBe(75);
    expect(tieWithDed.cutLengthM).toBeCloseTo(1.226, 2);
    expect(tieWithDed.cutLengthM).toBeLessThan(tieGross.cutLengthM);
    expect(tieWithDed.bendDeductionM).toBeGreaterThan(0.03);

    // 16mm 90° standard hook (Pin Ø96mm = 6d): centerline 13.5d (0.216m) < gross 16d (0.256m)
    const hook16Ded = calc90HookGeometry(16, true);
    const hook16Gross = calc90HookGeometry(16, false);
    expect(hook16Ded.pinDiameterMm).toBe(96);
    expect(hook16Ded.additionPerHookM).toBeCloseTo(0.216, 2);
    expect(hook16Gross.additionPerHookM).toBeCloseTo(0.256, 2);
    expect(hook16Ded.additionPerHookM).toBeLessThan(hook16Gross.additionPerHookM);

    // 32mm bar uses 8d pin (Ø256mm) per NSCP Table 425.3.1
    const hook32 = calc90HookGeometry(32, true);
    expect(hook32.pinDiameterMm).toBe(256);

    // Cranked 45° bar deducts 2×1d = 24mm on 12mm bar
    const crank = calcManualShapeGeometry({
      shape: 'cranked_45',
      dimAM: 4.0,
      barSizeMm: 12,
      applyBendDeduction: true,
    });
    expect(crank.cutLengthM).toBeCloseTo(3.976, 3);
  });

  it('syncs Concrete marks (C1, B1, F1, S1) to Formworks & Rebar with automatic NSCP cover', () => {
    const conc = {
      shape: 'column_beam' as const,
      length: 3.2,
      width: 0.35,
      thickness: 0.35,
      diameter: 0.4,
      directVolume: 0,
      count: 1,
      mixClass: 'A' as const,
      useReadyMix: false,
      wastePct: 5,
      entries: [
        { id: 'c1', mark: 'C1', elementType: 'column' as const, width: 0.35, thickness: 0.35, length: 3.2, diameter: 0, directVolume: 0, count: 6 },
        { id: 'b1', mark: 'B1', elementType: 'beam' as const, width: 0.25, thickness: 0.4, length: 18, diameter: 0, directVolume: 0, count: 1 },
        { id: 'f1', mark: 'F1', elementType: 'footing' as const, width: 1.5, thickness: 0.35, length: 1.5, diameter: 0, directVolume: 0, count: 4 },
      ],
    };

    const fw = syncConcreteToFormworks(conc);
    expect(fw.map((x) => x.mark)).toEqual(['C1', 'B1', 'F1']);
    expect(fw[0].width).toBe(0.35);
    expect(fw[1].depth).toBe(0.4);

    const rb = syncConcreteToRebar(conc);
    expect(rb.map((x) => x.mark)).toEqual(['C1', 'B1', 'F1']);
    // C1 0.35m minus 2×40mm cover = 0.27m tie outer
    expect(rb[0].grossWidth).toBe(0.35);
    expect(rb[0].clearCoverMm).toBe(40);
    expect(rb[0].coreWidth).toBe(0.27);
    // B1 0.25×0.40m minus 2×40mm = 0.17×0.32m tie outer
    expect(rb[1].coreWidth).toBe(0.17);
    expect(rb[1].coreDepth).toBe(0.32);
    // F1 footing subtracts 2×75mm cover = 1.35m × 1.35m and preserves memberCount = 4 (NOT stretched into 5.4m strip)
    expect(rb[2].length).toBe(1.35);
    expect(rb[2].width).toBe(1.35);
    expect(rb[2].memberCount).toBe(4);

    // Cutting list for 4 × (1.35m × 1.35m @ 0.15m) footings -> 4 × (10 + 10) = 80 individual bars with 0 fake splices!
    const footingProj = createSamplePhResidenceProject();
    footingProj.items = [
      {
        id: 'f_test',
        createdAt: new Date().toISOString(),
        title: 'Footings F1',
        structureMark: 'F1',
        tradeId: 'rebar',
        inputs: {
          mode: 'slab_mesh',
          length: 1.35,
          width: 1.35,
          spacingX: 0.15,
          spacingY: 0.15,
          layers: 1,
          memberLength: 3.2,
          memberCount: 4,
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
          entries: [rb[2]],
        },
      },
    ];
    const footingPlan = buildProjectCuttingPlan(footingProj, priceMap);
    expect(footingPlan.byDiameter).toHaveLength(1);
    expect(footingPlan.byDiameter[0].totalCutPieces).toBe(80);
    expect(footingPlan.byDiameter[0].totalSplices).toBe(0);
  });

  it('parses custom plan stirrup shorthand and calculates arbitrary 4-zone schedules accurately', () => {
    // 4-zone beam shorthand: 1@50, 4@75, 4@100, 4@150, rest@200
    const parsed4 = parseStirrupNotation('1@50, 4@75, 4@100, 4@150, rest@200');
    expect(parsed4).not.toBeNull();
    expect(parsed4!.zones).toEqual([
      { count: 1, spacingMm: 50 },
      { count: 4, spacingMm: 75 },
      { count: 4, spacingMm: 100 },
      { count: 4, spacingMm: 150 },
    ]);
    expect(parsed4!.restSpacingMm).toBe(200);

    // Alternate dash / meter shorthand: "2-0.05, 6-0.10, rest 0.20"
    const parsedDash = parseStirrupNotation('2-0.05, 6-0.10, rest 0.20');
    expect(parsedDash).toEqual({
      zones: [
        { count: 2, spacingMm: 50 },
        { count: 6, spacingMm: 100 },
      ],
      restSpacingMm: 200,
    });

    // Exact 4-zone tie count on 5.00m beam (both ends):
    // 1 end = 50 + 300 + 400 + 600 = 1350mm (13 ties × 2 = 26)
    // middle gap = 5000 - 2700 = 2300mm @ 200mm -> ceil(11.5) = 12 spaces -> 11 interior ties
    // Total = 26 + 11 = 37 ties
    const stats4 = calcStirrupsPerMember({
      id: 'b4z',
      mark: 'B1',
      elementType: 'beam',
      mode: 'column_beam',
      length: 0,
      width: 0,
      spacingX: 0.15,
      spacingY: 0.15,
      layers: 1,
      memberLength: 5.0,
      memberCount: 1,
      mainBarCount: 6,
      coreWidth: 0.17,
      coreDepth: 0.32,
      stirrupSpacing: 0.15,
      stirrupSizeMm: 10,
      stirrupPattern: 'zoned',
      stirrupZones: parsed4!.zones,
      stirrupRestSpacingMm: parsed4!.restSpacingMm,
      stirrupBothEnds: true,
      clearSpansPerMember: 1,
      cutLength: 0,
      cutCount: 0,
      barSizeMm: 16,
    });
    expect(stats4.perSpan).toBe(37);
    expect(stats4.midTiesPerSpan).toBe(11);
  });
});
