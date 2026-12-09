import * as pdfjsLib from 'pdfjs-dist';
import type { SnapSegment } from '../engine/planSnap';
import type { PlanPoint } from '../types/estimator';

type Mat6 = [number, number, number, number, number, number];

// PDF.js v5 DrawOPS compact path encoding (verified against pdfjs-dist/build/pdf.mjs)
const DRAW_MOVE_TO = 0;
const DRAW_LINE_TO = 1;
const DRAW_CURVE_TO = 2;
const DRAW_QUAD_TO = 3;
const DRAW_CLOSE_PATH = 4;

const MAX_EXTRACTED_SEGMENTS = 12000;
const MIN_SEGMENT_LEN_PT = 2.5; // filters out tiny text-outline strokes and micro-hatch dots

function mulMatrix(m1: Mat6, m2: Mat6): Mat6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMat(m: Mat6, x: number, y: number): PlanPoint {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/**
 * Extracts clean CAD vector line segments from a PDF.js page in exact 1× viewport SVG coordinates.
 * Enables true AutoCAD-style Endpoint, Midpoint, Intersection & Perpendicular OSNAP directly on CAD PDFs!
 */
export async function extractPdfPageSnapSegments(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNum: number
): Promise<SnapSegment[]> {
  const page = await pdfDoc.getPage(pageNum);
  const vp1 = page.getViewport({ scale: 1 });
  const baseTransform: Mat6 = [
    vp1.transform[0],
    vp1.transform[1],
    vp1.transform[2],
    vp1.transform[3],
    vp1.transform[4],
    vp1.transform[5],
  ];

  const opList = await page.getOperatorList();
  const OPS = pdfjsLib.OPS;

  const stack: Mat6[] = [];
  let ctm: Mat6 = [...baseTransform];

  const rawSegments: { a: PlanPoint; b: PlanPoint; len: number }[] = [];
  const seenKeys = new Set<string>();

  const pushSeg = (ax: number, ay: number, bx: number, by: number) => {
    const a = applyMat(ctm, ax, ay);
    const b = applyMat(ctm, bx, by);
    if (
      !Number.isFinite(a[0]) ||
      !Number.isFinite(a[1]) ||
      !Number.isFinite(b[0]) ||
      !Number.isFinite(b[1])
    ) {
      return;
    }
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < MIN_SEGMENT_LEN_PT) return;

    // Skip segments wildly outside the page bounds
    const pad = 20;
    if (
      Math.max(a[0], b[0]) < -pad ||
      Math.min(a[0], b[0]) > vp1.width + pad ||
      Math.max(a[1], b[1]) < -pad ||
      Math.min(a[1], b[1]) > vp1.height + pad
    ) {
      return;
    }

    // Deduplicate overlapping identical strokes (common in CAD double-plotted layers)
    const k1 = `${Math.round(a[0] * 2)},${Math.round(a[1] * 2)}`;
    const k2 = `${Math.round(b[0] * 2)},${Math.round(b[1] * 2)}`;
    const key = k1 <= k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);

    rawSegments.push({ a, b, len });
  };

  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  let hasSubpath = false;

  const parseDrawOpsArray = (arr: ArrayLike<number>) => {
    let i = 0;
    const n = arr.length;
    while (i < n) {
      const cmd = arr[i++];
      if (cmd === DRAW_MOVE_TO) {
        curX = arr[i++];
        curY = arr[i++];
        startX = curX;
        startY = curY;
        hasSubpath = true;
      } else if (cmd === DRAW_LINE_TO) {
        const nx = arr[i++];
        const ny = arr[i++];
        if (hasSubpath) pushSeg(curX, curY, nx, ny);
        curX = nx;
        curY = ny;
      } else if (cmd === DRAW_CURVE_TO) {
        // Approximate cubic bezier by chord or skip curved arcs (still preserves corner endpoint)
        i += 4;
        curX = arr[i++];
        curY = arr[i++];
      } else if (cmd === DRAW_QUAD_TO) {
        i += 2;
        curX = arr[i++];
        curY = arr[i++];
      } else if (cmd === DRAW_CLOSE_PATH) {
        if (hasSubpath) pushSeg(curX, curY, startX, startY);
        curX = startX;
        curY = startY;
      } else {
        break;
      }
    }
  };

  const fnArray = opList.fnArray;
  const argsArray = opList.argsArray;

  for (let idx = 0; idx < fnArray.length; idx++) {
    const fn = fnArray[idx];
    const args = argsArray[idx];

    if (fn === OPS.save) {
      stack.push([...ctm]);
    } else if (fn === OPS.restore) {
      ctm = stack.pop() ?? [...baseTransform];
    } else if (fn === OPS.transform && Array.isArray(args) && args.length === 6) {
      ctm = mulMatrix(ctm, args as Mat6);
    } else if (fn === OPS.constructPath && Array.isArray(args)) {
      // PDF.js v5 format: args = [paintOp, [Float32Array], minMax]
      const paintOp = args[0];
      if (paintOp === OPS.clip || paintOp === OPS.eoClip || paintOp === OPS.endPath) {
        continue;
      }
      const data = args[1];
      if (Array.isArray(data) && data[0] && typeof data[0].length === 'number') {
        hasSubpath = false;
        parseDrawOpsArray(data[0] as ArrayLike<number>);
      } else if (Array.isArray(args[0]) && Array.isArray(args[1])) {
        // Legacy PDF.js v3/v4 constructPath fallback: [subOps[], coords[]]
        const subOps = args[0] as number[];
        const coords = args[1] as number[];
        let ci = 0;
        hasSubpath = false;
        for (const sop of subOps) {
          if (sop === OPS.moveTo) {
            curX = coords[ci++];
            curY = coords[ci++];
            startX = curX;
            startY = curY;
            hasSubpath = true;
          } else if (sop === OPS.lineTo) {
            const nx = coords[ci++];
            const ny = coords[ci++];
            if (hasSubpath) pushSeg(curX, curY, nx, ny);
            curX = nx;
            curY = ny;
          } else if (sop === OPS.rectangle) {
            const rx = coords[ci++];
            const ry = coords[ci++];
            const rw = coords[ci++];
            const rh = coords[ci++];
            pushSeg(rx, ry, rx + rw, ry);
            pushSeg(rx + rw, ry, rx + rw, ry + rh);
            pushSeg(rx + rw, ry + rh, rx, ry + rh);
            pushSeg(rx, ry + rh, rx, ry);
          } else if (sop === OPS.curveTo) {
            ci += 4;
            curX = coords[ci++];
            curY = coords[ci++];
          } else if (sop === OPS.curveTo2 || sop === OPS.curveTo3) {
            ci += 2;
            curX = coords[ci++];
            curY = coords[ci++];
          } else if (sop === OPS.closePath) {
            if (hasSubpath) pushSeg(curX, curY, startX, startY);
            curX = startX;
            curY = startY;
          }
        }
      }
    } else if (fn === OPS.moveTo && Array.isArray(args)) {
      curX = args[0];
      curY = args[1];
      startX = curX;
      startY = curY;
      hasSubpath = true;
    } else if (fn === OPS.lineTo && Array.isArray(args)) {
      const nx = args[0];
      const ny = args[1];
      if (hasSubpath) pushSeg(curX, curY, nx, ny);
      curX = nx;
      curY = ny;
    } else if (fn === OPS.rectangle && Array.isArray(args)) {
      const [rx, ry, rw, rh] = args as [number, number, number, number];
      pushSeg(rx, ry, rx + rw, ry);
      pushSeg(rx + rw, ry, rx + rw, ry + rh);
      pushSeg(rx + rw, ry + rh, rx, ry + rh);
      pushSeg(rx, ry + rh, rx, ry);
    } else if (fn === OPS.closePath) {
      if (hasSubpath) pushSeg(curX, curY, startX, startY);
      curX = startX;
      curY = startY;
    }
  }

  // If a very dense sheet exceeds MAX_EXTRACTED_SEGMENTS, retain longest structural/wall segments first
  const kept =
    rawSegments.length > MAX_EXTRACTED_SEGMENTS
      ? rawSegments.sort((a, b) => b.len - a.len).slice(0, MAX_EXTRACTED_SEGMENTS)
      : rawSegments;

  return kept.map((s) => ({ a: s.a, b: s.b, source: 'pdf' }));
}
