import { makeEntryId } from '../data/tradesMeta';
import type {
  AnyTradeInputs,
  CeilingDrywallInputs,
  ConcreteInputs,
  EstimateLineItem,
  FormworksInputs,
  MasonryInputs,
  PaintingInputs,
  PlanAnnotationSettings,
  PlanDocument,
  PlanLabelFontSize,
  PlanLabelStyle,
  PlanLinearLabelAnchor,
  PlanLineWidth,
  PlanPoint,
  PlanShape,
  PlanSheetPage,
  PlanTakeoffLabel,
  PlanTakeoffState,
  PlanToolMode,
  PlanWorkKey,
  ProjectEstimate,
  RoofingInputs,
  TilingInputs,
  TradeId,
} from '../types/estimator';

export interface PlanWorkMeta {
  key: PlanWorkKey;
  label: string;
  tool: PlanToolMode;
  unit: 'm²' | 'm' | 'pcs';
  usesHeight?: boolean;
  isChb?: boolean;
  isSlab?: boolean;
  tradeId?: TradeId;
  syncsMemberCount?: boolean;
}

export const PLAN_WORKS: PlanWorkMeta[] = [
  // Area works
  { key: 'tiling_60', label: 'Floor Tiles — 60×60 cm', tool: 'area', unit: 'm²', tradeId: 'tiling' },
  { key: 'tiling_40', label: 'Floor Tiles — 40×40 cm', tool: 'area', unit: 'm²', tradeId: 'tiling' },
  { key: 'tiling_30', label: 'Floor Tiles — 30×30 cm', tool: 'area', unit: 'm²', tradeId: 'tiling' },
  { key: 'ceiling_gyp', label: 'Ceiling — Gypsum Board', tool: 'area', unit: 'm²', tradeId: 'ceiling_drywall' },
  { key: 'ceiling_fcb', label: 'Ceiling — Fiber Cement Board', tool: 'area', unit: 'm²', tradeId: 'ceiling_drywall' },
  { key: 'painting_ceil', label: 'Painting — Ceiling', tool: 'area', unit: 'm²', tradeId: 'painting' },
  { key: 'concrete_slab', label: 'Concrete Slab (Area × Thick.)', tool: 'area', unit: 'm²', isSlab: true, tradeId: 'concrete' },
  { key: 'formworks_slab', label: 'Formworks — Slab Soffit Area', tool: 'area', unit: 'm²', tradeId: 'formworks' },
  { key: 'roofing_area', label: 'Roofing Plan Area', tool: 'area', unit: 'm²', tradeId: 'roofing' },
  { key: 'custom_area', label: 'Custom Area (Reference Only)', tool: 'area', unit: 'm²' },

  // Linear works
  { key: 'chb_150', label: 'CHB 6" (150mm) Wall (L × H)', tool: 'linear', unit: 'm²', usesHeight: true, isChb: true, tradeId: 'masonry' },
  { key: 'chb_100', label: 'CHB 4" (100mm) Wall (L × H)', tool: 'linear', unit: 'm²', usesHeight: true, isChb: true, tradeId: 'masonry' },
  { key: 'chb_200', label: 'CHB 6" Heavy / Firewall (L × H)', tool: 'linear', unit: 'm²', usesHeight: true, isChb: true, tradeId: 'masonry' },
  { key: 'painting_wall', label: 'Painting — Walls (L × H)', tool: 'linear', unit: 'm²', usesHeight: true, tradeId: 'painting' },
  { key: 'wall_tiles', label: 'Wall Tiles — 30×60 cm (L × H)', tool: 'linear', unit: 'm²', usesHeight: true, tradeId: 'tiling' },
  { key: 'custom_linear', label: 'Custom Linear Run (m)', tool: 'linear', unit: 'm' },

  // Count works
  { key: 'count_sync_mark', label: 'Sync Count to BOQ Mark (C1, F1, B1...)', tool: 'count', unit: 'pcs', syncsMemberCount: true },
  { key: 'count_manual', label: 'Manual Count (Pins / Fixtures / Reference)', tool: 'count', unit: 'pcs' },
];

export const PLAN_WORKS_BY_KEY: Record<PlanWorkKey, PlanWorkMeta> = Object.fromEntries(
  PLAN_WORKS.map((w) => [w.key, w])
) as Record<PlanWorkKey, PlanWorkMeta>;

export const PLAN_COLORS = [
  '#0071E3',
  '#D95D08',
  '#1D8348',
  '#AF52DE',
  '#D70015',
  '#00838F',
  '#B27700',
  '#5856D6',
];

export const PLAN_FLOORS = [
  'Foundation',
  'Ground Floor',
  '2nd Floor',
  '3rd Floor',
  'Roof Deck / Roof',
  'Site / Exterior',
];

export const STANDARD_METRIC_SCALES = [20, 25, 30, 50, 75, 100, 125, 150, 200, 250, 300, 500];

export function createEmptyPlanTakeoffState(): PlanTakeoffState {
  return {
    documents: [],
    sheets: [],
    folders: [],
    scales: {},
    scaleBasis: {},
    labels: [],
    dims: [],
    ui: {
      activePlanId: null,
      activePage: 1,
      activeSheetId: null,
      activeLabelId: null,
      ortho: false,
      hideAll: false,
      pagesPanelCollapsed: false,
    },
  };
}

export function defaultSheetName(doc: Pick<PlanDocument, 'name' | 'pages'>, page: number): string {
  const stem = doc.name.replace(/\.(pdf|png|jpe?g|webp)$/i, '');
  return doc.pages > 1 ? `${stem} - p.${page}` : stem;
}

/**
 * Resolves the active curated list of PlanSheetPage entries.
 * Backwards-compatible: if an older project has `documents` but no `sheets`, synthesizes all pages automatically.
 */
export function resolvePlanSheets(state: PlanTakeoffState): PlanSheetPage[] {
  if (Array.isArray(state.sheets)) {
    const docIds = new Set(state.documents.map((d) => d.id));
    return state.sheets.filter((s) => docIds.has(s.planId));
  }
  const synthesized: PlanSheetPage[] = [];
  for (const doc of state.documents) {
    for (let p = 1; p <= Math.max(1, doc.pages); p++) {
      synthesized.push({
        id: `sh_${doc.id}_${p}`,
        planId: doc.id,
        page: p,
        name: defaultSheetName(doc, p),
      });
    }
  }
  return synthesized;
}

/**
 * Resolves the canonical 1-based page number and label in the curated sheets order
 * so the toolbar stepper ("2/2"), scale box, confirmation toasts, audit table,
 * sidebar, and exported legends all display one consistent page numbering.
 */
export function resolveSheetDisplayPosition(
  sheets: PlanSheetPage[],
  planId: string,
  pdfPage: number,
  activeSheetId?: string | null
): { position: number; total: number; shortLabel: string; pageLabel: string; sheet: PlanSheetPage | null } {
  let idx = activeSheetId ? sheets.findIndex((s) => s.id === activeSheetId) : -1;
  if (idx < 0) {
    idx = sheets.findIndex((s) => s.planId === planId && s.page === pdfPage);
  }
  if (idx >= 0) {
    const position = idx + 1;
    const total = sheets.length;
    const shortLabel = total > 1 ? `${position}/${total}` : `${position}`;
    return {
      position,
      total,
      shortLabel,
      pageLabel: `Page ${shortLabel}`,
      sheet: sheets[idx],
    };
  }
  return {
    position: pdfPage,
    total: 0,
    shortLabel: `${pdfPage}`,
    pageLabel: `Page ${pdfPage}`,
    sheet: null,
  };
}

/**
 * Parses a human page range spec like "1-3, 5, 8-10" bounded to [1..maxPages].
 */
export function parsePageRangeSpec(spec: string, maxPages: number): number[] {
  const result = new Set<number>();
  const tokens = spec
    .split(/[,;\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const tok of tokens) {
    const rangeMatch = tok.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    if (rangeMatch) {
      let a = parseInt(rangeMatch[1], 10);
      let b = parseInt(rangeMatch[2], 10);
      if (a > b) [a, b] = [b, a];
      for (let p = Math.max(1, a); p <= Math.min(maxPages, b); p++) {
        result.add(p);
      }
      continue;
    }
    const single = parseInt(tok, 10);
    if (Number.isInteger(single) && single >= 1 && single <= maxPages) {
      result.add(single);
    }
  }

  return Array.from(result).sort((a, b) => a - b);
}

export function resolvePlanTakeoffState(project: ProjectEstimate): PlanTakeoffState {
  if (!project.planTakeoff) return createEmptyPlanTakeoffState();
  return {
    documents: project.planTakeoff.documents ?? [],
    sheets: project.planTakeoff.sheets,
    folders: project.planTakeoff.folders ?? [],
    scales: project.planTakeoff.scales ?? {},
    scaleBasis: project.planTakeoff.scaleBasis ?? {},
    labels: project.planTakeoff.labels ?? [],
    dims: project.planTakeoff.dims ?? [],
    ui: project.planTakeoff.ui ?? {},
  };
}

export function pointDistance(a: PlanPoint, b: PlanPoint): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function polygonAreaRaw(pts: PlanPoint[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

export function resolvePageScale(
  scales: Record<string, number | [number, number]>,
  planId: string,
  page: number
): [number, number] | null {
  const val = scales[`${planId}:${page}`];
  if (!val) return null;
  if (Array.isArray(val)) {
    return val[0] > 0 && val[1] > 0 ? val : null;
  }
  return val > 0 ? [val, val] : null;
}

export function formatScaleRatio(scale: [number, number] | null): string {
  if (!scale) return 'NO SCALE';
  const ptToMm = 25.4 / 72;
  const rx = +(scale[0] / ptToMm).toFixed(2);
  const ry = +(scale[1] / ptToMm).toFixed(2);
  if (Math.abs(scale[0] - scale[1]) < 1e-9) {
    return `1:${rx}`;
  }
  return `H 1:${Math.round(rx)} · V 1:${Math.round(ry)}`;
}

export function measureLengthM(
  pts: PlanPoint[],
  scale: [number, number],
  closed = false
): number {
  const n = pts.length;
  if (n < 2) return 0;
  const edges = closed && n > 2 ? n : n - 1;
  let mm = 0;
  for (let i = 0; i < edges; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    mm += Math.hypot((b[0] - a[0]) * scale[0], (b[1] - a[1]) * scale[1]);
  }
  return mm / 1000;
}

export function measureAreaSqm(pts: PlanPoint[], scale: [number, number]): number {
  if (pts.length < 3) return 0;
  return (polygonAreaRaw(pts) * scale[0] * scale[1]) / 1e6;
}

export function snapOrthoPoint(
  pt: PlanPoint,
  anchor: PlanPoint | undefined,
  orthoActive: boolean
): PlanPoint {
  if (!orthoActive || !anchor) return pt;
  return Math.abs(pt[0] - anchor[0]) >= Math.abs(pt[1] - anchor[1])
    ? [pt[0], anchor[1]]
    : [anchor[0], pt[1]];
}

// ── Measurements & Annotations Settings + Geometry-Aware Label Anchors ──

export const DEFAULT_PLAN_ANNOTATION_SETTINGS: PlanAnnotationSettings = {
  showMeasurements: true,
  showLabelName: false,
  showSegmentLengths: false,
  linearAnchor: 'longest_segment',
  labelStyle: 'halo',
  fontSize: 'md',
  lineWidth: 'normal',
  decimals: 2,
  includeReferenceDims: true,
  includeLegendOnExport: true,
};

export function resolvePlanAnnotations(
  raw?: Partial<PlanAnnotationSettings> | null
): PlanAnnotationSettings {
  const linearAnchor: PlanLinearLabelAnchor =
    raw?.linearAnchor === 'path_midpoint' ||
    raw?.linearAnchor === 'centroid' ||
    raw?.linearAnchor === 'longest_segment'
      ? raw.linearAnchor
      : DEFAULT_PLAN_ANNOTATION_SETTINGS.linearAnchor;

  const labelStyle: PlanLabelStyle =
    raw?.labelStyle === 'pill' || raw?.labelStyle === 'halo'
      ? raw.labelStyle
      : DEFAULT_PLAN_ANNOTATION_SETTINGS.labelStyle;

  const fontSize: PlanLabelFontSize =
    raw?.fontSize === 'xs' ||
    raw?.fontSize === 'sm' ||
    raw?.fontSize === 'md' ||
    raw?.fontSize === 'lg'
      ? raw.fontSize
      : DEFAULT_PLAN_ANNOTATION_SETTINGS.fontSize;

  const lineWidth: PlanLineWidth =
    raw?.lineWidth === 'thin' || raw?.lineWidth === 'normal' || raw?.lineWidth === 'bold'
      ? raw.lineWidth
      : DEFAULT_PLAN_ANNOTATION_SETTINGS.lineWidth;

  const decimals: 1 | 2 | 3 =
    raw?.decimals === 1 || raw?.decimals === 2 || raw?.decimals === 3
      ? raw.decimals
      : DEFAULT_PLAN_ANNOTATION_SETTINGS.decimals;

  return {
    showMeasurements: raw?.showMeasurements ?? DEFAULT_PLAN_ANNOTATION_SETTINGS.showMeasurements,
    showLabelName: raw?.showLabelName ?? DEFAULT_PLAN_ANNOTATION_SETTINGS.showLabelName,
    showSegmentLengths:
      raw?.showSegmentLengths ?? DEFAULT_PLAN_ANNOTATION_SETTINGS.showSegmentLengths,
    linearAnchor,
    labelStyle,
    fontSize,
    lineWidth,
    decimals,
    includeReferenceDims:
      raw?.includeReferenceDims ?? DEFAULT_PLAN_ANNOTATION_SETTINGS.includeReferenceDims,
    includeLegendOnExport:
      raw?.includeLegendOnExport ?? DEFAULT_PLAN_ANNOTATION_SETTINGS.includeLegendOnExport,
  };
}

export function annotationFontPx(size: PlanLabelFontSize): number {
  if (size === 'xs') return 8.5;
  if (size === 'sm') return 10;
  if (size === 'lg') return 14;
  return 11.5;
}

export function annotationExportFontMultiplier(size: PlanLabelFontSize): number {
  if (size === 'xs') return 0.72;
  if (size === 'sm') return 0.86;
  if (size === 'lg') return 1.24;
  return 1.0;
}

export function annotationLineWidthMult(width: PlanLineWidth): number {
  if (width === 'thin') return 0.65;
  if (width === 'bold') return 1.45;
  return 1.0;
}

function segmentUnitNormal(a: PlanPoint, b: PlanPoint): PlanPoint {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len <= 1e-9) return [0, -1];
  // Perpendicular unit vector oriented upward (negative y) or rightward for vertical walls
  let nx = -dy / len;
  let ny = dx / len;
  if (ny > 0.25 || (Math.abs(ny) <= 0.25 && nx < 0)) {
    nx = -nx;
    ny = -ny;
  }
  return [nx, ny];
}

export function nearestPointOnSegment(
  p: PlanPoint,
  a: PlanPoint,
  b: PlanPoint
): PlanPoint {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) return [a[0], a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  return [a[0] + t * dx, a[1] + t * dy];
}

export function nearestPointOnPolyline(
  p: PlanPoint,
  pts: PlanPoint[],
  closed = false
): PlanPoint {
  const n = pts.length;
  if (n === 0) return [p[0], p[1]];
  if (n === 1) return [pts[0][0], pts[0][1]];
  const edges = closed && n > 2 ? n : n - 1;
  let best: PlanPoint = [pts[0][0], pts[0][1]];
  let bestDistSq = Infinity;
  for (let i = 0; i < edges; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const cand = nearestPointOnSegment(p, a, b);
    const dSq = (cand[0] - p[0]) ** 2 + (cand[1] - p[1]) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = cand;
    }
  }
  return best;
}

/**
 * Computes the default measurement anchor on a linear polyline so L-shaped or multi-segment
 * traces place their label directly along the traced line instead of floating in empty space.
 */
export function computeLinearLabelAnchor(
  pts: PlanPoint[],
  mode: PlanLinearLabelAnchor = 'longest_segment'
): { anchor: PlanPoint; normal: PlanPoint; segmentIndex: number } {
  const n = pts.length;
  if (n === 0) return { anchor: [0, 0], normal: [0, -1], segmentIndex: -1 };
  if (n === 1) return { anchor: [pts[0][0], pts[0][1]], normal: [0, -1], segmentIndex: 0 };

  if (mode === 'centroid') {
    const cx = pts.reduce((acc, p) => acc + p[0], 0) / n;
    const cy = pts.reduce((acc, p) => acc + p[1], 0) / n;
    return { anchor: [cx, cy], normal: [0, -1], segmentIndex: -1 };
  }

  if (mode === 'path_midpoint') {
    let total = 0;
    const segLens: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      const len = pointDistance(pts[i], pts[i + 1]);
      segLens.push(len);
      total += len;
    }
    if (total <= 1e-9) {
      return { anchor: [pts[0][0], pts[0][1]], normal: [0, -1], segmentIndex: 0 };
    }
    const half = total / 2;
    let acc = 0;
    for (let i = 0; i < segLens.length; i++) {
      const len = segLens[i];
      if (acc + len >= half || i === segLens.length - 1) {
        const t = len > 1e-9 ? Math.max(0, Math.min(1, (half - acc) / len)) : 0.5;
        const a = pts[i];
        const b = pts[i + 1];
        return {
          anchor: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
          normal: segmentUnitNormal(a, b),
          segmentIndex: i,
        };
      }
      acc += len;
    }
  }

  // Default: midpoint of the longest straight leg
  let bestIdx = 0;
  let bestLen = -1;
  for (let i = 0; i < n - 1; i++) {
    const len = pointDistance(pts[i], pts[i + 1]);
    if (len > bestLen) {
      bestLen = len;
      bestIdx = i;
    }
  }
  const a = pts[bestIdx];
  const b = pts[bestIdx + 1];
  return {
    anchor: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
    normal: segmentUnitNormal(a, b),
    segmentIndex: bestIdx,
  };
}

/**
 * Computes an interior anchor point for an Area polygon.
 * Uses true shoelace area centroid when inside the polygon; falls back to the widest
 * interior horizontal scanline span for concave / L-shaped rooms so the label stays inside.
 */
export function computePolygonLabelAnchor(pts: PlanPoint[]): PlanPoint {
  const n = pts.length;
  if (n === 0) return [0, 0];
  if (n < 3) {
    return [
      pts.reduce((s, p) => s + p[0], 0) / n,
      pts.reduce((s, p) => s + p[1], 0) / n,
    ];
  }

  // Shoelace area centroid
  let twiceArea = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const cross = a[0] * b[1] - b[0] * a[1];
    twiceArea += cross;
    cx += (a[0] + b[0]) * cross;
    cy += (a[1] + b[1]) * cross;
  }

  const fallbackAvg: PlanPoint = [
    pts.reduce((s, p) => s + p[0], 0) / n,
    pts.reduce((s, p) => s + p[1], 0) / n,
  ];
  const centroid: PlanPoint =
    Math.abs(twiceArea) > 1e-9 ? [cx / (3 * twiceArea), cy / (3 * twiceArea)] : fallbackAvg;

  const poly = buildPolygon(pts);
  if (!poly) return centroid;
  if (pointInsidePolygon(centroid, poly)) return centroid;

  // Concave/L-shaped polygon: sample horizontal scanlines to pick the widest interior span
  const spanY = poly.y1 - poly.y0;
  if (spanY <= 1e-9) return centroid;
  const SAMPLES = 9;
  let bestPt: PlanPoint | null = null;
  let bestWidth = -1;

  for (let k = 1; k <= SAMPLES; k++) {
    const y = poly.y0 + (spanY * k) / (SAMPLES + 1);
    const xs: number[] = [];
    for (const { a, b } of poly.edges) {
      if ((a[1] > y) !== (b[1] > y)) {
        const ix = a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
        xs.push(ix);
      }
    }
    xs.sort((u, v) => u - v);
    for (let j = 0; j + 1 < xs.length; j += 2) {
      const w = xs[j + 1] - xs[j];
      if (w > bestWidth) {
        const midPt: PlanPoint = [(xs[j] + xs[j + 1]) / 2, y];
        if (pointInsidePolygon(midPt, poly)) {
          bestWidth = w;
          bestPt = midPt;
        }
      }
    }
  }

  return bestPt ?? centroid;
}

/**
 * Computes where a dragged label's dashed leader line should attach to the shape.
 * - Linear shapes: always attaches to the nearest point on the traced line.
 * - Area shapes: returns null when label is inside the polygon (no clutter), or attaches
 *   to the nearest polygon edge when dragged outside.
 */
export function computeShapeLeaderStart(
  pts: PlanPoint[],
  tool: 'area' | 'linear',
  labelPos: PlanPoint
): PlanPoint | null {
  if (pts.length < 2) return null;
  if (tool === 'linear') {
    return nearestPointOnPolyline(labelPos, pts, false);
  }
  const poly = buildPolygon(pts);
  if (poly && pointInsidePolygon(labelPos, poly)) {
    return null;
  }
  return nearestPointOnPolyline(labelPos, pts, true);
}

export interface PlanSegmentMeasure {
  index: number;
  a: PlanPoint;
  b: PlanPoint;
  mid: PlanPoint;
  normal: PlanPoint;
  lengthM: number;
  rawLen: number;
}

export function computeSegmentMeasurements(
  pts: PlanPoint[],
  scale: [number, number],
  closed = false
): PlanSegmentMeasure[] {
  const n = pts.length;
  if (n < 2) return [];
  const edges = closed && n > 2 ? n : n - 1;
  const out: PlanSegmentMeasure[] = [];
  for (let i = 0; i < edges; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const rawLen = pointDistance(a, b);
    const lengthM =
      Math.hypot((b[0] - a[0]) * scale[0], (b[1] - a[1]) * scale[1]) / 1000;
    out.push({
      index: i,
      a,
      b,
      mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      normal: segmentUnitNormal(a, b),
      lengthM,
      rawLen,
    });
  }
  return out;
}

export function formatPlanMeasurementLabel(opts: {
  value: number;
  unit: 'm' | 'm²';
  neg?: boolean;
  labelMark?: string;
  labelName?: string;
  annotations: PlanAnnotationSettings;
}): string {
  const { value, unit, neg, labelMark, labelName, annotations } = opts;
  const numStr = `${neg ? '−' : ''}${Math.abs(value).toFixed(annotations.decimals)} ${unit}`;
  if (!annotations.showLabelName) return numStr;
  const rawTag = (labelMark?.trim() || labelName?.trim() || '').trim();
  if (!rawTag) return numStr;
  const shortTag = rawTag.length > 18 ? `${rawTag.slice(0, 17)}…` : rawTag;
  return `${shortTag} · ${numStr}`;
}

// ── Polygon & Cut-Out Topological Validation (matches audited estimator rigor) ──

interface SegmentBox {
  a: PlanPoint;
  b: PlanPoint;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  index: number;
}

interface ValidatedPolygon {
  pts: PlanPoint[];
  edges: SegmentBox[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

function makeSegment(a: PlanPoint, b: PlanPoint, index: number): SegmentBox {
  return {
    a,
    b,
    x0: Math.min(a[0], b[0]),
    x1: Math.max(a[0], b[0]),
    y0: Math.min(a[1], b[1]),
    y1: Math.max(a[1], b[1]),
    index,
  };
}

function boxesDisjoint(
  a: { x0: number; x1: number; y0: number; y1: number },
  b: { x0: number; x1: number; y0: number; y1: number }
): boolean {
  return a.x1 < b.x0 || a.x0 > b.x1 || a.y1 < b.y0 || a.y0 > b.y1;
}

function containsBounds(outer: ValidatedPolygon, inner: ValidatedPolygon): boolean {
  return (
    outer.x0 < inner.x0 &&
    outer.x1 > inner.x1 &&
    outer.y0 < inner.y0 &&
    outer.y1 > inner.y1
  );
}

function orientation(a: PlanPoint, b: PlanPoint, p: PlanPoint): number {
  const x = (b[0] - a[0]) * (p[1] - a[1]);
  const y = (b[1] - a[1]) * (p[0] - a[0]);
  const d = x - y;
  return Math.abs(d) <= Math.max(1e-9, 4 * Number.EPSILON * (Math.abs(x) + Math.abs(y)))
    ? 0
    : Math.sign(d);
}

function segmentsMeet(a: SegmentBox, b: SegmentBox): boolean {
  if (boxesDisjoint(a, b)) return false;
  return (
    orientation(a.a, a.b, b.a) * orientation(a.a, a.b, b.b) <= 0 &&
    orientation(b.a, b.b, a.a) * orientation(b.a, b.b, a.b) <= 0
  );
}

function pointInsidePolygon(p: PlanPoint, poly: ValidatedPolygon): boolean {
  let inside = false;
  for (const { a, b } of poly.edges) {
    if (
      (a[1] > p[1]) !== (b[1] > p[1]) &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function buildPolygon(points: PlanPoint[]): ValidatedPolygon | null {
  const pts = points.filter((p, i, arr) => i === 0 || pointDistance(p, arr[i - 1]) > 1e-9);
  if (pts.length > 1 && pointDistance(pts[0], pts[pts.length - 1]) <= 1e-9) {
    pts.pop();
  }
  if (pts.length < 3 || polygonAreaRaw(pts) <= 1e-9) return null;
  const poly: ValidatedPolygon = {
    pts,
    edges: [],
    x0: Infinity,
    x1: -Infinity,
    y0: Infinity,
    y1: -Infinity,
  };
  pts.forEach((p, i) => {
    const edge = makeSegment(p, pts[(i + 1) % pts.length], i);
    poly.edges.push(edge);
    poly.x0 = Math.min(poly.x0, edge.x0);
    poly.x1 = Math.max(poly.x1, edge.x1);
    poly.y0 = Math.min(poly.y0, edge.y0);
    poly.y1 = Math.max(poly.y1, edge.y1);
  });
  poly.edges.sort((a, b) => a.x0 - b.x0);
  return poly;
}

function boundariesMeet(a: ValidatedPolygon, b: ValidatedPolygon): boolean {
  const same = a === b;
  let start = 0;
  for (let i = 0; i < a.edges.length; i++) {
    const edge = a.edges[i];
    if (!same) {
      while (start < b.edges.length && b.edges[start].x1 < edge.x0) start++;
    }
    for (let j = same ? i + 1 : start; j < b.edges.length && b.edges[j].x0 <= edge.x1; j++) {
      const other = b.edges[j];
      const gap = Math.abs(edge.index - other.index);
      if (same && (gap === 1 || gap === a.edges.length - 1)) continue;
      if (segmentsMeet(edge, other)) return true;
    }
  }
  return false;
}

export interface EvaluatedPlanShape {
  shape: PlanShape;
  quantity: number | null;
  unit: 'm²' | 'm' | 'pcs';
  kindLabel: 'Area' | 'Cut-out' | 'Length' | 'Count';
  issue: string;
}

export interface EvaluatedPlanLabel {
  label: PlanTakeoffLabel;
  work: PlanWorkMeta;
  areaSqm: number;
  lengthM: number;
  count: number;
  perimeterM: number;
  measuredValue: number;
  measuredUnit: 'm²' | 'm' | 'pcs';
  estimateQty: number;
  estimateUnit: 'm²' | 'm' | 'pcs';
  unscaledCount: number;
  hasUnverifiedScale: boolean;
  shapes: EvaluatedPlanShape[];
}

export function evaluatePlanLabel(
  label: PlanTakeoffLabel,
  state: PlanTakeoffState
): EvaluatedPlanLabel {
  const work = PLAN_WORKS_BY_KEY[label.workKey] ?? PLAN_WORKS[0];
  const docMap = new Map<string, PlanDocument>(state.documents.map((d) => [d.id, d]));

  const evaluatedShapes: EvaluatedPlanShape[] = [];
  const pages = new Map<string, { areas: ValidatedPolygon[]; holes: ValidatedPolygon[] }>();
  const cutouts: {
    item: EvaluatedPlanShape;
    poly: ValidatedPolygon;
    sc: [number, number];
    page: { areas: ValidatedPolygon[]; holes: ValidatedPolygon[] };
  }[] = [];

  let areaSqm = 0;
  let lengthM = 0;
  let count = 0;
  let perimeterM = 0;
  let unscaledCount = 0;
  let hasUnverifiedScale = false;

  for (const shape of label.shapes) {
    const kindLabel: EvaluatedPlanShape['kindLabel'] =
      work.tool === 'area'
        ? shape.neg
          ? 'Cut-out'
          : 'Area'
        : work.tool === 'count'
          ? 'Count'
          : 'Length';
    const measuredUnit: 'm²' | 'm' | 'pcs' =
      work.tool === 'area' ? 'm²' : work.tool === 'count' ? 'pcs' : 'm';

    const item: EvaluatedPlanShape = {
      shape,
      quantity: null,
      unit: measuredUnit,
      kindLabel,
      issue: '',
    };
    evaluatedShapes.push(item);

    const doc = docMap.get(shape.planId);
    if (!doc) {
      item.issue = 'Drawing file missing';
      continue;
    }
    if (shape.page < 1 || shape.page > doc.pages) {
      item.issue = 'Page outside drawing';
      continue;
    }

    if (work.tool === 'count') {
      item.quantity = shape.pts.length;
      count += shape.pts.length;
      continue;
    }

    const sc = resolvePageScale(state.scales, shape.planId, shape.page);
    if (!sc) {
      unscaledCount++;
      item.issue = 'No scale set on page';
      continue;
    }

    const basis = state.scaleBasis[`${shape.planId}:${shape.page}`];
    if (basis && basis !== 'written' && basis !== 'bothAxes') {
      hasUnverifiedScale = true;
    }

    if (work.tool === 'linear') {
      const len = measureLengthM(shape.pts, sc, false);
      if (len > 0) {
        item.quantity = len;
        lengthM += len;
      } else {
        item.issue = 'Length needs two distinct points';
      }
      continue;
    }

    // Area polygon validation
    const poly = buildPolygon(shape.pts);
    if (!poly || boundariesMeet(poly, poly)) {
      item.issue = 'Closed polygon cannot self-intersect';
      continue;
    }

    const key = `${shape.planId}:${shape.page}`;
    const pageBucket = pages.get(key) ?? { areas: [], holes: [] };
    pages.set(key, pageBucket);

    if (shape.neg) {
      cutouts.push({ item, poly, sc, page: pageBucket });
      continue;
    }

    pageBucket.areas.push(poly);
    const a = measureAreaSqm(poly.pts, sc);
    item.quantity = a;
    areaSqm += a;
    perimeterM += measureLengthM(poly.pts, sc, true);
  }

  // Validate cut-outs strictly inside one outer area and non-overlapping
  for (const { item, poly, sc, page } of cutouts) {
    let ownerCount = 0;
    for (const outer of page.areas) {
      if (!containsBounds(outer, poly) || !pointInsidePolygon(poly.pts[0], outer)) continue;
      if (!boundariesMeet(outer, poly)) ownerCount++;
    }
    if (ownerCount !== 1) {
      item.issue = 'Draw cut-out strictly inside one measured area on the same page';
      continue;
    }

    let overlap = false;
    for (const hole of page.holes) {
      if (boxesDisjoint(poly, hole)) continue;
      if (
        boundariesMeet(poly, hole) ||
        pointInsidePolygon(poly.pts[0], hole) ||
        pointInsidePolygon(hole.pts[0], poly)
      ) {
        overlap = true;
        break;
      }
    }
    if (overlap) {
      item.issue = 'Cut-out overlaps an earlier cut-out';
      continue;
    }

    page.holes.push(poly);
    const negArea = -measureAreaSqm(poly.pts, sc);
    item.quantity = negArea;
    areaSqm += negArea;
  }

  areaSqm = Math.max(0, areaSqm);

  const measuredUnit: 'm²' | 'm' | 'pcs' =
    work.tool === 'area' ? 'm²' : work.tool === 'count' ? 'pcs' : 'm';
  const measuredValue =
    work.tool === 'area' ? areaSqm : work.tool === 'count' ? count : lengthM;

  const drawingEstimateQty =
    work.tool === 'area'
      ? areaSqm
      : work.tool === 'count'
        ? count
        : work.usesHeight
          ? lengthM * ((label.heightMm ?? 2700) / 1000)
          : lengthM;

  const estimateQty = label.linked
    ? drawingEstimateQty
    : Math.max(0, Number.isFinite(label.manualQty) ? label.manualQty : 0);

  return {
    label,
    work,
    areaSqm,
    lengthM,
    count,
    perimeterM,
    measuredValue,
    measuredUnit,
    estimateQty,
    estimateUnit: work.unit,
    unscaledCount,
    hasUnverifiedScale,
    shapes: evaluatedShapes,
  };
}

/**
 * Converts a traced Plan Takeoff Label into a live PH CSA Estimator BOQ item.
 */
export function buildBoqItemFromPlanLabel(
  evaluated: EvaluatedPlanLabel
): { tradeId: TradeId; title: string; mark: string; inputs: AnyTradeInputs; notes: string } | null {
  const { label, work, estimateQty, lengthM } = evaluated;
  if (!work.tradeId || estimateQty <= 0) return null;

  const mark = (label.mark?.trim() || label.name.slice(0, 6).toUpperCase()).replace(/\s+/g, '');
  const title = `${label.name} (${label.floor})`;
  const notes = `From Plan Takeoff (${label.shapes.length} traced shape${label.shapes.length === 1 ? '' : 's'})`;
  const roundedArea = Math.round(estimateQty * 100) / 100;

  if (work.tradeId === 'tiling') {
    const tileSizeKey: TilingInputs['tileSizeKey'] =
      label.workKey === 'tiling_40'
        ? '40x40'
        : label.workKey === 'tiling_30'
          ? '30x30'
          : label.workKey === 'wall_tiles'
            ? '30x60'
            : '60x60';
    const inputs: TilingInputs = {
      inputMode: 'direct_area',
      length: 0,
      width: 0,
      count: 1,
      deductionArea: 0,
      directArea: roundedArea,
      tileSizeKey,
      customTileWcm: 60,
      customTileHcm: 60,
      settingMethod: 'adhesive',
      adhesiveCoverageSqm: 4.5,
      groutCoverageSqm: 7,
      wastePct: 10,
      entries: [
        {
          id: makeEntryId('tile'),
          mark,
          label: label.name,
          inputMode: 'direct_area',
          length: 0,
          widthOrHeight: 0,
          deductionArea: 0,
          directArea: roundedArea,
          count: 1,
        },
      ],
    };
    return { tradeId: 'tiling', title, mark, inputs, notes };
  }

  if (work.tradeId === 'ceiling_drywall') {
    const boardType: CeilingDrywallInputs['boardType'] =
      label.workKey === 'ceiling_fcb' ? 'ficem_4_5mm' : 'gypsum_9mm';
    const inputs: CeilingDrywallInputs = {
      mode: 'ceiling',
      length: roundedArea,
      widthOrHeight: 1,
      count: 1,
      openingsArea: 0,
      boardType,
      framingSpacing: 0.4,
      wastePct: 10,
      entries: [
        {
          id: makeEntryId('ceil'),
          mark,
          label: label.name,
          inputMode: 'direct_area',
          length: 0,
          widthOrHeight: 0,
          deductionArea: 0,
          directArea: roundedArea,
          count: 1,
        },
      ],
    };
    return { tradeId: 'ceiling_drywall', title, mark, inputs, notes };
  }

  if (work.tradeId === 'painting') {
    const system: PaintingInputs['system'] =
      label.workKey === 'painting_ceil' ? 'ceiling_latex' : 'interior_latex';
    const inputs: PaintingInputs = {
      inputMode: 'direct_area',
      length: 0,
      height: 0,
      count: 1,
      openingsArea: 0,
      directArea: roundedArea,
      system,
      includeSkimcoat: true,
      primerCoats: 1,
      topcoatCoats: 2,
      wastePct: 5,
      entries: [
        {
          id: makeEntryId('pnt'),
          mark,
          label: label.name,
          inputMode: 'direct_area',
          length: 0,
          widthOrHeight: 0,
          deductionArea: 0,
          directArea: roundedArea,
          count: 1,
        },
      ],
    };
    return { tradeId: 'painting', title, mark, inputs, notes };
  }

  if (work.tradeId === 'masonry') {
    const wallHeightM = Math.max(0.5, (label.heightMm ?? 2700) / 1000);
    const effectiveLength = label.linked
      ? Math.round(lengthM * 100) / 100
      : Math.round((estimateQty / wallHeightM) * 100) / 100;
    const chbSize: MasonryInputs['chbSize'] = label.workKey === 'chb_100' ? '4' : '6';
    const wallType =
      label.workKey === 'chb_200'
        ? 'firewall'
        : label.workKey === 'chb_100'
          ? 'interior_partition'
          : 'exterior_wall';

    const inputs: MasonryInputs = {
      length: effectiveLength,
      height: wallHeightM,
      count: 1,
      openingsArea: 0,
      chbSize,
      includeRebar: true,
      rebarSpacing: 0.6,
      plasterSides: label.plasterSides ?? 2,
      plasterThicknessMm: 16,
      wastePct: 5,
      entries: [
        {
          id: makeEntryId('wall'),
          mark,
          wallType,
          length: effectiveLength,
          height: wallHeightM,
          openingsArea: 0,
          count: 1,
        },
      ],
    };
    return { tradeId: 'masonry', title, mark, inputs, notes };
  }

  if (work.tradeId === 'concrete') {
    const thickM = Math.max(0.05, (label.slabThicknessMm ?? 125) / 1000);
    const vol = Math.round(roundedArea * thickM * 1000) / 1000;
    const inputs: ConcreteInputs = {
      shape: 'direct',
      length: 0,
      width: 0,
      thickness: thickM,
      diameter: 0,
      directVolume: vol,
      count: 1,
      mixClass: 'A',
      useReadyMix: false,
      wastePct: 5,
      entries: [
        {
          id: makeEntryId('slab'),
          mark,
          elementType: 'direct',
          length: 0,
          width: 0,
          thickness: thickM,
          diameter: 0,
          directVolume: vol,
          count: 1,
        },
      ],
    };
    return {
      tradeId: 'concrete',
      title,
      mark,
      inputs,
      notes: `${notes} · ${roundedArea} m² × ${Math.round(thickM * 1000)}mm slab`,
    };
  }

  if (work.tradeId === 'formworks') {
    const inputs: FormworksInputs = {
      elementType: 'direct_area',
      width: 0,
      depth: 0,
      lengthOrHeight: 0,
      directArea: roundedArea,
      count: 1,
      plywoodType: 'phenolic_12',
      reuses: 2,
      wastePct: 5,
      entries: [
        {
          id: makeEntryId('fw'),
          mark,
          elementType: 'direct_area',
          width: 0,
          depth: 0,
          lengthOrHeight: 0,
          directArea: roundedArea,
          count: 1,
        },
      ],
    };
    return { tradeId: 'formworks', title, mark, inputs, notes };
  }

  if (work.tradeId === 'roofing') {
    const side = Math.round(Math.sqrt(roundedArea) * 1000) / 1000;
    const inputs: RoofingInputs = {
      planLength: side,
      planWidth: side,
      pitchDeg: 18,
      roofStyle: 'single_slope',
      sheetProfile: 'rib_type',
      effectiveWidthM: 1.0,
      includeInsulation: true,
      includePurlins: true,
      purlinSpacingM: 0.75,
      wastePct: 5,
      entries: [
        {
          id: makeEntryId('rf'),
          mark,
          roofStyle: 'single_slope',
          planLength: side,
          planWidth: side,
          pitchDeg: 18,
        },
      ],
    };
    return { tradeId: 'roofing', title, mark, inputs, notes };
  }

  return null;
}

/**
 * Collects unique existing structure marks (C1, F1, B1, W1...) across the Project BOQ
 * so Count pins on a plan can sync member quantities cleanly.
 */
export function listSyncableBoqMarks(project: ProjectEstimate): {
  mark: string;
  occurrences: number;
  trades: string[];
}[] {
  const map = new Map<string, { occurrences: number; trades: Set<string> }>();
  const record = (rawMark: string | undefined, tradeId: TradeId) => {
    const m = rawMark?.trim().toUpperCase();
    if (!m) return;
    const prev = map.get(m) ?? { occurrences: 0, trades: new Set<string>() };
    prev.occurrences++;
    prev.trades.add(tradeId);
    map.set(m, prev);
  };

  for (const item of project.items) {
    // Roofing entries do not carry a member `count` field
    if (item.tradeId === 'roofing') continue;
    const inp = item.inputs as { entries?: { mark?: string }[] };
    if (Array.isArray(inp.entries) && inp.entries.length > 0) {
      for (const e of inp.entries) record(e.mark, item.tradeId);
    } else if (item.structureMark) {
      record(item.structureMark, item.tradeId);
    }
  }

  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([mark, info]) => ({
      mark,
      occurrences: info.occurrences,
      trades: Array.from(info.trades),
    }));
}

/**
 * Updates `count` (or `memberCount` for Rebar) across every BOQ item whose schedule row matches `targetMark`.
 */
export function syncPlanCountToBoqItems(
  items: EstimateLineItem[],
  targetMark: string,
  newCount: number
): { items: EstimateLineItem[]; updatedEntries: number } {
  const target = targetMark.trim().toUpperCase();
  const safeCount = Math.max(1, Math.round(newCount));
  let updatedEntries = 0;

  const nextItems = items.map((item) => {
    const clone = structuredClone(item);
    const inp = clone.inputs as unknown as Record<string, unknown>;
    let touched = false;

    if (Array.isArray(inp.entries)) {
      for (const entry of inp.entries as Record<string, unknown>[]) {
        if (String(entry.mark ?? '').trim().toUpperCase() === target) {
          let entryUpdated = false;
          if (clone.tradeId === 'rebar') {
            if (
              entry.mode === 'column_beam' ||
              entry.mode === 'slab_mesh' ||
              entry.mode === 'wall_footing'
            ) {
              entry.memberCount = safeCount;
              entryUpdated = true;
            } else if (entry.mode === 'direct_bar') {
              entry.cutCount = safeCount;
              entryUpdated = true;
            }
          } else if (typeof entry.count === 'number') {
            entry.count = safeCount;
            entryUpdated = true;
          }
          if (entryUpdated) {
            updatedEntries++;
            touched = true;
          }
        }
      }
    } else if (String(clone.structureMark ?? '').trim().toUpperCase() === target) {
      if (clone.tradeId === 'rebar' && typeof inp.memberCount === 'number') {
        inp.memberCount = safeCount;
        updatedEntries++;
        touched = true;
      } else if (typeof inp.count === 'number') {
        inp.count = safeCount;
        updatedEntries++;
        touched = true;
      }
    }

    return touched ? clone : item;
  });

  return { items: nextItems, updatedEntries };
}

function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportPlanTakeoffCsv(project: ProjectEstimate, state: PlanTakeoffState): void {
  const docMap = new Map(state.documents.map((d) => [d.id, d.name]));
  const evals = state.labels.map((l) => evaluatePlanLabel(l, state));

  const rows: (string | number)[][] = [
    [
      'Label',
      'Mark',
      'Feeds Work',
      'Floor',
      'Tool',
      'Shapes',
      'Pages',
      'Measured',
      'Measured Unit',
      'Height (mm)',
      'Estimate Qty',
      'Unit',
      'Source',
    ],
  ];

  const sheets = resolvePlanSheets(state);
  for (const ev of evals) {
    const pages = Array.from(
      new Set(
        ev.label.shapes.map(
          (s) => resolveSheetDisplayPosition(sheets, s.planId, s.page).shortLabel
        )
      )
    ).join(', ');
    rows.push([
      ev.label.name,
      ev.label.mark ?? '',
      ev.work.label,
      ev.label.floor,
      ev.work.tool.toUpperCase(),
      ev.label.shapes.length,
      pages,
      ev.measuredUnit === 'pcs' ? ev.measuredValue : Number(ev.measuredValue.toFixed(2)),
      ev.measuredUnit,
      ev.work.usesHeight ? ev.label.heightMm ?? 2700 : '',
      ev.estimateUnit === 'pcs' ? ev.estimateQty : Number(ev.estimateQty.toFixed(2)),
      ev.estimateUnit,
      ev.label.linked ? 'Linked to Plan' : 'Manual Override',
    ]);
  }

  rows.push([]);
  rows.push(['Label', 'Shape #', 'Plan File', 'Page', 'Kind', 'Measurement', 'Unit', 'Review']);
  for (const ev of evals) {
    ev.shapes.forEach((sh, idx) => {
      rows.push([
        ev.label.name,
        idx + 1,
        docMap.get(sh.shape.planId) ?? '(missing plan)',
        resolveSheetDisplayPosition(sheets, sh.shape.planId, sh.shape.page).shortLabel,
        sh.kindLabel,
        sh.quantity === null
          ? ''
          : sh.unit === 'pcs'
            ? sh.quantity
            : Number(sh.quantity.toFixed(2)),
        sh.unit,
        sh.issue,
      ]);
    });
  }

  const csv = '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = project.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 48) || 'project';
  a.href = url;
  a.download = `${slug}-plan-takeoff.csv`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
