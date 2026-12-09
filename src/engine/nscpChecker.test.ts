import { describe, expect, it } from 'vitest';
import { createSamplePhResidenceProject } from '../data/tradesMeta';
import {
  auditProjectNscp,
  checkBeamNscp,
  checkColumnNscp,
  checkFootingNscp,
  checkSlabNscp,
} from './nscpChecker';

describe('NSCP 2015 Structural Detailing Pre-Checker', () => {
  it('passes a compliant One-Way slab and fails under-reinforced / thin slabs', () => {
    const goodSlab = checkSlabNscp({
      mark: 'S1',
      lengthM: 6.0,
      widthM: 2.5,
      thicknessMm: 120,
      mainBarMm: 12,
      mainSpacingMm: 150,
      tempBarMm: 10,
      tempSpacingMm: 250,
      steelGrade: 'grade40',
    });
    expect(goodSlab.memberLabel).toBe('One-Way Slab');
    expect(goodSlab.overallStatus).toBe('pass');

    const badSlab = checkSlabNscp({
      mark: 'S2',
      lengthM: 6.0,
      widthM: 2.5,
      thicknessMm: 80, // < 100mm fail
      mainBarMm: 10,
      mainSpacingMm: 400, // > 3h and ρ < 0.0020 fail
      tempBarMm: 10,
      tempSpacingMm: 500, // > 450mm fail
      steelGrade: 'grade40',
    });
    expect(badSlab.overallStatus).toBe('fail');
    expect(badSlab.checks.filter((c) => c.status === 'fail').length).toBeGreaterThanOrEqual(3);
  });

  it('enforces Zone 4 SMF 300mm minimum column width and 1%–6% steel ratio', () => {
    const smfPass = checkColumnNscp({
      mark: 'C1',
      widthMm: 350,
      depthMm: 350,
      clearHeightM: 3.2,
      coverMm: 40,
      mainBarCount: 8,
      mainBarMm: 16,
      tieBarMm: 10,
      endTieSpacingMm: 75,
      midTieSpacingMm: 95,
      firstOffsetMm: 50,
      confinementLengthMm: 600,
      seismicCategory: 'smf',
    });
    expect(smfPass.overallStatus).toBe('pass');

    // 250x300 column with 4-16mm (ρ = 1.07% ok, but min dim 250 < 300mm SMF)
    const narrowSmf = checkColumnNscp({
      mark: 'C2',
      widthMm: 250,
      depthMm: 300,
      clearHeightM: 3.2,
      coverMm: 40,
      mainBarCount: 4,
      mainBarMm: 16,
      tieBarMm: 10,
      endTieSpacingMm: 75,
      midTieSpacingMm: 95,
      firstOffsetMm: 50,
      seismicCategory: 'smf',
    });
    expect(narrowSmf.overallStatus).toBe('fail');
    expect(narrowSmf.checks.find((c) => c.id.endsWith('_col_dim'))?.status).toBe('fail');

    // Same 250x300 column under OMF should NOT hard-fail minimum dimension (only advisory)
    const narrowOmf = checkColumnNscp({
      mark: 'C2',
      widthMm: 250,
      depthMm: 300,
      clearHeightM: 3.2,
      coverMm: 40,
      mainBarCount: 4,
      mainBarMm: 16,
      tieBarMm: 10,
      endTieSpacingMm: 150,
      midTieSpacingMm: 200,
      seismicCategory: 'omf',
    });
    expect(narrowOmf.checks.find((c) => c.id.endsWith('_col_dim'))?.status).toBe('warn');
  });

  it('checks Beam SMF width, continuous bars, tension steel ratio, and d/2 stirrups', () => {
    const goodBeam = checkBeamNscp({
      mark: 'B1',
      widthMm: 250,
      depthMm: 450,
      clearSpanM: 5.0,
      coverMm: 40,
      totalMainBars: 6,
      mainBarMm: 16,
      stirrupBarMm: 10,
      endStirrupSpacingMm: 90,
      midStirrupSpacingMm: 175,
      firstOffsetMm: 50,
      concreteMpa: 21,
      steelGrade: 'grade40',
      seismicCategory: 'smf',
    });
    expect(goodBeam.overallStatus).toBe('pass');

    const badBeam = checkBeamNscp({
      mark: 'B2',
      widthMm: 200, // < 250mm SMF fail
      depthMm: 350,
      clearSpanM: 5.0,
      coverMm: 40,
      totalMainBars: 3, // < 4 continuous bars fail
      mainBarMm: 12,
      stirrupBarMm: 10,
      endStirrupSpacingMm: 150,
      midStirrupSpacingMm: 250, // > d/2 fail
      concreteMpa: 21,
      steelGrade: 'grade40',
      seismicCategory: 'smf',
    });
    expect(badBeam.overallStatus).toBe('fail');
  });

  it('checks Footing thickness (w/ 75mm earth cover) and minimum mat steel', () => {
    const goodFtg = checkFootingNscp({
      mark: 'F1',
      lengthM: 1.6,
      widthM: 1.6,
      thicknessMm: 350,
      barMm: 16,
      spacingXMm: 150,
      spacingYMm: 150,
      steelGrade: 'grade40',
    });
    expect(goodFtg.overallStatus).toBe('pass');

    const thinFtg = checkFootingNscp({
      mark: 'F2',
      lengthM: 1.2,
      widthM: 1.2,
      thicknessMm: 200, // fails >= 250mm / 150mm above steel + 75mm cover
      barMm: 12,
      spacingXMm: 200,
      spacingYMm: 200,
      steelGrade: 'grade40',
    });
    expect(thinFtg.overallStatus).toBe('fail');
  });

  it('audits the Sample 2-Storey PH Residence project and matches Concrete + Rebar marks', () => {
    const house = createSamplePhResidenceProject();
    const smfAudit = auditProjectNscp(house, 'smf');

    expect(smfAudit.checkedMemberCount).toBeGreaterThanOrEqual(8);
    expect(smfAudit.counts.total).toBeGreaterThan(20);
    // Should pair C1, B1, F1, S1, and CHB walls into member groups
    const marks = smfAudit.groups.map((g) => g.mark);
    expect(marks).toContain('C1');
    expect(marks).toContain('B1');
    expect(marks).toContain('S1');
    expect(marks).toContain('F1');

    // Switching from Zone 4 SMF to OMF should reduce strict SMF failures
    const omfAudit = auditProjectNscp(house, 'omf');
    expect(omfAudit.counts.fail).toBeLessThanOrEqual(smfAudit.counts.fail);
  });
});
