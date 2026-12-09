import { makeEntryId } from '../data/tradesMeta';
import type {
  ConcreteEntry,
  ConcreteInputs,
  FormworksEntry,
  RebarEntry,
} from '../types/estimator';
import { getConcreteEntries } from './csaCalculators';
import { classifySlabBehavior } from './rebarDetailing';

function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Converts a Concrete Structural Schedule (C1, C2, B1, B2, F1, S1, RW1)
 * directly into matching Formworks contact-area entries.
 */
export function syncConcreteToFormworks(concreteInputs: ConcreteInputs): FormworksEntry[] {
  const entries = getConcreteEntries(concreteInputs);
  const out: FormworksEntry[] = [];

  for (const c of entries) {
    if (c.elementType === 'column') {
      out.push({
        id: makeEntryId('fw'),
        mark: c.mark,
        elementType: 'column',
        width: c.width,
        depth: c.thickness,
        lengthOrHeight: c.length,
        directArea: 0,
        count: c.count,
      });
    } else if (c.elementType === 'beam') {
      out.push({
        id: makeEntryId('fw'),
        mark: c.mark,
        elementType: 'beam',
        width: c.width,
        depth: c.thickness,
        lengthOrHeight: c.length,
        directArea: 0,
        count: c.count,
      });
    } else if (c.elementType === 'slab') {
      out.push({
        id: makeEntryId('fw'),
        mark: c.mark,
        elementType: 'slab_soffit',
        width: c.width,
        depth: 0,
        lengthOrHeight: c.length,
        directArea: 0,
        count: c.count,
      });
    } else if (c.elementType === 'footing') {
      out.push({
        id: makeEntryId('fw'),
        mark: c.mark,
        elementType: 'footing',
        width: c.width,
        depth: c.thickness,
        lengthOrHeight: c.length,
        directArea: 0,
        count: c.count,
      });
    } else if (c.elementType === 'wall_footing') {
      out.push({
        id: makeEntryId('fw'),
        mark: c.mark,
        elementType: 'wall_footing',
        width: c.width,
        depth: c.thickness,
        lengthOrHeight: c.length,
        directArea: 0,
        count: c.count,
      });
    } else if (c.elementType === 'wall') {
      out.push({
        id: makeEntryId('fw'),
        mark: c.mark,
        elementType: 'wall_2side',
        width: c.width,
        depth: c.thickness, // wall height
        lengthOrHeight: c.length,
        directArea: 0,
        count: c.count,
      });
    } else if (c.elementType === 'circular_column') {
      out.push({
        id: makeEntryId('fw'),
        mark: c.mark,
        elementType: 'direct_area',
        width: 0,
        depth: 0,
        lengthOrHeight: 0,
        directArea: r3(Math.PI * c.diameter * c.length),
        count: c.count,
      });
    }
  }

  return out;
}

/**
 * Converts a Concrete Structural Schedule (C1, C2, B1, B2, F1, S1, RW1)
 * directly into matching Rebar entries with automatic NSCP Table 420.6.1.3.1 concrete cover
 * (40mm beams/columns, 75mm footings cast against earth, 20mm slabs/walls).
 */
export function syncConcreteToRebar(concreteInputs: ConcreteInputs): RebarEntry[] {
  const entries = getConcreteEntries(concreteInputs);
  const out: RebarEntry[] = [];

  for (const c of entries) {
    if (c.elementType === 'column' || c.elementType === 'circular_column') {
      const gW = c.elementType === 'circular_column' ? c.diameter : c.width;
      const gD = c.elementType === 'circular_column' ? c.diameter : c.thickness;
      const coverMm = 40;
      const coreW = Math.max(0.08, r3(gW - (2 * coverMm) / 1000));
      const coreD = Math.max(0.08, r3(gD - (2 * coverMm) / 1000));
      const estSpans = c.length > 4.5 ? Math.max(2, Math.round(c.length / 3.2)) : 1;

      out.push({
        id: makeEntryId('rb'),
        mark: c.mark,
        elementType: 'column',
        mode: 'column_beam',
        length: 0,
        width: 0,
        spacingX: 0.15,
        spacingY: 0.15,
        layers: 1,
        memberLength: c.length,
        memberCount: c.count,
        mainBarCount: gW >= 0.35 || gD >= 0.35 ? 6 : 4,
        grossWidth: gW,
        grossDepth: gD,
        clearCoverMm: coverMm,
        coreWidth: coreW,
        coreDepth: coreD,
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
        clearSpansPerMember: estSpans,
        cutLength: 6,
        cutCount: 10,
        barSizeMm: 16,
      });
    } else if (c.elementType === 'beam') {
      const gW = c.width;
      const gD = c.thickness;
      const coverMm = 40;
      const coreW = Math.max(0.08, r3(gW - (2 * coverMm) / 1000));
      const coreD = Math.max(0.08, r3(gD - (2 * coverMm) / 1000));
      const estSpans = c.length > 7 ? Math.max(2, Math.round(c.length / 5)) : 1;

      out.push({
        id: makeEntryId('rb'),
        mark: c.mark,
        elementType: 'beam',
        mode: 'column_beam',
        length: 0,
        width: 0,
        spacingX: 0.15,
        spacingY: 0.15,
        layers: 1,
        memberLength: c.length,
        memberCount: c.count,
        mainBarCount: gD >= 0.4 ? 6 : 4,
        grossWidth: gW,
        grossDepth: gD,
        clearCoverMm: coverMm,
        coreWidth: coreW,
        coreDepth: coreD,
        stirrupSpacing: 0.15,
        stirrupSizeMm: 10,
        stirrupPattern: 'zoned',
        stirrupFirstOffsetMm: 50,
        stirrupZone1Count: 4,
        stirrupZone1SpacingMm: 100,
        stirrupZone2Count: 4,
        stirrupZone2SpacingMm: 150,
        stirrupRestSpacingMm: 200,
        stirrupBothEnds: true,
        clearSpansPerMember: estSpans,
        cutLength: 6,
        cutCount: 10,
        barSizeMm: gD >= 0.4 ? 16 : 12,
      });
    } else if (c.elementType === 'footing') {
      // Subtract NSCP Table 420.6.1.3.1 75mm cover on each side of footing
      const barL = Math.max(0.3, r3(c.length - 0.15));
      const barW = Math.max(0.3, r3(c.width - 0.15));
      out.push({
        id: makeEntryId('rb'),
        mark: c.mark,
        elementType: 'footing',
        mode: 'slab_mesh',
        length: barL,
        width: barW,
        spacingX: 0.15,
        spacingY: 0.15,
        layers: 1,
        clearCoverMm: 75,
        memberLength: 3.2,
        memberCount: Math.max(1, Math.round(c.count || 1)),
        mainBarCount: 4,
        coreWidth: 0.2,
        coreDepth: 0.2,
        stirrupSpacing: 0.15,
        stirrupSizeMm: 10,
        cutLength: 6,
        cutCount: 10,
        barSizeMm: 16,
      });
    } else if (c.elementType === 'wall_footing') {
      // Continuous strip footing: longitudinal bars along L + transverse bars across W (75mm earth cover each side)
      out.push({
        id: makeEntryId('rb'),
        mark: c.mark,
        elementType: 'wall_footing',
        mode: 'wall_footing',
        length: c.length,
        width: c.width,
        spacingX: 0.2,
        spacingY: 0.2,
        layers: c.thickness >= 0.3 ? 2 : 1,
        clearCoverMm: 75,
        memberLength: 3.2,
        memberCount: Math.max(1, Math.round(c.count || 1)),
        mainBarCount: c.width >= 0.55 ? 4 : 3,
        secondaryBarSizeMm: 10,
        coreWidth: 0.2,
        coreDepth: 0.2,
        stirrupSpacing: 0.15,
        stirrupSizeMm: 10,
        cutLength: 6,
        cutCount: 10,
        barSizeMm: 12,
      });
    } else if (c.elementType === 'slab' || c.elementType === 'wall') {
      const isWall = c.elementType === 'wall';
      const slabCls = !isWall ? classifySlabBehavior(c.length, c.width) : null;
      const isOneWaySlab = slabCls?.behavior === 'one_way';
      const shortIsW = slabCls?.shortAxis === 'width';
      out.push({
        id: makeEntryId('rb'),
        mark: c.mark,
        elementType: isWall ? 'wall' : 'slab',
        mode: 'slab_mesh',
        length: c.length,
        width: isWall ? c.thickness : c.width,
        spacingX: isOneWaySlab ? (shortIsW ? 0.15 : 0.25) : 0.15,
        spacingY: isOneWaySlab ? (shortIsW ? 0.25 : 0.15) : 0.15,
        layers: c.thickness >= 0.12 || isWall ? 2 : 1,
        slabTypeMode: isWall ? undefined : 'auto',
        slabDetailing: !isWall && c.thickness >= 0.12 ? 'cut_top_bars' : 'full_mat',
        secondaryBarSizeMm: isOneWaySlab ? 10 : undefined,
        topBarCutoffRatio: 0.25,
        memberLength: 3.2,
        memberCount: Math.max(1, Math.round(c.count || 1)),
        mainBarCount: 4,
        coreWidth: 0.2,
        coreDepth: 0.2,
        stirrupSpacing: 0.15,
        stirrupSizeMm: 10,
        cutLength: 6,
        cutCount: 10,
        barSizeMm: 12,
      });
    }
  }

  return out;
}

export function getConcreteSummaryMarks(entries: ConcreteEntry[]): string {
  const names = entries.map((e) => e.mark).filter(Boolean);
  if (names.length <= 5) return names.join(', ');
  return `${names.slice(0, 4).join(', ')} +${names.length - 4}`;
}
