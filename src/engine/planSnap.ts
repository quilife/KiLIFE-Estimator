import type { PlanPoint, PlanTakeoffState } from '../types/estimator';
import { PLAN_WORKS_BY_KEY } from './planGeometry';

export type OsnapKind = 'endpoint' | 'intersection' | 'midpoint' | 'perpendicular' | 'nearest';

export interface OsnapSettings {
  enabled: boolean;
  endpoint: boolean;
  intersection: boolean;
  midpoint: boolean;
  perpendicular: boolean;
  nearest: boolean;
}

export const DEFAULT_OSNAP_SETTINGS: OsnapSettings = {
  enabled: true,
  endpoint: true,
  intersection: true,
  midpoint: true,
  perpendicular: true,
  nearest: false,
};

export interface SnapSegment {
  a: PlanPoint;
  b: PlanPoint;
  source: 'pdf' | 'shape';
  shapeId?: string;
}

export interface SnapHit {
  point: PlanPoint;
  kind: OsnapKind;
  code: 'END' | 'INT' | 'MID' | 'PER' | 'NEA';
  source: 'pdf' | 'shape';
  distPage: number;
}

const EPS = 1e-7;

/**
 * Computes exact intersection point between two finite line segments (including T-junctions).
 * Returns null if segments are parallel, collinear, or disjoint.
 */
export function intersectSegments(
  a1: PlanPoint,
  a2: PlanPoint,
  b1: PlanPoint,
  b2: PlanPoint
): PlanPoint | null {
  const rx = a2[0] - a1[0];
  const ry = a2[1] - a1[1];
  const sx = b2[0] - b1[0];
  const sy = b2[1] - b1[1];

  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-8) return null;

  const qpx = b1[0] - a1[0];
  const qpy = b1[1] - a1[1];

  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;

  if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return null;

  return [a1[0] + t * rx, a1[1] + t * ry];
}

/**
 * Projects point `p` onto finite segment `[a, b]` and returns the closest point on the segment.
 */
export function closestPointOnSegment(p: PlanPoint, a: PlanPoint, b: PlanPoint): PlanPoint {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) return a;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  return [a[0] + t * dx, a[1] + t * dy];
}

/**
 * Returns the perpendicular foot from `anchor` onto finite segment `[a, b]`
 * only when the foot lies strictly on the segment (0 <= t <= 1).
 */
export function perpendicularFootOnSegment(
  anchor: PlanPoint,
  a: PlanPoint,
  b: PlanPoint
): PlanPoint | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) return null;
  const t = ((anchor[0] - a[0]) * dx + (anchor[1] - a[1]) * dy) / lenSq;
  if (t < 0 || t > 1) return null;
  return [a[0] + t * dx, a[1] + t * dy];
}

/**
 * Collects user-drawn geometry on the current page (polygons, polylines, count pins, blue dims, and active draft vertices)
 * as SnapSegments + standalone points so users can snap onto both CAD PDF vectors and their own tracings.
 */
export function collectUserSnapGeometry(
  state: PlanTakeoffState,
  planId: string,
  page: number,
  draftPts: PlanPoint[],
  excludeShapeId?: string
): { segments: SnapSegment[]; standalonePoints: PlanPoint[] } {
  const segments: SnapSegment[] = [];
  const standalonePoints: PlanPoint[] = [];

  for (const label of state.labels) {
    if (label.hidden) continue;
    for (const sh of label.shapes) {
      if (sh.planId !== planId || sh.page !== page) continue;
      if (excludeShapeId && sh.id === excludeShapeId) continue;

      if (sh.pts.length === 1) {
        standalonePoints.push(sh.pts[0]);
      } else {
        const tool = PLAN_WORKS_BY_KEY[label.workKey]?.tool;
        const isClosed = tool === 'area';
        const isCount = tool === 'count';
        if (isCount) {
          for (const pt of sh.pts) standalonePoints.push(pt);
        } else {
          const edgeCount = isClosed && sh.pts.length > 2 ? sh.pts.length : sh.pts.length - 1;
          for (let i = 0; i < edgeCount; i++) {
            const a = sh.pts[i];
            const b = sh.pts[(i + 1) % sh.pts.length];
            segments.push({ a, b, source: 'shape', shapeId: sh.id });
          }
        }
      }
    }
  }

  // Blue reference dimensions
  for (const d of state.dims) {
    if (d.planId !== planId || d.page !== page) continue;
    segments.push({ a: d.a, b: d.b, source: 'shape' });
  }

  // Active in-progress draft polygon/polyline (allows snapping back to starting corner to close cleanly!)
  if (draftPts.length === 1) {
    standalonePoints.push(draftPts[0]);
  } else if (draftPts.length > 1) {
    for (let i = 0; i < draftPts.length - 1; i++) {
      segments.push({ a: draftPts[i], b: draftPts[i + 1], source: 'shape' });
    }
  }

  return { segments, standalonePoints };
}

/**
 * High-performance 2D spatial grid for AutoCAD-style OSNAP queries (<0.5ms per pointer move).
 */
export class PlanSnapIndex {
  private readonly cellSize: number;
  private readonly segGrid = new Map<string, SnapSegment[]>();
  private readonly ptGrid = new Map<string, PlanPoint[]>();
  public readonly segmentCount: number;

  constructor(
    segments: SnapSegment[],
    standalonePoints: PlanPoint[] = [],
    cellSize = 28
  ) {
    this.cellSize = cellSize;
    this.segmentCount = segments.length;

    for (const seg of segments) {
      const minX = Math.floor(Math.min(seg.a[0], seg.b[0]) / cellSize);
      const maxX = Math.floor(Math.max(seg.a[0], seg.b[0]) / cellSize);
      const minY = Math.floor(Math.min(seg.a[1], seg.b[1]) / cellSize);
      const maxY = Math.floor(Math.max(seg.a[1], seg.b[1]) / cellSize);

      // Guard against huge diagonal spanning too many cells; clamp insert budget per segment
      const span = (maxX - minX + 1) * (maxY - minY + 1);
      if (span <= 160) {
        for (let gx = minX; gx <= maxX; gx++) {
          for (let gy = minY; gy <= maxY; gy++) {
            const key = `${gx},${gy}`;
            let bucket = this.segGrid.get(key);
            if (!bucket) {
              bucket = [];
              this.segGrid.set(key, bucket);
            }
            bucket.push(seg);
          }
        }
      } else {
        // Rasterize long gridlines along Bresenham/stepped samples so they still intersect locally!
        const len = Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]);
        const steps = Math.min(240, Math.max(2, Math.ceil(len / (cellSize * 0.7))));
        const seen = new Set<string>();
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const x = seg.a[0] + (seg.b[0] - seg.a[0]) * t;
          const y = seg.a[1] + (seg.b[1] - seg.a[1]) * t;
          const key = `${Math.floor(x / cellSize)},${Math.floor(y / cellSize)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          let bucket = this.segGrid.get(key);
          if (!bucket) {
            bucket = [];
            this.segGrid.set(key, bucket);
          }
          bucket.push(seg);
        }
      }
    }

    for (const pt of standalonePoints) {
      const key = `${Math.floor(pt[0] / cellSize)},${Math.floor(pt[1] / cellSize)}`;
      let bucket = this.ptGrid.get(key);
      if (!bucket) {
        bucket = [];
        this.ptGrid.set(key, bucket);
      }
      bucket.push(pt);
    }
  }

  /**
   * Queries nearest AutoCAD OSNAP target within a zoom-invariant screen pixel aperture.
   */
  query(
    cursorPage: PlanPoint,
    zoom: number,
    settings: OsnapSettings,
    anchorPage?: PlanPoint
  ): SnapHit | null {
    if (!settings.enabled) return null;

    const safeZoom = Math.max(0.25, zoom);
    const endRadius = 13 / safeZoom;
    const intRadius = 13 / safeZoom;
    const midRadius = 10.5 / safeZoom;
    const perRadius = 10.5 / safeZoom;
    const neaRadius = 8.5 / safeZoom;
    const searchRadius = endRadius;

    const minX = Math.floor((cursorPage[0] - searchRadius) / this.cellSize);
    const maxX = Math.floor((cursorPage[0] + searchRadius) / this.cellSize);
    const minY = Math.floor((cursorPage[1] - searchRadius) / this.cellSize);
    const maxY = Math.floor((cursorPage[1] + searchRadius) / this.cellSize);

    const localSegs: SnapSegment[] = [];
    const seenSegs = new Set<SnapSegment>();
    const localPts: PlanPoint[] = [];

    for (let gx = minX; gx <= maxX; gx++) {
      for (let gy = minY; gy <= maxY; gy++) {
        const key = `${gx},${gy}`;
        const sb = this.segGrid.get(key);
        if (sb) {
          for (const seg of sb) {
            if (!seenSegs.has(seg)) {
              seenSegs.add(seg);
              localSegs.push(seg);
            }
          }
        }
        const pb = this.ptGrid.get(key);
        if (pb) {
          for (const pt of pb) localPts.push(pt);
        }
      }
    }

    let bestEnd: SnapHit | null = null;
    let bestInt: SnapHit | null = null;
    let bestMid: SnapHit | null = null;
    let bestPer: SnapHit | null = null;
    let bestNea: SnapHit | null = null;

    const distTo = (p: PlanPoint) =>
      Math.hypot(p[0] - cursorPage[0], p[1] - cursorPage[1]);

    // 1. Standalone user points (count pins / single draft point) -> Endpoint
    if (settings.endpoint) {
      for (const pt of localPts) {
        const d = distTo(pt);
        if (d <= endRadius && (!bestEnd || d < bestEnd.distPage)) {
          bestEnd = { point: pt, kind: 'endpoint', code: 'END', source: 'shape', distPage: d };
        }
      }
    }

    // 2. Segment Endpoints, Midpoints, Perpendicular, Nearest
    for (const seg of localSegs) {
      if (settings.endpoint) {
        const da = distTo(seg.a);
        if (da <= endRadius && (!bestEnd || da < bestEnd.distPage)) {
          bestEnd = { point: seg.a, kind: 'endpoint', code: 'END', source: seg.source, distPage: da };
        }
        const db = distTo(seg.b);
        if (db <= endRadius && (!bestEnd || db < bestEnd.distPage)) {
          bestEnd = { point: seg.b, kind: 'endpoint', code: 'END', source: seg.source, distPage: db };
        }
      }

      if (settings.midpoint) {
        const mid: PlanPoint = [(seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2];
        const dm = distTo(mid);
        if (dm <= midRadius && (!bestMid || dm < bestMid.distPage)) {
          bestMid = { point: mid, kind: 'midpoint', code: 'MID', source: seg.source, distPage: dm };
        }
      }

      if (settings.perpendicular && anchorPage) {
        const foot = perpendicularFootOnSegment(anchorPage, seg.a, seg.b);
        if (foot) {
          const dp = distTo(foot);
          // Skip perpendicular right on top of the anchor itself
          const fromAnchor = Math.hypot(foot[0] - anchorPage[0], foot[1] - anchorPage[1]);
          if (fromAnchor > 1.5 / safeZoom && dp <= perRadius && (!bestPer || dp < bestPer.distPage)) {
            bestPer = {
              point: foot,
              kind: 'perpendicular',
              code: 'PER',
              source: seg.source,
              distPage: dp,
            };
          }
        }
      }

      if (settings.nearest) {
        const near = closestPointOnSegment(cursorPage, seg.a, seg.b);
        const dn = distTo(near);
        if (dn <= neaRadius && (!bestNea || dn < bestNea.distPage)) {
          bestNea = {
            point: near,
            kind: 'nearest',
            code: 'NEA',
            source: seg.source,
            distPage: dn,
          };
        }
      }
    }

    // 3. Exact Line-Line Intersections among local segments (bounded to avoid worst-case hatch slowdown)
    if (settings.intersection && localSegs.length >= 2) {
      // Keep only segments whose bbox is close to cursor for pairwise intersection check
      const nearby = localSegs
        .filter((seg) => {
          const cp = closestPointOnSegment(cursorPage, seg.a, seg.b);
          return distTo(cp) <= intRadius * 1.6;
        })
        .slice(0, 48);

      for (let i = 0; i < nearby.length; i++) {
        const s1 = nearby[i];
        for (let j = i + 1; j < nearby.length; j++) {
          const s2 = nearby[j];
          const inter = intersectSegments(s1.a, s1.b, s2.a, s2.b);
          if (!inter) continue;
          const di = distTo(inter);
          if (di <= intRadius && (!bestInt || di < bestInt.distPage)) {
            bestInt = {
              point: inter,
              kind: 'intersection',
              code: 'INT',
              source: s1.source === 'shape' || s2.source === 'shape' ? 'shape' : 'pdf',
              distPage: di,
            };
          }
        }
      }
    }

    // AutoCAD OSNAP Priority:
    // If both END and INT are very close, prefer whichever is tighter (with slight preference for exact INT at crossings or END at corners)
    if (bestEnd && bestInt) {
      return bestInt.distPage + 1.5 / safeZoom < bestEnd.distPage ? bestInt : bestEnd;
    }
    return bestEnd ?? bestInt ?? bestMid ?? bestPer ?? bestNea;
  }
}
