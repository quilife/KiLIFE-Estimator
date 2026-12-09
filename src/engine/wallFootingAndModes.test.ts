import { describe, expect, it } from 'vitest';
import { DEFAULT_PH_PRICE_BOOK } from '../data/phPriceBook';
import { createBlankProject } from '../data/tradesMeta';
import type {
  ConcreteInputs,
  PaintingInputs,
  PriceItem,
  RebarEntry,
  RebarInputs,
} from '../types/estimator';
import {
  calcConcrete,
  calcFormworks,
  calcPainting,
  calcRebar,
  getRebarEntries,
  type CalcContext,
} from './csaCalculators';
import { buildProjectCuttingPlan } from './cuttingList';
import { syncConcreteToFormworks, syncConcreteToRebar } from './memberSync';
import { auditProjectNscp, checkWallFootingNscp } from './nscpChecker';
import {
  calcWallFootingRebarDetailing,
  checkRebarEntryNscpCompliance,
  resolveRebarModeForElement,
} from './rebarDetailing';

const priceMap: Record<string, PriceItem> = Object.fromEntries(
  DEFAULT_PH_PRICE_BOOK.map((p) => [p.id, p])
);
const ncrCtx: CalcContext = {
  priceMap,
  laborRegionMultiplier: 1.0,
  steelGrade: 'grade40',
};

describe('Rebar element-to-mode integrity & Continuous Wall Footing support', () => {
  it('locks each Rebar element type to its structurally valid mode and sanitizes mismatched entries', () => {
    expect(resolveRebarModeForElement('column')).toBe('column_beam');
    expect(resolveRebarModeForElement('beam')).toBe('column_beam');
    expect(resolveRebarModeForElement('footing')).toBe('slab_mesh');
    expect(resolveRebarModeForElement('wall_footing')).toBe('wall_footing');
    expect(resolveRebarModeForElement('slab')).toBe('slab_mesh');
    expect(resolveRebarModeForElement('wall')).toBe('slab_mesh');
    expect(resolveRebarModeForElement('direct')).toBe('direct_bar');

    // Simulate a corrupted legacy entry where Isolated Footing F1 was mistakenly set to column_beam
    const badFooting: RebarEntry = {
      id: 'bad_f1',
      mark: 'F1',
      elementType: 'footing',
      mode: 'column_beam',
      length: 1.4,
      width: 1.4,
      spacingX: 0.15,
      spacingY: 0.15,
      layers: 1,
      memberLength: 3.2,
      memberCount: 4,
      mainBarCount: 6,
      coreWidth: 0.22,
      coreDepth: 0.22,
      stirrupSpacing: 0.15,
      stirrupSizeMm: 10,
      cutLength: 6,
      cutCount: 10,
      barSizeMm: 16,
    };

    const rebarInputs: RebarInputs = {
      mode: 'column_beam',
      length: 1.4,
      width: 1.4,
      spacingX: 0.15,
      spacingY: 0.15,
      layers: 1,
      memberLength: 3.2,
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
      entries: [badFooting],
    };

    const normalized = getRebarEntries(rebarInputs);
    expect(normalized[0].mode).toBe('slab_mesh');

    // Must not generate 10mm stirrups/ties for an isolated pad footing
    const res = calcRebar(rebarInputs, ncrCtx);
    expect(res.materials.some((m) => m.priceId === 'rebar_10mm_kg')).toBe(false);
    expect(res.materials.some((m) => m.priceId === 'rebar_16mm_kg')).toBe(true);
    expect(checkRebarEntryNscpCompliance(badFooting)).toEqual([]);

    // Cutting list must emit footing mesh cuts, never Beam Closed Stirrups
    const proj = createBlankProject('Test Mismatch');
    proj.items.push({
      id: 'rb_item',
      createdAt: new Date().toISOString(),
      title: 'Footing F1 Rebar',
      tradeId: 'rebar',
      inputs: rebarInputs,
    });
    const plan = buildProjectCuttingPlan(proj, priceMap);
    const allBbs = plan.byDiameter.flatMap((d) => d.bbsRows);
    expect(allBbs.some((r) => /stirrup|tie/i.test(r.elementLabel))).toBe(false);
    expect(allBbs.some((r) => /footing/i.test(r.elementLabel))).toBe(true);
  });

  it('calculates Continuous Wall Footing (WF1) across Concrete, Formworks, Rebar, Sync, and Cutting List', () => {
    const concInputs: ConcreteInputs = {
      shape: 'slab',
      length: 20,
      width: 0.45,
      thickness: 0.2,
      diameter: 0,
      directVolume: 0,
      count: 1,
      mixClass: 'A',
      useReadyMix: false,
      wastePct: 0,
      entries: [
        {
          id: 'c_wf1',
          mark: 'WF1',
          elementType: 'wall_footing',
          length: 20,
          width: 0.45,
          thickness: 0.2,
          diameter: 0,
          directVolume: 0,
          count: 1,
        },
      ],
    };

    // Concrete: 20 * 0.45 * 0.20 = 1.80 m³
    const concRes = calcConcrete(concInputs, ncrCtx);
    expect(concRes.primaryQty).toBeCloseTo(1.8, 2);
    expect(concRes.markBreakdown[0].elementLabel).toBe('Wall Footing (Continuous)');

    // Sync to Formworks: 2 continuous sides = 2 * 20 * 0.20 = 8.00 m²
    const syncedFw = syncConcreteToFormworks(concInputs);
    expect(syncedFw).toHaveLength(1);
    expect(syncedFw[0].elementType).toBe('wall_footing');
    const fwRes = calcFormworks(
      {
        elementType: 'column',
        width: 0.45,
        depth: 0.2,
        lengthOrHeight: 20,
        directArea: 0,
        count: 1,
        plywoodType: 'phenolic_12',
        reuses: 3,
        wastePct: 0,
        entries: syncedFw,
      },
      ncrCtx
    );
    expect(fwRes.primaryQty).toBeCloseTo(8.0, 2);
    expect(fwRes.markBreakdown[0].elementLabel).toBe('Wall Footing (2 Sides)');

    // Sync to Rebar: 3-Ø12mm continuous along 20m + Ø10mm @ 200mm O.C. across 0.45m (cut = 0.30m)
    const syncedRb = syncConcreteToRebar(concInputs);
    expect(syncedRb).toHaveLength(1);
    expect(syncedRb[0].elementType).toBe('wall_footing');
    expect(syncedRb[0].mode).toBe('wall_footing');

    const wfDet = calcWallFootingRebarDetailing(syncedRb[0]);
    expect(wfDet.longBarsPerLayer).toBe(3);
    expect(wfDet.longBarSizeMm).toBe(12);
    expect(wfDet.transBarSizeMm).toBe(10);
    expect(wfDet.transverseCutLengthM).toBeCloseTo(0.3, 3); // 0.45m - 2*75mm
    expect(wfDet.transverseCountPerLayer).toBe(101); // floor(20 / 0.20) + 1
    expect(wfDet.byBarSizeMetersRaw[12]).toBeCloseTo(60, 2);
    expect(wfDet.byBarSizeMetersRaw[10]).toBeCloseTo(30.3, 2);

    const rbInputs: RebarInputs = {
      mode: 'wall_footing',
      length: 20,
      width: 0.45,
      spacingX: 0.2,
      spacingY: 0.2,
      layers: 1,
      memberLength: 20,
      memberCount: 1,
      mainBarCount: 3,
      coreWidth: 0.2,
      coreDepth: 0.2,
      stirrupSpacing: 0.15,
      stirrupSizeMm: 10,
      cutLength: 6,
      cutCount: 10,
      barSizeMm: 12,
      commercialLength: 6,
      spliceWastePct: 10,
      tieWireFactor: 0.015,
      entries: syncedRb,
    };
    const rbRes = calcRebar(rbInputs, ncrCtx);
    expect(rbRes.materials.some((m) => m.priceId === 'rebar_12mm_kg')).toBe(true);
    expect(rbRes.materials.some((m) => m.priceId === 'rebar_10mm_kg')).toBe(true);

    // Cutting list + NSCP project audit pairing Concrete WF1 & Rebar WF1
    const proj = createBlankProject('Wall Footing Check');
    proj.items.push(
      {
        id: 'i_conc',
        createdAt: new Date().toISOString(),
        title: 'Wall Footing Concrete',
        tradeId: 'concrete',
        inputs: concInputs,
      },
      {
        id: 'i_rb',
        createdAt: new Date().toISOString(),
        title: 'Wall Footing Rebar',
        tradeId: 'rebar',
        inputs: rbInputs,
      }
    );
    const cutPlan = buildProjectCuttingPlan(proj, priceMap);
    const bbs12 = cutPlan.byDiameter.find((d) => d.barSizeMm === 12);
    const bbs10 = cutPlan.byDiameter.find((d) => d.barSizeMm === 10);
    expect(bbs12?.totalSplices).toBeGreaterThan(0); // 20m continuous run requires lap splices
    expect(bbs10?.bbsRows[0].cutLengthM).toBeCloseTo(0.3, 3);
    expect(bbs10?.bbsRows[0].qty).toBe(101);

    const audit = auditProjectNscp(proj, 'smf');
    const wfGroup = audit.groups.find((g) => g.mark === 'WF1');
    expect(wfGroup).toBeDefined();
    expect(wfGroup?.memberLabel).toBe('Continuous Wall Footing');
  });

  it('checks Continuous Wall Footing NSCP rules (pass, non-bearing 200mm review, and fail)', () => {
    const structuralPass = checkWallFootingNscp({
      mark: 'WF1',
      continuousLengthM: 20,
      widthMm: 450,
      thicknessMm: 250,
      coverMm: 75,
      longBarCount: 3,
      longBarMm: 12,
      transBarMm: 10,
      transSpacingMm: 150,
      layers: 1,
      steelGrade: 'grade40',
    });
    expect(structuralPass.overallStatus).toBe('pass');

    const chb200Review = checkWallFootingNscp({
      mark: 'WF2',
      continuousLengthM: 20,
      widthMm: 450,
      thicknessMm: 200,
      coverMm: 75,
      longBarCount: 3,
      longBarMm: 12,
      transBarMm: 10,
      transSpacingMm: 175,
      layers: 1,
      steelGrade: 'grade40',
    });
    expect(chb200Review.overallStatus).toBe('warn');

    const badWf = checkWallFootingNscp({
      mark: 'WF3',
      continuousLengthM: 15,
      widthMm: 220, // < 300mm fail
      thicknessMm: 120, // < 150mm fail
      coverMm: 75,
      longBarCount: 1, // < 2 fail
      longBarMm: 10,
      transBarMm: 10,
      transSpacingMm: 500, // > 450mm fail
      layers: 1,
      steelGrade: 'grade40',
    });
    expect(badWf.overallStatus).toBe('fail');
    expect(badWf.checks.filter((c) => c.status === 'fail').length).toBeGreaterThanOrEqual(4);
  });

  it('ignores Concrete Skimcoat when Painting system is Wood & Steel Enamel', () => {
    const basePaint: PaintingInputs = {
      inputMode: 'direct_area',
      length: 0,
      height: 0,
      count: 1,
      openingsArea: 0,
      directArea: 50,
      system: 'wood_steel_enamel',
      includeSkimcoat: true,
      primerCoats: 1,
      topcoatCoats: 2,
      wastePct: 5,
    };
    const enamelRes = calcPainting(basePaint, ncrCtx);
    expect(enamelRes.materials.some((m) => m.priceId === 'skimcoat_20kg')).toBe(false);
    expect(enamelRes.labor.some((l) => l.priceId === 'labor_skimcoat_sqm')).toBe(false);

    const latexRes = calcPainting({ ...basePaint, system: 'interior_latex' }, ncrCtx);
    expect(latexRes.materials.some((m) => m.priceId === 'skimcoat_20kg')).toBe(true);
    expect(latexRes.labor.some((l) => l.priceId === 'labor_skimcoat_sqm')).toBe(true);
  });
});
