import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OSNAP_SETTINGS,
  intersectSegments,
  perpendicularFootOnSegment,
  PlanSnapIndex,
  type SnapSegment,
} from './planSnap';

describe('AutoCAD-style OSNAP engine (PlanSnapIndex)', () => {
  const crossSegs: SnapSegment[] = [
    { a: [0, 100], b: [200, 100], source: 'pdf' }, // horizontal wall/gridline
    { a: [100, 0], b: [100, 200], source: 'pdf' }, // vertical wall/gridline crossing at (100, 100)
    { a: [300, 50], b: [500, 50], source: 'shape' }, // traced beam midpoint at (400, 50)
  ];

  it('computes exact line-line intersections and perpendicular feet', () => {
    expect(intersectSegments([0, 100], [200, 100], [100, 0], [100, 200])).toEqual([100, 100]);
    expect(intersectSegments([0, 0], [10, 0], [0, 5], [10, 5])).toBeNull();

    const foot = perpendicularFootOnSegment([350, 140], [300, 50], [500, 50]);
    expect(foot).toEqual([350, 50]);
    expect(perpendicularFootOnSegment([600, 140], [300, 50], [500, 50])).toBeNull();
  });

  it('snaps to Endpoint (END), Intersection (INT), Midpoint (MID), and Perpendicular (PER)', () => {
    const index = new PlanSnapIndex(crossSegs);

    // Near endpoint (0, 100)
    const endHit = index.query([5, 104], 1, DEFAULT_OSNAP_SETTINGS);
    expect(endHit?.kind).toBe('endpoint');
    expect(endHit?.code).toBe('END');
    expect(endHit?.point).toEqual([0, 100]);

    // Near intersection (100, 100) — note (100,100) is also midpoint, INT has higher priority than MID!
    const intHit = index.query([104, 97], 1, DEFAULT_OSNAP_SETTINGS);
    expect(intHit?.kind).toBe('intersection');
    expect(intHit?.code).toBe('INT');
    expect(intHit?.point).toEqual([100, 100]);

    // Near midpoint (400, 50) on segment (300,50)-(500,50)
    const midHit = index.query([403, 53], 1, DEFAULT_OSNAP_SETTINGS);
    expect(midHit?.kind).toBe('midpoint');
    expect(midHit?.code).toBe('MID');
    expect(midHit?.point).toEqual([400, 50]);

    // Perpendicular snap from anchor (350, 140) onto horizontal segment (300,50)-(500,50)
    const perHit = index.query([352, 54], 1, DEFAULT_OSNAP_SETTINGS, [350, 140]);
    expect(perHit?.kind).toBe('perpendicular');
    expect(perHit?.code).toBe('PER');
    expect(perHit?.point).toEqual([350, 50]);
  });

  it('honors snap ON/OFF toggle, individual OSNAP filters, and zoom-scaled aperture', () => {
    const index = new PlanSnapIndex(crossSegs);

    // Disabled returns null
    expect(
      index.query([1, 100], 1, { ...DEFAULT_OSNAP_SETTINGS, enabled: false })
    ).toBeNull();

    // Turning off intersection falls through to midpoint at (100, 100)
    const fallbackMid = index.query([102, 101], 1, {
      ...DEFAULT_OSNAP_SETTINGS,
      intersection: false,
    });
    expect(fallbackMid?.kind).toBe('midpoint');

    // Nearest snap locks onto arbitrary edge point when enabled
    const nearHit = index.query([330, 54], 1, {
      ...DEFAULT_OSNAP_SETTINGS,
      nearest: true,
    });
    expect(nearHit?.kind).toBe('nearest');
    expect(nearHit?.point).toEqual([330, 50]);

    // Zoom-invariant screen pixel aperture: 10 page-units away is within 13px at 1x,
    // but at 4x zoom (40 screen px away) it should NOT snap!
    expect(index.query([10, 100], 1, DEFAULT_OSNAP_SETTINGS)).not.toBeNull();
    expect(index.query([10, 100], 4, DEFAULT_OSNAP_SETTINGS)).toBeNull();
  });
});
