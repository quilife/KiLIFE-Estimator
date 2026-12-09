import { describe, expect, it } from 'vitest';
import {
  annotationExportFontMultiplier,
  annotationFontPx,
  annotationLineWidthMult,
  buildBoqItemFromPlanLabel,
  computeLinearLabelAnchor,
  computePolygonLabelAnchor,
  computeSegmentMeasurements,
  computeShapeLeaderStart,
  createEmptyPlanTakeoffState,
  evaluatePlanLabel,
  formatPlanMeasurementLabel,
  formatScaleRatio,
  listSyncableBoqMarks,
  measureAreaSqm,
  measureLengthM,
  parsePageRangeSpec,
  resolvePlanAnnotations,
  resolvePlanSheets,
  resolveSheetDisplayPosition,
  snapOrthoPoint,
  syncPlanCountToBoqItems,
} from './planGeometry';
import { calculateTrade } from './csaCalculators';
import { createPriceMap, DEFAULT_PH_PRICE_BOOK } from '../data/phPriceBook';
import { createSamplePhResidenceProject } from '../data/tradesMeta';
import { buildCalcContext } from './projectSummary';
import type { PlanTakeoffLabel, PlanTakeoffState } from '../types/estimator';

describe('Plan Takeoff Geometry, Validation & BOQ Sync', () => {
  const baseState = (): PlanTakeoffState => ({
    ...createEmptyPlanTakeoffState(),
    documents: [{ id: 'p1', name: 'GF-Plan.pdf', kind: 'pdf', pages: 2 }],
    // 10 mm per pt -> 100 pts = 1000 mm = 1.0 m
    scales: { 'p1:1': 10 },
    scaleBasis: { 'p1:1': 'written' },
  });

  it('computes length, area, standard scale ratio, and ortho snapping accurately', () => {
    const sc: [number, number] = [10, 10];
    // 4m x 3m rectangle in 10 mm/pt space = 400 x 300 pts
    const rect: [number, number][] = [
      [0, 0],
      [400, 0],
      [400, 300],
      [0, 300],
    ];
    expect(measureAreaSqm(rect, sc)).toBeCloseTo(12.0, 5);
    expect(measureLengthM(rect, sc, true)).toBeCloseTo(14.0, 5);
    expect(measureLengthM([[0, 0], [300, 400]], sc, false)).toBeCloseTo(5.0, 5);

    // 1:100 PDF scale -> 25.4 / 72 * 100 = 35.2777... mm/pt
    const sc100 = (25.4 / 72) * 100;
    expect(formatScaleRatio([sc100, sc100])).toBe('1:100');

    // Ortho snapping locks to dominant axis
    expect(snapOrthoPoint([180, 115], [100, 100], true)).toEqual([180, 100]);
    expect(snapOrthoPoint([112, 220], [100, 100], true)).toEqual([100, 220]);
  });

  it('subtracts valid interior cut-outs and rejects self-intersecting or outside cut-outs', () => {
    const state = baseState();
    const label: PlanTakeoffLabel = {
      id: 'lab1',
      name: 'Living Room Tiles',
      mark: 'T1',
      floor: 'Ground Floor',
      color: '#0071E3',
      workKey: 'tiling_60',
      linked: true,
      manualQty: 0,
      shapes: [
        // 5m x 4m = 20 m²
        {
          id: 's1',
          planId: 'p1',
          page: 1,
          pts: [
            [0, 0],
            [500, 0],
            [500, 400],
            [0, 400],
          ],
        },
        // Valid 2m x 1m cutout inside = -2 m² -> net 18 m²
        {
          id: 's2',
          planId: 'p1',
          page: 1,
          neg: true,
          pts: [
            [100, 100],
            [300, 100],
            [300, 200],
            [100, 200],
          ],
        },
        // Invalid cutout outside outer area (ignored with issue)
        {
          id: 's3',
          planId: 'p1',
          page: 1,
          neg: true,
          pts: [
            [600, 600],
            [700, 600],
            [700, 700],
            [600, 700],
          ],
        },
        // Invalid self-intersecting bowtie polygon (ignored with issue)
        {
          id: 's4',
          planId: 'p1',
          page: 1,
          pts: [
            [0, 0],
            [100, 100],
            [100, 0],
            [0, 100],
          ],
        },
      ],
    };

    const ev = evaluatePlanLabel(label, state);
    expect(ev.areaSqm).toBeCloseTo(18.0, 5);
    expect(ev.estimateQty).toBeCloseTo(18.0, 5);
    expect(ev.shapes[0].issue).toBe('');
    expect(ev.shapes[1].issue).toBe('');
    expect(ev.shapes[2].issue).toMatch(/inside one measured area/i);
    expect(ev.shapes[3].issue).toMatch(/self-intersect/i);
  });

  it('converts traced CHB wall length × height directly into a valid Masonry BOQ takeoff', () => {
    const state = baseState();
    const label: PlanTakeoffLabel = {
      id: 'lab2',
      name: 'Exterior CHB Wall',
      mark: 'W1',
      floor: 'Ground Floor',
      color: '#D95D08',
      workKey: 'chb_150',
      heightMm: 3000,
      plasterSides: 2,
      linked: true,
      manualQty: 0,
      shapes: [
        // 10m linear wall run
        { id: 'w1', planId: 'p1', page: 1, pts: [[0, 0], [1000, 0]] },
      ],
    };

    const ev = evaluatePlanLabel(label, state);
    expect(ev.lengthM).toBeCloseTo(10.0, 5);
    expect(ev.estimateQty).toBeCloseTo(30.0, 5);
    expect(ev.estimateUnit).toBe('m²');

    const boqPayload = buildBoqItemFromPlanLabel(ev);
    expect(boqPayload).not.toBeNull();
    expect(boqPayload!.tradeId).toBe('masonry');

    const sample = createSamplePhResidenceProject();
    const ctx = buildCalcContext(sample, createPriceMap(DEFAULT_PH_PRICE_BOOK));
    const takeoff = calculateTrade(boqPayload!.tradeId, boqPayload!.inputs, ctx);
    expect(takeoff.primaryQty).toBeCloseTo(30.0, 2);
    expect(takeoff.directCost).toBeGreaterThan(0);
  });

  it('syncs count pins across all matching BOQ structure marks (Concrete, Rebar, Formworks)', () => {
    const sample = createSamplePhResidenceProject();
    const { items: synced, updatedEntries } = syncPlanCountToBoqItems(sample.items, 'C1', 14);
    expect(updatedEntries).toBeGreaterThanOrEqual(2);

    // Verify Concrete C1 count became 14
    const concItem = synced.find((i) => i.tradeId === 'concrete' && i.structureMark?.includes('C1'));
    expect(concItem).toBeDefined();
    const c1Entry = (concItem!.inputs as { entries?: { mark: string; count: number }[] }).entries?.find(
      (e) => e.mark === 'C1'
    );
    expect(c1Entry?.count).toBe(14);

    // Also updates Rebar slab_mesh (e.g. S1 slab/footing) memberCount cleanly
    const { items: slabSynced, updatedEntries: slabUpdated } = syncPlanCountToBoqItems(
      sample.items,
      'S1',
      3
    );
    expect(slabUpdated).toBeGreaterThanOrEqual(2);
    const slabRebar = slabSynced.find((i) => i.tradeId === 'rebar' && i.structureMark === 'S1');
    const s1Entry = (slabRebar!.inputs as { entries?: { mark: string; memberCount: number }[] }).entries?.[0];
    expect(s1Entry?.memberCount).toBe(3);

    // Non-countable roofing marks (R1, R2) are excluded from syncable marks and return 0 updates
    const syncable = listSyncableBoqMarks(sample);
    expect(syncable.some((m) => m.mark === 'R1')).toBe(false);
    const roofSync = syncPlanCountToBoqItems(sample.items, 'R1', 5);
    expect(roofSync.updatedEntries).toBe(0);
  });

  it('parses PlanSwift-style page ranges and synthesizes/curates plan sheets', () => {
    expect(parsePageRangeSpec('1-3, 5, 10-8, 99', 12)).toEqual([1, 2, 3, 5, 8, 9, 10]);

    // Legacy state without explicit sheets auto-synthesizes every page
    const legacy: PlanTakeoffState = {
      documents: [{ id: 'p1', name: 'Plans.pdf', kind: 'pdf', pages: 3 }],
      scales: {},
      scaleBasis: {},
      labels: [],
      dims: [],
    };
    const synth = resolvePlanSheets(legacy);
    expect(synth).toHaveLength(3);
    expect(synth[1].name).toBe('Plans - p.2');

    // Curated sheets preserve only user-selected pages
    const curated: PlanTakeoffState = {
      ...legacy,
      sheets: [
        { id: 's1', planId: 'p1', page: 1, name: 'S-1 Foundation Plan', folder: 'Structural' },
        { id: 's2', planId: 'p1', page: 4, name: 'A-1 Floor Plan', folder: 'Architectural' },
      ],
    };
    const curatedSheets = resolvePlanSheets(curated);
    expect(curatedSheets).toHaveLength(2);
    expect(curatedSheets[0].name).toBe('S-1 Foundation Plan');

    // Canonical display position matches viewer stepper ("2/2") instead of raw PDF page ("4")
    const pos2 = resolveSheetDisplayPosition(curatedSheets, 'p1', 4, 's2');
    expect(pos2.position).toBe(2);
    expect(pos2.total).toBe(2);
    expect(pos2.shortLabel).toBe('2/2');
    expect(pos2.pageLabel).toBe('Page 2/2');

    // Single curated sheet displays clean "Page 1"
    const posSingle = resolveSheetDisplayPosition([curatedSheets[1]], 'p1', 4, 's2');
    expect(posSingle.shortLabel).toBe('1');
    expect(posSingle.pageLabel).toBe('Page 1');
  });

  it('anchors L-shaped linear labels on the traced line, snaps leaders to edges, and keeps concave area labels inside', () => {
    // L-shaped polyline: 400pt vertical leg along x=0, then 200pt horizontal leg along y=0
    const lLine: [number, number][] = [
      [0, 400],
      [0, 0],
      [200, 0],
    ];

    // Default longest_segment puts anchor right at midpoint of vertical leg (0, 200) — ON the line
    const longest = computeLinearLabelAnchor(lLine, 'longest_segment');
    expect(longest.segmentIndex).toBe(0);
    expect(longest.anchor[0]).toBeCloseTo(0, 5);
    expect(longest.anchor[1]).toBeCloseTo(200, 5);

    // Path midpoint (total 600pt -> 300pt along leg 0) lands at (0, 100) — ON the line
    const pathMid = computeLinearLabelAnchor(lLine, 'path_midpoint');
    expect(pathMid.anchor[0]).toBeCloseTo(0, 5);
    expect(pathMid.anchor[1]).toBeCloseTo(100, 5);

    // Dragged label out in empty room space (120, 180) snaps leader directly to vertical line (0, 180)
    const linearLeader = computeShapeLeaderStart(lLine, 'linear', [120, 180]);
    expect(linearLeader).not.toBeNull();
    expect(linearLeader![0]).toBeCloseTo(0, 5);
    expect(linearLeader![1]).toBeCloseTo(180, 5);

    // Concave L-shaped polygon whose average/centroid lies in the empty top-right notch
    const lRoom: [number, number][] = [
      [0, 0],
      [100, 0],
      [100, 300],
      [400, 300],
      [400, 400],
      [0, 400],
    ];
    const areaAnchor = computePolygonLabelAnchor(lRoom);
    // Must lie strictly inside the L-shaped room (either left leg x in (0,100) or bottom leg y in (300,400))
    const inLeftLeg = areaAnchor[0] > 0 && areaAnchor[0] < 100 && areaAnchor[1] > 0 && areaAnchor[1] < 400;
    const inBottomLeg = areaAnchor[0] > 0 && areaAnchor[0] < 400 && areaAnchor[1] > 300 && areaAnchor[1] < 400;
    expect(inLeftLeg || inBottomLeg).toBe(true);

    // Dragging area label inside the room returns null leader (clean), outside snaps to nearest boundary
    expect(computeShapeLeaderStart(lRoom, 'area', [50, 150])).toBeNull();
    const outLeader = computeShapeLeaderStart(lRoom, 'area', [250, 150]);
    expect(outLeader).not.toBeNull();
    expect(outLeader![0] === 100 || outLeader![1] === 300).toBe(true);

    // Segment measurements & formatted labels with mark prefix + decimal precision
    const segs = computeSegmentMeasurements(lLine, [10, 10], false);
    expect(segs).toHaveLength(2);
    expect(segs[0].lengthM).toBeCloseTo(4.0, 5);
    expect(segs[1].lengthM).toBeCloseTo(2.0, 5);

    const ann = resolvePlanAnnotations({
      showLabelName: true,
      decimals: 3,
      fontSize: 'xs',
      labelStyle: 'pill',
      lineWidth: 'thin',
      includeReferenceDims: false,
      includeLegendOnExport: false,
    });
    expect(ann.fontSize).toBe('xs');
    expect(ann.labelStyle).toBe('pill');
    expect(ann.lineWidth).toBe('thin');
    expect(ann.includeReferenceDims).toBe(false);
    expect(ann.includeLegendOnExport).toBe(false);
    expect(annotationFontPx('xs')).toBeLessThan(annotationFontPx('md'));
    expect(annotationExportFontMultiplier('xs')).toBeLessThan(annotationExportFontMultiplier('md'));
    expect(annotationLineWidthMult('thin')).toBeLessThan(annotationLineWidthMult('bold'));
    expect(
      formatPlanMeasurementLabel({
        value: 5.742,
        unit: 'm',
        labelMark: 'WF-2',
        labelName: 'Wall Footing 2',
        annotations: ann,
      })
    ).toBe('WF-2 · 5.742 m');
  });
});
