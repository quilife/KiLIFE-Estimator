import {
  annotationExportFontMultiplier,
  annotationLineWidthMult,
  computeLinearLabelAnchor,
  computePolygonLabelAnchor,
  computeSegmentMeasurements,
  computeShapeLeaderStart,
  evaluatePlanLabel,
  formatPlanMeasurementLabel,
  formatScaleRatio,
  measureLengthM,
  nearestPointOnSegment,
  PLAN_WORKS_BY_KEY,
  resolvePageScale,
  resolvePlanAnnotations,
  resolvePlanSheets,
} from '../engine/planGeometry';
import type { PlanDocument, PlanTakeoffState, ProjectEstimate } from '../types/estimator';
import { formatDateManila } from './formatters';
import type { LoadedPlanAsset } from './planStorage';

interface RenderedAnnotatedPage {
  canvas: HTMLCanvasElement;
  widthPx: number;
  heightPx: number;
  widthPt: number;
  heightPt: number;
}

/**
 * Packs one or more JPEG-encoded canvas pages into a valid standalone PDF 1.4 file in memory.
 */
function buildPdfFromJpegs(
  pages: {
    jpegBytes: Uint8Array;
    widthPx: number;
    heightPx: number;
    widthPt: number;
    heightPt: number;
  }[]
): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let offset = 0;

  const pushStr = (s: string) => {
    const b = enc.encode(s);
    chunks.push(b);
    offset += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    offset += b.length;
  };

  pushStr('%PDF-1.4\n');
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`);
  offsets[1] = offset;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offsets[2] = offset;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>\nendobj\n`);

  pages.forEach((pg, i) => {
    const pId = 3 + i * 3;
    const imId = 4 + i * 3;
    const cId = 5 + i * 3;
    const W = pg.widthPt.toFixed(2);
    const H = pg.heightPt.toFixed(2);
    offsets[pId] = offset;
    pushStr(
      `${pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${imId} 0 R >> >> /Contents ${cId} 0 R >>\nendobj\n`
    );
    offsets[imId] = offset;
    pushStr(
      `${imId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pg.widthPx} /Height ${pg.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(pg.jpegBytes);
    pushStr('\nendstream\nendobj\n');
    const cmd = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    offsets[cId] = offset;
    pushStr(`${cId} 0 obj\n<< /Length ${cmd.length} >>\nstream\n${cmd}\nendstream\nendobj\n`);
  });

  const total = 2 + pages.length * 3;
  const xrefPos = offset;
  pushStr(`xref\n0 ${total + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= total; i++) {
    pushStr(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  }
  pushStr(`trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  const out = new Uint8Array(offset);
  let pos = 0;
  for (const b of chunks) {
    out.set(b, pos);
    pos += b.length;
  }
  return out;
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.92): Uint8Array {
  const url = canvas.toDataURL('image/jpeg', quality);
  const b64 = url.slice(url.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function triggerDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 4 && ctx.measureText(s + '…').width > maxWidth) {
    s = s.slice(0, -1);
  }
  return s + '…';
}

export async function renderAnnotatedPlanPage(
  project: ProjectEstimate,
  state: PlanTakeoffState,
  docMeta: PlanDocument,
  asset: LoadedPlanAsset,
  pageNum: number
): Promise<RenderedAnnotatedPage> {
  let baseW = 1000;
  let baseH = 700;
  let renderScale = 2;

  if (asset.kind === 'pdf') {
    const pg = await asset.pdfDoc.getPage(pageNum);
    const vp1 = pg.getViewport({ scale: 1 });
    baseW = vp1.width;
    baseH = vp1.height;
    renderScale = Math.min(2.4, 2400 / Math.max(baseW, baseH));
  } else {
    baseW = asset.width;
    baseH = asset.height;
    renderScale = Math.min(2.4, 2400 / Math.max(baseW, baseH));
  }

  const vpW = Math.ceil(baseW * renderScale);
  const vpH = Math.ceil(baseH * renderScale);
  const sc = resolvePageScale(state.scales, docMeta.id, pageNum);
  const scaleBasis = state.scaleBasis[`${docMeta.id}:${pageNum}`];
  const hideAll = !!state.ui?.hideAll;

  // Look up user's custom PlanSwift sheet name, folder & canonical sheet position
  const allSheets = resolvePlanSheets(state);
  const sheetIdx = allSheets.findIndex(
    (s) => s.planId === docMeta.id && s.page === pageNum
  );
  const sheetMeta = sheetIdx >= 0 ? allSheets[sheetIdx] : undefined;

  interface LegendEntry {
    color: string;
    tool: 'area' | 'linear' | 'count';
    hasCutouts: boolean;
    mark?: string;
    name: string;
    sub: string;
    qtyPrimary: string;
    qtySecondary?: string;
    shapeCount: number;
    label: PlanTakeoffState['labels'][number];
    shapes: {
      shape: PlanTakeoffState['labels'][number]['shapes'][number];
      validatedQty: number | null;
      issue: string;
    }[];
  }

  const legendItems: LegendEntry[] = [];

  if (!hideAll) {
    for (const label of state.labels) {
      if (label.hidden) continue;
      const ev = evaluatePlanLabel(label, state);
      const work = ev.work;
      const pageEvalShapes = ev.shapes.filter(
        (sh) => sh.shape.planId === docMeta.id && sh.shape.page === pageNum
      );
      if (pageEvalShapes.length === 0) continue;

      let pageQty = 0;
      let hasCutouts = false;
      for (const evSh of pageEvalShapes) {
        if (evSh.quantity === null) continue;
        if (work.tool === 'area' && evSh.shape.neg) hasCutouts = true;
        pageQty += evSh.quantity;
      }
      if (work.tool === 'area') {
        pageQty = Math.max(0, pageQty);
      }

      let qtyPrimary: string;
      let qtySecondary: string | undefined;

      if (work.tool === 'count') {
        qtyPrimary = `${Math.round(pageQty)} pcs`;
      } else if (!sc) {
        qtyPrimary = 'No scale';
      } else if (work.tool === 'area') {
        qtyPrimary = `${pageQty.toFixed(2)} m²`;
        if (work.isSlab) {
          const tMm = label.slabThicknessMm ?? 125;
          qtySecondary = `${((pageQty * tMm) / 1000).toFixed(2)} m³ @ ${tMm}mm`;
        }
      } else {
        qtyPrimary = `${pageQty.toFixed(2)} m`;
        if (work.usesHeight) {
          const hMm = label.heightMm ?? 2700;
          qtySecondary = `${(pageQty * (hMm / 1000)).toFixed(2)} m² (H=${(hMm / 1000).toFixed(2)}m)`;
        }
      }

      legendItems.push({
        color: label.color,
        tool: work.tool,
        hasCutouts,
        mark: label.mark?.trim() || undefined,
        name: label.name,
        sub: `${work.label} · ${label.floor}`,
        qtyPrimary,
        qtySecondary,
        shapeCount:
          work.tool === 'count'
            ? pageEvalShapes.reduce((a, sh) => a + sh.shape.pts.length, 0)
            : pageEvalShapes.length,
        label,
        shapes: pageEvalShapes.map((sh) => ({
          shape: sh.shape,
          validatedQty: sh.quantity,
          issue: sh.issue,
        })),
      });
    }
  }

  const annotations = resolvePlanAnnotations(state.ui?.annotations);
  const annotSizeMult = annotationExportFontMultiplier(annotations.fontSize);
  const lineMult = annotationLineWidthMult(annotations.lineWidth);

  const pageDims =
    sc && !hideAll && annotations.includeReferenceDims
      ? state.dims.filter((d) => d.planId === docMeta.id && d.page === pageNum)
      : [];

  // Scale legend typography cleanly against actual output canvas width so A1/A3/A4 sheets are always razor legible!
  const fBase = Math.max(16, Math.min(28, Math.round(vpW * 0.0115)));
  const fSmall = Math.max(12, Math.round(fBase * 0.78));
  const fTitle = Math.max(18, Math.round(fBase * 1.15));
  const pad = Math.max(20, Math.round(fBase * 1.15));
  const gap = Math.max(12, Math.round(fBase * 0.65));

  const cols = vpW >= 1800 ? 3 : vpW >= 1000 ? 2 : 1;
  const headerBarH = Math.round(fTitle * 2.5);
  const subHeaderH = Math.round(fSmall * 2.0);
  const cardH = Math.round(fBase * 3.15);

  const totalLegendCards = legendItems.length + (pageDims.length > 0 ? 1 : 0);
  const legendRows = Math.ceil(totalLegendCards / cols);
  const bodyH =
    legendRows > 0
      ? subHeaderH + legendRows * cardH + Math.max(0, legendRows - 1) * gap + pad
      : subHeaderH + Math.round(fBase * 1.6) + pad;
  const legendH = annotations.includeLegendOnExport ? headerBarH + bodyH : 0;

  const canvas = document.createElement('canvas');
  canvas.width = vpW;
  canvas.height = vpH + legendH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 1. Draw base PDF page or image
  if (asset.kind === 'pdf') {
    const pg = await asset.pdfDoc.getPage(pageNum);
    const vp = pg.getViewport({ scale: renderScale });
    await pg.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
  } else {
    ctx.drawImage(asset.img, 0, 0, vpW, vpH);
  }

  const fontStack = '-apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif';
  const monoStack = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

  const drawLabelText = (
    txt: string,
    x: number,
    y: number,
    color = '#1D1D1F',
    scaleFactor = 1
  ) => {
    const fontPx = Math.max(10, Math.min(24, Math.round(vpW * 0.0058 * annotSizeMult * scaleFactor)));
    ctx.save();
    ctx.font = `700 ${fontPx}px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (annotations.labelStyle === 'pill') {
      const tw = ctx.measureText(txt).width;
      const px = Math.round(fontPx * 0.36);
      const py = Math.round(fontPx * 0.18);
      const bh = fontPx + py * 2;
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.beginPath();
      ctx.roundRect(x - tw / 2 - px, y - bh / 2, tw + px * 2, bh, Math.round(bh * 0.32));
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.16)';
      ctx.lineWidth = Math.max(0.8, renderScale * 0.45);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillText(txt, x, y);
    } else {
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.96)';
      ctx.lineWidth = Math.max(3, Math.round(fontPx * 0.34));
      ctx.strokeText(txt, x, y);
      ctx.fillStyle = color;
      ctx.fillText(txt, x, y);
    }
    ctx.restore();
  };

  // 2. Draw all visible labels & shapes on the plan
  for (const item of legendItems) {
    const { label, shapes } = item;
    const work = PLAN_WORKS_BY_KEY[label.workKey];
    let pinNo = 0;

    for (const entry of shapes) {
      const sh = entry.shape;
      const pts = sh.pts.map((p) => [p[0] * renderScale, p[1] * renderScale] as [number, number]);
      if (!pts.length) continue;

      if (work.tool === 'count') {
        const r = Math.max(10, Math.round(vpW * 0.008));
        const fp = Math.max(11, Math.round(r * 1.05));
        for (const [x, y] of pts) {
          pinNo++;
          ctx.save();
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fillStyle = label.color;
          ctx.fill();
          ctx.lineWidth = Math.max(2, r * 0.18);
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = `700 ${fp}px ${fontStack}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(pinNo), x, y);
          ctx.restore();
        }
      } else if (work.tool === 'area') {
        ctx.save();
        ctx.beginPath();
        pts.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.globalAlpha = sh.neg ? 0.78 : 0.26;
        ctx.fillStyle = sh.neg ? '#ffffff' : label.color;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.lineWidth = Math.max(1.4, renderScale * 1.8 * lineMult);
        ctx.strokeStyle = label.color;
        if (sh.neg) ctx.setLineDash([7 * renderScale, 4 * renderScale]);
        ctx.stroke();
        ctx.restore();

        if (sc) {
          const anchorPage = computePolygonLabelAnchor(sh.pts);
          const tx = sh.labelPos ? sh.labelPos[0] * renderScale : anchorPage[0] * renderScale;
          const ty = sh.labelPos ? sh.labelPos[1] * renderScale : anchorPage[1] * renderScale;

          if (annotations.showSegmentLengths && sh.pts.length >= 3) {
            const segs = computeSegmentMeasurements(sh.pts, sc, true);
            for (const seg of segs) {
              const customPos = sh.segLabelPos?.[seg.index];
              if (!customPos && seg.rawLen * renderScale < 28) continue;
              const sx = customPos
                ? customPos[0] * renderScale
                : seg.mid[0] * renderScale + seg.normal[0] * 10 * renderScale;
              const sy = customPos
                ? customPos[1] * renderScale
                : seg.mid[1] * renderScale + seg.normal[1] * 10 * renderScale;
              if (customPos) {
                const segAnchor = nearestPointOnSegment(customPos, seg.a, seg.b);
                const lx = segAnchor[0] * renderScale;
                const ly = segAnchor[1] * renderScale;
                if (Math.hypot(lx - sx, ly - sy) > 12 * renderScale) {
                  ctx.save();
                  ctx.beginPath();
                  ctx.moveTo(lx, ly);
                  ctx.lineTo(sx, sy);
                  ctx.strokeStyle = label.color;
                  ctx.globalAlpha = 0.7;
                  ctx.lineWidth = Math.max(1, renderScale * 0.65);
                  ctx.setLineDash([3 * renderScale, 2.5 * renderScale]);
                  ctx.stroke();
                  ctx.restore();
                }
              }
              drawLabelText(`${seg.lengthM.toFixed(annotations.decimals)} m`, sx, sy, '#515154', 0.82);
            }
          }

          if (annotations.showMeasurements) {
            const leaderStart = sh.labelPos
              ? computeShapeLeaderStart(sh.pts, 'area', sh.labelPos)
              : null;
            if (leaderStart) {
              const lx = leaderStart[0] * renderScale;
              const ly = leaderStart[1] * renderScale;
              if (Math.hypot(lx - tx, ly - ty) > 12 * renderScale) {
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(lx, ly);
                ctx.lineTo(tx, ty);
                ctx.strokeStyle = label.color;
                ctx.lineWidth = Math.max(1.2, renderScale * 0.8);
                ctx.setLineDash([4 * renderScale, 3 * renderScale]);
                ctx.stroke();
                ctx.restore();
              }
            }
            if (entry.validatedQty !== null) {
              drawLabelText(
                formatPlanMeasurementLabel({
                  value: entry.validatedQty,
                  unit: 'm²',
                  neg: entry.validatedQty < 0,
                  labelMark: label.mark,
                  labelName: label.name,
                  annotations,
                }),
                tx,
                ty
              );
            } else if (entry.issue) {
              drawLabelText('Check shape', tx, ty, '#D95D08');
            }
          }
        }
      } else {
        ctx.save();
        ctx.beginPath();
        pts.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.lineWidth = Math.max(2.0, renderScale * 2.6 * lineMult);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = label.color;
        ctx.stroke();
        ctx.restore();

        if (sc && entry.validatedQty !== null) {
          const linearInfo = computeLinearLabelAnchor(sh.pts, annotations.linearAnchor);
          const off =
            annotations.linearAnchor === 'centroid'
              ? 12 * renderScale
              : (annotations.showSegmentLengths && sh.pts.length >= 3 ? 15 : 13) * renderScale;
          const tx = sh.labelPos
            ? sh.labelPos[0] * renderScale
            : linearInfo.anchor[0] * renderScale +
              (annotations.linearAnchor === 'centroid' ? 0 : linearInfo.normal[0] * off);
          const ty = sh.labelPos
            ? sh.labelPos[1] * renderScale
            : linearInfo.anchor[1] * renderScale +
              (annotations.linearAnchor === 'centroid' ? -off : linearInfo.normal[1] * off);

          if (annotations.showSegmentLengths && sh.pts.length >= 3) {
            const segs = computeSegmentMeasurements(sh.pts, sc, false);
            for (const seg of segs) {
              const customPos = sh.segLabelPos?.[seg.index];
              if (!customPos && seg.rawLen * renderScale < 22) continue;
              const flip =
                !sh.labelPos &&
                annotations.showMeasurements &&
                linearInfo.segmentIndex === seg.index;
              const sign = flip ? -1 : 1;
              const sx = customPos
                ? customPos[0] * renderScale
                : seg.mid[0] * renderScale + seg.normal[0] * 12 * renderScale * sign;
              const sy = customPos
                ? customPos[1] * renderScale
                : seg.mid[1] * renderScale + seg.normal[1] * 12 * renderScale * sign;
              if (customPos) {
                const segAnchor = nearestPointOnSegment(customPos, seg.a, seg.b);
                const lx = segAnchor[0] * renderScale;
                const ly = segAnchor[1] * renderScale;
                if (Math.hypot(lx - sx, ly - sy) > 12 * renderScale) {
                  ctx.save();
                  ctx.beginPath();
                  ctx.moveTo(lx, ly);
                  ctx.lineTo(sx, sy);
                  ctx.strokeStyle = label.color;
                  ctx.globalAlpha = 0.7;
                  ctx.lineWidth = Math.max(1, renderScale * 0.65);
                  ctx.setLineDash([3 * renderScale, 2.5 * renderScale]);
                  ctx.stroke();
                  ctx.restore();
                }
              }
              drawLabelText(`${seg.lengthM.toFixed(annotations.decimals)} m`, sx, sy, '#515154', 0.82);
            }
          }

          if (annotations.showMeasurements) {
            const leaderStart = sh.labelPos
              ? computeShapeLeaderStart(sh.pts, 'linear', sh.labelPos)
              : null;
            if (leaderStart) {
              const lx = leaderStart[0] * renderScale;
              const ly = leaderStart[1] * renderScale;
              if (Math.hypot(lx - tx, ly - ty) > 12 * renderScale) {
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(lx, ly);
                ctx.lineTo(tx, ty);
                ctx.strokeStyle = label.color;
                ctx.lineWidth = Math.max(1.2, renderScale * 0.8);
                ctx.setLineDash([4 * renderScale, 3 * renderScale]);
                ctx.stroke();
                ctx.restore();
              }
            }
            drawLabelText(
              formatPlanMeasurementLabel({
                value: entry.validatedQty,
                unit: 'm',
                labelMark: label.mark,
                labelName: label.name,
                annotations,
              }),
              tx,
              ty
            );
          }
        }
      }
    }
  }

  // 3. Draw blue reference dimensions
  for (const d of pageDims) {
    if (!sc) break;
    const ax = d.a[0] * renderScale;
    const ay = d.a[1] * renderScale;
    const bx = d.b[0] * renderScale;
    const by = d.b[1] * renderScale;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = '#005CC5';
    ctx.lineWidth = Math.max(1.4, renderScale * 1.4 * lineMult);
    ctx.stroke();
    for (const [x, y] of [
      [ax, ay],
      [bx, by],
    ]) {
      ctx.beginPath();
      ctx.arc(x, y, Math.max(3, renderScale * 2.2), 0, Math.PI * 2);
      ctx.fillStyle = '#005CC5';
      ctx.fill();
    }
    ctx.restore();
    const tx = d.labelPos ? d.labelPos[0] * renderScale : (ax + bx) / 2;
    const ty = d.labelPos ? d.labelPos[1] * renderScale : (ay + by) / 2 - 10 * renderScale;
    drawLabelText(
      `${measureLengthM([d.a, d.b], sc, false).toFixed(annotations.decimals)} m`,
      tx,
      ty,
      '#005CC5'
    );
  }

  if (!annotations.includeLegendOnExport) {
    return {
      canvas,
      widthPx: canvas.width,
      heightPx: canvas.height,
      widthPt: baseW,
      heightPt: baseH,
    };
  }

  // 4. Draw Title Block & Presentation-Grade Takeoff Legend Footer
  const y0 = vpH;
  ctx.save();

  // Light Apple grouped backdrop for legend body
  ctx.fillStyle = '#F5F5F7';
  ctx.fillRect(0, y0, canvas.width, legendH);

  // Crisp top dark obsidian title strip
  ctx.fillStyle = '#1D1D1F';
  ctx.fillRect(0, y0, canvas.width, headerBarH);

  const pageTag =
    sheetIdx >= 0
      ? allSheets.length > 1
        ? `Page ${sheetIdx + 1}/${allSheets.length}`
        : `Page ${sheetIdx + 1}`
      : `Page ${pageNum}/${docMeta.pages}`;
  const sheetDisplayName = sheetMeta
    ? `${sheetMeta.folder ? `[${sheetMeta.folder}] ` : ''}${sheetMeta.name} (${pageTag})`
    : `${docMeta.name} (${pageTag})`;
  const scaleLabel = sc
    ? `Scale ${formatScaleRatio(sc)}${scaleBasis === 'written' || scaleBasis === 'bothAxes' ? ' (Calibrated)' : ' (Nominal)'}`
    : 'No Scale Set';
  const dateStr = formatDateManila(new Date().toISOString());

  // Left: Project + Sheet Name
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${fTitle}px ${fontStack}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const rightMetaTxt = `${scaleLabel}  ·  ${dateStr} (PHT)`;
  ctx.font = `600 ${fSmall}px ${monoStack}`;
  const rightMetaW = ctx.measureText(rightMetaTxt).width;

  ctx.font = `700 ${fTitle}px ${fontStack}`;
  const titleText = truncateText(
    ctx,
    `${project.name || 'KiLIFE V2 Project'}  —  ${sheetDisplayName}`,
    canvas.width - pad * 2 - rightMetaW - 24
  );
  ctx.fillText(titleText, pad, y0 + headerBarH / 2);

  // Right: Scale + Date
  ctx.fillStyle = '#A1A1A6';
  ctx.font = `600 ${fSmall}px ${monoStack}`;
  ctx.textAlign = 'right';
  ctx.fillText(rightMetaTxt, canvas.width - pad, y0 + headerBarH / 2);

  // Legend Section Heading
  const bodyTop = y0 + headerBarH;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#6E6E73';
  ctx.font = `700 ${fSmall}px ${fontStack}`;
  ctx.fillText(
    `TAKEOFF LEGEND  (${legendItems.length} LABEL${legendItems.length === 1 ? '' : 'S'} ON THIS PAGE${pageDims.length > 0 ? `  ·  ${pageDims.length} REF. DIM${pageDims.length === 1 ? '' : 'S'}` : ''})`,
    pad,
    bodyTop + subHeaderH / 2
  );

  // Draw crisp white legend cards with visual tool symbols (Area Swatch / Linear Line / Count Pin)
  const gridTop = bodyTop + subHeaderH;
  const colW = (canvas.width - pad * 2 - gap * (cols - 1)) / cols;
  const swatchSize = Math.round(fBase * 1.15);

  if (totalLegendCards === 0) {
    ctx.fillStyle = '#86868B';
    ctx.font = `500 ${fBase}px ${fontStack}`;
    ctx.fillText(
      hideAll
        ? 'Labels are currently hidden on the plan (toggle Shown to include them in exports).'
        : 'No traced takeoff shapes on this page yet.',
      pad,
      gridTop + fBase * 0.8
    );
  } else {
    const drawLegendCard = (
      idx: number,
      renderContent: (cx: number, cy: number, cw: number, ch: number) => void
    ) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cx = pad + col * (colW + gap);
      const cy = gridTop + row * (cardH + gap);

      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.roundRect(cx, cy, colW, cardH, Math.round(fBase * 0.55));
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.09)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.restore();

      renderContent(cx, cy, colW, cardH);
    };

    legendItems.forEach((it, idx) => {
      drawLegendCard(idx, (cx, cy, cw, ch) => {
        const innerPad = Math.round(fBase * 0.7);
        const symX = cx + innerPad;
        const symCenterY = cy + ch / 2;

        // Distinct visual symbol matching the annotation on the plan!
        ctx.save();
        if (it.tool === 'area') {
          ctx.fillStyle = it.color;
          ctx.globalAlpha = 0.28;
          ctx.beginPath();
          ctx.roundRect(symX, symCenterY - swatchSize / 2, swatchSize, swatchSize, 5);
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = it.color;
          ctx.lineWidth = Math.max(2.5, fBase * 0.14);
          ctx.stroke();
        } else if (it.tool === 'linear') {
          ctx.strokeStyle = it.color;
          ctx.lineWidth = Math.max(4, fBase * 0.24);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(symX + 2, symCenterY + swatchSize * 0.28);
          ctx.lineTo(symX + swatchSize - 2, symCenterY - swatchSize * 0.28);
          ctx.stroke();
        } else {
          const r = swatchSize * 0.52;
          ctx.fillStyle = it.color;
          ctx.beginPath();
          ctx.arc(symX + swatchSize / 2, symCenterY, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `700 ${Math.round(fSmall * 0.85)}px ${fontStack}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('#', symX + swatchSize / 2, symCenterY);
        }
        ctx.restore();

        // Right-aligned primary + secondary quantity
        ctx.save();
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.font = `700 ${fBase}px ${monoStack}`;
        const qtyW = ctx.measureText(it.qtyPrimary).width;
        const secW = it.qtySecondary
          ? (() => {
              ctx.font = `600 ${fSmall}px ${monoStack}`;
              return ctx.measureText(it.qtySecondary).width;
            })()
          : 0;
        const rightBlockW = Math.max(qtyW, secW) + innerPad;

        ctx.fillStyle = '#0071E3';
        ctx.font = `700 ${fBase}px ${monoStack}`;
        ctx.fillText(
          it.qtyPrimary,
          cx + cw - innerPad,
          it.qtySecondary ? cy + ch * 0.36 : cy + ch * 0.5
        );
        if (it.qtySecondary) {
          ctx.fillStyle = '#515154';
          ctx.font = `600 ${Math.round(fSmall * 0.92)}px ${monoStack}`;
          ctx.fillText(it.qtySecondary, cx + cw - innerPad, cy + ch * 0.68);
        }
        ctx.restore();

        // Left text block: [MARK] Name + Sub-caption (work + floor)
        const textX = symX + swatchSize + Math.round(fBase * 0.65);
        const maxTextW = Math.max(40, cw - (textX - cx) - rightBlockW - innerPad);
        const titleLine = it.mark ? `[${it.mark}] ${it.name}` : it.name;
        const subLine = `${it.sub} · ${it.shapeCount} ${it.tool === 'count' ? 'pin' : 'shape'}${it.shapeCount === 1 ? '' : 's'}${it.hasCutouts ? ' (net of cut-out)' : ''}`;

        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#1D1D1F';
        ctx.font = `700 ${fBase}px ${fontStack}`;
        ctx.fillText(truncateText(ctx, titleLine, maxTextW), textX, cy + ch * 0.36);

        ctx.fillStyle = '#6E6E73';
        ctx.font = `500 ${fSmall}px ${fontStack}`;
        ctx.fillText(truncateText(ctx, subLine, maxTextW), textX, cy + ch * 0.68);
        ctx.restore();
      });
    });

    // Optional card for Blue Reference Dimensions if drawn on this page
    if (pageDims.length > 0) {
      drawLegendCard(legendItems.length, (cx, cy, cw, ch) => {
        const innerPad = Math.round(fBase * 0.7);
        const symX = cx + innerPad;
        const symCenterY = cy + ch / 2;

        ctx.save();
        ctx.strokeStyle = '#005CC5';
        ctx.lineWidth = Math.max(2.5, fBase * 0.14);
        ctx.beginPath();
        ctx.moveTo(symX + 2, symCenterY);
        ctx.lineTo(symX + swatchSize - 2, symCenterY);
        ctx.stroke();
        ctx.fillStyle = '#005CC5';
        ctx.beginPath();
        ctx.arc(symX + 2, symCenterY, 3.5, 0, Math.PI * 2);
        ctx.arc(symX + swatchSize - 2, symCenterY, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        const textX = symX + swatchSize + Math.round(fBase * 0.65);
        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#005CC5';
        ctx.font = `700 ${fBase}px ${fontStack}`;
        ctx.fillText('Reference Dimensions', textX, cy + ch * 0.36);
        ctx.fillStyle = '#6E6E73';
        ctx.font = `500 ${fSmall}px ${fontStack}`;
        ctx.fillText('Check measurements only (not in BOQ)', textX, cy + ch * 0.68);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#005CC5';
        ctx.font = `700 ${fBase}px ${monoStack}`;
        ctx.fillText(`${pageDims.length} dim${pageDims.length === 1 ? '' : 's'}`, cx + cw - innerPad, cy + ch * 0.5);
        ctx.restore();
      });
    }
  }

  ctx.restore();

  return {
    canvas,
    widthPx: canvas.width,
    heightPx: canvas.height,
    widthPt: baseW,
    heightPt: baseH + legendH / renderScale,
  };
}

export async function downloadAnnotatedPlanPng(
  project: ProjectEstimate,
  state: PlanTakeoffState,
  docMeta: PlanDocument,
  asset: LoadedPlanAsset,
  pageNum: number
): Promise<void> {
  const rendered = await renderAnnotatedPlanPage(project, state, docMeta, asset, pageNum);
  const blob = await new Promise<Blob | null>((res) => rendered.canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('Could not encode PNG');
  const sheet = resolvePlanSheets(state).find(
    (s) => s.planId === docMeta.id && s.page === pageNum
  );
  const rawName = sheet?.name || `${docMeta.name.replace(/\.(pdf|png|jpe?g|webp)$/i, '')}-p${pageNum}`;
  const stem = rawName.replace(/[^\w-]+/g, '-').replace(/-+/g, '-').slice(0, 56) || 'plan';
  triggerDownload(`${stem}-annotated.png`, blob);
}

export async function downloadAnnotatedSheetsPdf(
  project: ProjectEstimate,
  state: PlanTakeoffState,
  entries: { docMeta: PlanDocument; asset: LoadedPlanAsset; pageNum: number }[],
  filenameStem: string
): Promise<void> {
  if (entries.length === 0) return;
  const pages: {
    jpegBytes: Uint8Array;
    widthPx: number;
    heightPx: number;
    widthPt: number;
    heightPt: number;
  }[] = [];
  for (const entry of entries) {
    const rendered = await renderAnnotatedPlanPage(
      project,
      state,
      entry.docMeta,
      entry.asset,
      entry.pageNum
    );
    pages.push({
      jpegBytes: canvasToJpegBytes(rendered.canvas, 0.92),
      widthPx: rendered.widthPx,
      heightPx: rendered.heightPx,
      widthPt: rendered.widthPt,
      heightPt: rendered.heightPt,
    });
  }
  const pdfBytes = buildPdfFromJpegs(pages);
  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });
  const stem =
    filenameStem
      .replace(/\.(pdf|png|jpe?g|webp)$/i, '')
      .replace(/[^\w-]+/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 48) || 'plan';
  const suffix = entries.length > 1 ? 'traced-pages' : `p${entries[0].pageNum}`;
  triggerDownload(`${stem}-${suffix}-annotated.pdf`, blob);
}

export async function downloadAnnotatedPlanPdf(
  project: ProjectEstimate,
  state: PlanTakeoffState,
  docMeta: PlanDocument,
  asset: LoadedPlanAsset,
  pageNums: number[]
): Promise<void> {
  await downloadAnnotatedSheetsPdf(
    project,
    state,
    pageNums.map((pageNum) => ({ docMeta, asset, pageNum })),
    docMeta.name
  );
}
