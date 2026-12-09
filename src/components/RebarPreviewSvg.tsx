import React from 'react';
import {
  calcSlabRebarDetailing,
  calcStirrupsPerMember,
  calcWallFootingRebarDetailing,
  getResolvedStirrupZones,
} from '../engine/rebarDetailing';
import type { RebarEntry } from '../types/estimator';

interface RebarPreviewSvgProps {
  entry: RebarEntry;
}

/**
 * Generates normalized stirrup positions (0..1 along 1 clear span) for visual elevation preview.
 */
function computeNormalizedTiePositions(e: RebarEntry): number[] {
  const spans = Math.max(1, Math.round(e.clearSpansPerMember ?? 1));
  const spanLenMm = Math.max(100, ((e.memberLength || 3.2) * 1000) / spans);

  if (e.stirrupPattern !== 'zoned') {
    const sMm = Math.max(50, (e.stirrupSpacing || 0.15) * 1000);
    const pts: number[] = [];
    for (let x = 0; x <= spanLenMm + 1; x += sMm) {
      pts.push(Math.min(1, x / spanLenMm));
      if (pts.length > 80) break;
    }
    return pts;
  }

  const zones = getResolvedStirrupZones(e);
  const rest = Math.max(25, e.stirrupRestSpacingMm ?? 200);
  const bothEnds = e.stirrupBothEnds !== false;

  const mmPts: number[] = [];

  if (zones.length === 0) {
    for (let x = 0; x <= spanLenMm + 1 && mmPts.length < 80; x += rest) {
      mmPts.push(x);
    }
  } else if (bothEnds) {
    const half = spanLenMm / 2;
    let p = 0;
    const leftPts: number[] = [];
    let stopped = false;

    for (const z of zones) {
      for (let i = 0; i < z.count; i++) {
        if (p + z.spacingMm <= half + 1) {
          p += z.spacingMm;
          leftPts.push(p);
        } else {
          stopped = true;
          break;
        }
      }
      if (stopped) break;
    }

    if (leftPts.length === 0) {
      mmPts.push(half);
    } else {
      mmPts.push(...leftPts);
      for (const lp of leftPts) {
        const rp = spanLenMm - lp;
        if (Math.abs(rp - lp) > 1) mmPts.push(rp);
      }
      const rem = Math.max(0, spanLenMm - 2 * p);
      if (rem > 1) {
        const spaces = Math.ceil(rem / rest - 1e-6);
        const step = rem / spaces;
        for (let k = 1; k < spaces && mmPts.length < 80; k++) {
          mmPts.push(p + k * step);
        }
      }
    }
  } else {
    const maxP = Math.max(0, spanLenMm - Math.min(50, zones[0]?.spacingMm ?? 50));
    let curr = 0;
    for (const z of zones) {
      let stopped = false;
      for (let i = 0; i < z.count; i++) {
        if (curr + z.spacingMm <= maxP + 1) {
          curr += z.spacingMm;
          mmPts.push(curr);
        } else {
          stopped = true;
          break;
        }
      }
      if (stopped) break;
    }
    while (curr + rest <= maxP + 1 && mmPts.length < 80) {
      curr += rest;
      mmPts.push(curr);
    }
  }

  return mmPts
    .sort((a, b) => a - b)
    .map((x) => Math.max(0, Math.min(1, x / spanLenMm)));
}

/**
 * Distributes main rebar dots evenly around the inner corners/sides of the closed tie.
 */
function computeMainBarDots(
  barCount: number,
  x: number,
  y: number,
  w: number,
  h: number
): { cx: number; cy: number }[] {
  const n = Math.max(4, Math.min(16, Math.round(barCount)));
  const inset = 5;
  const x0 = x + inset;
  const x1 = x + w - inset;
  const y0 = y + inset;
  const y1 = y + h - inset;

  const pts: { cx: number; cy: number }[] = [
    { cx: x0, cy: y0 },
    { cx: x1, cy: y0 },
    { cx: x0, cy: y1 },
    { cx: x1, cy: y1 },
  ];

  let extra = n - 4;
  if (extra <= 0) return pts;

  const topBotPairs = Math.min(Math.ceil(extra / 2), h > w * 1.15 ? 1 : 2);
  for (let i = 1; i <= topBotPairs && extra > 0; i++) {
    const frac = i / (topBotPairs + 1);
    const cx = x0 + frac * (x1 - x0);
    pts.push({ cx, cy: y0 });
    extra -= 1;
    if (extra > 0) {
      pts.push({ cx, cy: y1 });
      extra -= 1;
    }
  }

  const sidePairs = Math.ceil(extra / 2);
  for (let i = 1; i <= sidePairs && extra > 0; i++) {
    const frac = i / (sidePairs + 1);
    const cy = y0 + frac * (y1 - y0);
    pts.push({ cx: x0, cy });
    extra -= 1;
    if (extra > 0) {
      pts.push({ cx: x1, cy });
      extra -= 1;
    }
  }

  return pts;
}

export const RebarPreviewSvg: React.FC<RebarPreviewSvgProps> = ({ entry }) => {
  const coverMm = entry.clearCoverMm ?? 40;
  const grossW =
    entry.grossWidth ?? Math.round((entry.coreWidth + (2 * coverMm) / 1000) * 1000) / 1000;
  const grossD =
    entry.grossDepth ?? Math.round((entry.coreDepth + (2 * coverMm) / 1000) * 1000) / 1000;

  const maxBoxW = 74;
  const maxBoxH = 66;
  const scale = Math.min(maxBoxW / Math.max(0.15, grossW), maxBoxH / Math.max(0.15, grossD));
  const rectW = Math.max(28, grossW * scale);
  const rectH = Math.max(28, grossD * scale);
  const ox = (108 - rectW) / 2;
  const oy = (84 - rectH) / 2;
  const covPx = Math.max(5, Math.min(12, (coverMm / 1000) * scale));
  const tieX = ox + covPx;
  const tieY = oy + covPx;
  const tieW = Math.max(14, rectW - 2 * covPx);
  const tieH = Math.max(14, rectH - 2 * covPx);

  const dots = computeMainBarDots(entry.mainBarCount, tieX, tieY, tieW, tieH);
  const tiePositions = computeNormalizedTiePositions(entry);
  const stats = calcStirrupsPerMember(entry);
  const spans = Math.max(1, Math.round(entry.clearSpansPerMember ?? 1));
  const clearSpanM = Math.round(((entry.memberLength || 3.2) / spans) * 100) / 100;

  return (
    <div className="grid grid-cols-1 gap-2.5 rounded-xl bg-white p-3 ring-1 ring-black/[0.06] sm:grid-cols-12">
      {/* Cross-Section SVG */}
      <div className="flex items-center gap-2.5 sm:col-span-5">
        <svg viewBox="0 0 108 92" className="h-20 w-24 shrink-0" aria-label="Section preview">
          {/* Concrete gross outline */}
          <rect
            x={ox}
            y={oy}
            width={rectW}
            height={rectH}
            rx={3}
            fill="#F5F5F7"
            stroke="#AEAEB2"
            strokeWidth={1.2}
          />
          {/* Closed seismic tie */}
          <rect
            x={tieX}
            y={tieY}
            width={tieW}
            height={tieH}
            rx={3.5}
            fill="none"
            stroke="#D95D08"
            strokeWidth={1.8}
          />
          {/* 135° seismic hook legs at top-right corner */}
          <path
            d={`M ${tieX + tieW - 2} ${tieY + 2} l -7 7 M ${tieX + tieW - 5} ${tieY + 1} l -6 6`}
            stroke="#D95D08"
            strokeWidth={1.3}
            strokeLinecap="round"
          />
          {/* Main bars */}
          {dots.map((d, i) => (
            <circle key={i} cx={d.cx} cy={d.cy} r={2.6} fill="#0071E3" />
          ))}
          {/* Gross dimension label */}
          <text
            x={54}
            y={89}
            textAnchor="middle"
            className="fill-[#6E6E73] text-[8px] font-mono"
          >
            {Math.round(grossW * 1000)}×{Math.round(grossD * 1000)}mm (cov {coverMm})
          </text>
        </svg>
        <div className="min-w-0 text-[10.5px] leading-snug text-[#6E6E73]">
          <div className="font-semibold text-[#1D1D1F]">{entry.mark} Section</div>
          <div className="font-mono-num text-[#0071E3]">
            {entry.mainBarCount}–Ø{entry.barSizeMm}mm main
          </div>
          <div className="font-mono-num text-[#D95D08]">
            Ø{entry.stirrupSizeMm}mm tie ({Math.round(entry.coreWidth * 1000)}×
            {Math.round(entry.coreDepth * 1000)})
          </div>
          <div className="text-[#86868B]">135° seismic hooks</div>
        </div>
      </div>

      {/* Elevation Stirrup Spacing Preview SVG */}
      <div className="flex flex-col justify-center border-t border-black/[0.06] pt-2.5 sm:col-span-7 sm:border-l sm:border-t-0 sm:pl-3.5 sm:pt-0">
        <div className="mb-1 flex items-center justify-between text-[10.5px]">
          <span className="font-semibold text-[#1D1D1F]">
            Stirrup Elevation ({clearSpanM}m clear span{spans > 1 ? ` × ${spans}` : ''})
          </span>
          <span className="font-mono-num font-semibold text-[#0071E3]">
            {stats.perSpan} ties/span
          </span>
        </div>
        <svg viewBox="0 0 240 44" className="h-11 w-full" aria-label="Stirrup spacing elevation">
          <rect
            x={6}
            y={7}
            width={228}
            height={24}
            rx={3}
            fill="#F5F5F7"
            stroke="#AEAEB2"
            strokeWidth={1}
          />
          <line x1={6} y1={11} x2={234} y2={11} stroke="#0071E3" strokeWidth={1.6} />
          <line x1={6} y1={27} x2={234} y2={27} stroke="#0071E3" strokeWidth={1.6} />
          {tiePositions.map((frac, idx) => {
            const x = 8 + frac * 224;
            return (
              <line
                key={idx}
                x1={x}
                y1={9}
                x2={x}
                y2={29}
                stroke="#D95D08"
                strokeWidth={1.25}
              />
            );
          })}
          <text x={120} y={41} textAnchor="middle" className="fill-[#6E6E73] text-[8px] font-mono">
            {stats.shortNotation}
          </text>
        </svg>
      </div>
    </div>
  );
};

/**
 * Plan-view SVG preview for Isolated Pad Footing (2-way bottom or top+bottom mat).
 */
export const FootingRebarPreviewSvg: React.FC<RebarPreviewSvgProps> = ({ entry }) => {
  const L = Math.max(0.3, entry.length || 1.4);
  const W = Math.max(0.3, entry.width || 1.4);
  const sX = Math.max(0.05, entry.spacingX || 0.15);
  const sY = Math.max(0.05, entry.spacingY || 0.15);
  const barsAlongW = Math.floor(L / sX) + 1;
  const barsAlongL = Math.floor(W / sY) + 1;
  const layers = entry.layers === 2 ? 2 : 1;

  const maxBox = 64;
  const scale = Math.min(maxBox / L, maxBox / W);
  const rectW = Math.max(30, L * scale);
  const rectH = Math.max(30, W * scale);
  const ox = (108 - rectW) / 2;
  const oy = (84 - rectH) / 2;
  const pad = 5;
  const vCount = Math.min(8, Math.max(3, barsAlongW));
  const hCount = Math.min(8, Math.max(3, barsAlongL));

  return (
    <div className="grid grid-cols-1 gap-2.5 rounded-xl bg-white p-3 ring-1 ring-black/[0.06] sm:grid-cols-12">
      <div className="flex items-center gap-2.5 sm:col-span-5">
        <svg viewBox="0 0 108 92" className="h-20 w-24 shrink-0" aria-label="Isolated footing mat preview">
          <rect
            x={ox}
            y={oy}
            width={rectW}
            height={rectH}
            rx={3}
            fill="#F5F5F7"
            stroke="#8E8E93"
            strokeWidth={1.3}
          />
          {Array.from({ length: vCount }).map((_, i) => {
            const x = ox + pad + (i / Math.max(1, vCount - 1)) * (rectW - 2 * pad);
            return (
              <line
                key={`v-${i}`}
                x1={x}
                y1={oy + pad}
                x2={x}
                y2={oy + rectH - pad}
                stroke="#0071E3"
                strokeWidth={1.25}
              />
            );
          })}
          {Array.from({ length: hCount }).map((_, i) => {
            const y = oy + pad + (i / Math.max(1, hCount - 1)) * (rectH - 2 * pad);
            return (
              <line
                key={`h-${i}`}
                x1={ox + pad}
                y1={y}
                x2={ox + rectW - pad}
                y2={y}
                stroke="#D95D08"
                strokeWidth={1.1}
                strokeOpacity={0.85}
              />
            );
          })}
          {/* Center column pedestal footprint */}
          <rect
            x={ox + rectW / 2 - 7}
            y={oy + rectH / 2 - 7}
            width={14}
            height={14}
            rx={1.5}
            fill="#FFFFFF"
            fillOpacity={0.9}
            stroke="#515154"
            strokeWidth={1}
          />
          <text x={54} y={89} textAnchor="middle" className="fill-[#6E6E73] text-[7.5px] font-mono">
            {L}×{W}m bar grid
          </text>
        </svg>
        <div className="min-w-0 text-[10.5px] leading-snug text-[#6E6E73]">
          <div className="font-semibold text-[#1D1D1F]">{entry.mark || 'F1'} Pad Mat</div>
          <div className="font-mono-num text-[#0071E3]">
            {barsAlongL}×{L}m + {barsAlongW}×{W}m
          </div>
          <div className="font-mono-num text-[#D95D08]">
            Ø{entry.barSizeMm}mm @ {Math.round(sX * 1000)}×{Math.round(sY * 1000)}mm
          </div>
          <div className="text-[#86868B]">{layers === 2 ? 'Top & Bot Mats' : 'Bottom Mat (90° hooks)'}</div>
        </div>
      </div>

      <div className="flex flex-col justify-center gap-1 border-t border-black/[0.06] pt-2 text-[11px] sm:col-span-7 sm:border-l sm:border-t-0 sm:pl-3.5 sm:pt-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[10px] font-semibold text-[#005CC5] ring-1 ring-[#0071E3]/25">
            Isolated Footing · 2-Way Mat
          </span>
          <span className="font-mono-num text-[10.5px] font-semibold text-[#1D1D1F]">
            {(barsAlongL + barsAlongW) * layers} bars/ftg
          </span>
        </div>
        <p className="text-[11px] leading-snug text-[#515154]">
          Orthogonal bottom grid under column pedestal. NSCP Table 420.6.1.3.1 requires <strong>75 mm</strong> clear concrete cover against earth (deduct 150 mm from gross pad L &amp; W for net bar cut lengths).
        </p>
      </div>
    </div>
  );
};

/**
 * Cross-section + continuous strip plan SVG preview for Continuous Wall Footing (WF1).
 */
export const WallFootingRebarPreviewSvg: React.FC<RebarPreviewSvgProps> = ({ entry }) => {
  const det = calcWallFootingRebarDetailing(entry);
  const dotCount = Math.min(7, Math.max(2, det.longBarsPerLayer));
  const layers = det.layers;

  return (
    <div className="grid grid-cols-1 gap-2.5 rounded-xl bg-white p-3 ring-1 ring-black/[0.06] sm:grid-cols-12">
      {/* Cross-Section SVG */}
      <div className="flex items-center gap-2.5 sm:col-span-5">
        <svg viewBox="0 0 112 92" className="h-20 w-24 shrink-0" aria-label="Wall footing cross-section">
          {/* CHB wall stem resting on strip footing */}
          <rect
            x={44}
            y={8}
            width={24}
            height={36}
            fill="#E5E5EA"
            stroke="#8E8E93"
            strokeWidth={1.1}
          />
          {/* Wall vertical dowel */}
          <path
            d="M 56 12 L 56 64 L 68 64"
            fill="none"
            stroke="#8E8E93"
            strokeWidth={1.1}
            strokeDasharray="2.5 2"
          />
          {/* Continuous strip footing concrete base */}
          <rect
            x={14}
            y={44}
            width={84}
            height={32}
            rx={2.5}
            fill="#F5F5F7"
            stroke="#6E6E73"
            strokeWidth={1.3}
          />
          {/* Bottom transverse bar */}
          <line x1={23} y1={66} x2={89} y2={66} stroke="#D95D08" strokeWidth={2} strokeLinecap="round" />
          {/* Bottom longitudinal bar dots */}
          {Array.from({ length: dotCount }).map((_, i) => {
            const cx = 26 + (i / Math.max(1, dotCount - 1)) * 60;
            return <circle key={`b-${i}`} cx={cx} cy={63} r={2.6} fill="#0071E3" />;
          })}
          {/* Optional top layer */}
          {layers === 2 && (
            <>
              <line x1={23} y1={52} x2={89} y2={52} stroke="#D95D08" strokeWidth={1.7} strokeLinecap="round" />
              {Array.from({ length: dotCount }).map((_, i) => {
                const cx = 26 + (i / Math.max(1, dotCount - 1)) * 60;
                return <circle key={`t-${i}`} cx={cx} cy={55} r={2.3} fill="#0071E3" />;
              })}
            </>
          )}
          <text x={56} y={88} textAnchor="middle" className="fill-[#6E6E73] text-[7.5px] font-mono">
            W={Math.round(det.footingWidthM * 1000)}mm (cov {det.clearCoverMm})
          </text>
        </svg>

        <div className="min-w-0 text-[10.5px] leading-snug text-[#6E6E73]">
          <div className="font-semibold text-[#1D1D1F]">{entry.mark || 'WF1'} Section</div>
          <div className="font-mono-num text-[#0071E3]">
            {det.longBarsPerLayer}–Ø{det.longBarSizeMm}mm cont.{layers === 2 ? ' ×2' : ''}
          </div>
          <div className="font-mono-num text-[#D95D08]">
            Ø{det.transBarSizeMm}mm @ {Math.round(det.transSpacingM * 1000)}mm O.C.
          </div>
          <div className="text-[#86868B]">Trans. cut: {det.transverseCutLengthM}m</div>
        </div>
      </div>

      {/* Continuous Strip Plan View SVG */}
      <div className="flex flex-col justify-center border-t border-black/[0.06] pt-2.5 sm:col-span-7 sm:border-l sm:border-t-0 sm:pl-3.5 sm:pt-0">
        <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px]">
          <span className="font-semibold text-[#1D1D1F]">
            Continuous Strip Plan ({det.continuousLengthM}m run)
          </span>
          <span className="font-mono-num font-semibold text-[#0071E3]">
            {det.transverseCountPerLayer * layers} trans. pcs
          </span>
        </div>
        <svg viewBox="0 0 240 44" className="h-11 w-full" aria-label="Wall footing strip plan">
          <rect
            x={6}
            y={7}
            width={228}
            height={24}
            rx={3}
            fill="#F5F5F7"
            stroke="#AEAEB2"
            strokeWidth={1}
          />
          {/* Continuous longitudinal bars */}
          {Array.from({ length: Math.min(5, dotCount) }).map((_, i, arr) => {
            const y = 11 + (i / Math.max(1, arr.length - 1)) * 16;
            return (
              <line key={`l-${i}`} x1={8} y1={y} x2={232} y2={y} stroke="#0071E3" strokeWidth={1.3} />
            );
          })}
          {/* Spaced transverse bars */}
          {Array.from({ length: 17 }).map((_, i) => {
            const x = 12 + (i / 16) * 216;
            return (
              <line key={`tr-${i}`} x1={x} y1={9} x2={x} y2={29} stroke="#D95D08" strokeWidth={1.2} />
            );
          })}
          <text x={120} y={41} textAnchor="middle" className="fill-[#6E6E73] text-[8px] font-mono">
            {det.longBarsPerLayer}–Ø{det.longBarSizeMm}mm continuous × {det.continuousLengthM}m · Ø{det.transBarSizeMm}mm @ {Math.round(det.transSpacingM * 1000)}mm O.C.
          </text>
        </svg>
      </div>
    </div>
  );
};

/**
 * Plan-view SVG diagram for Concrete Slabs showing:
 *  - NSCP 2015 One-Way vs Two-Way classification (L_long / L_short)
 *  - Scaled slab panel rectangle (Length horizontal, Width vertical)
 *  - Load-transfer arrows (short-span only for One-Way; bidirectional for Two-Way)
 *  - Shaded top negative-moment cut strips (L/4 or L/3) along beam supports when Cut Top Bars is active
 */
export const SlabRebarPreviewSvg: React.FC<RebarPreviewSvgProps> = ({ entry }) => {
  const det = calcSlabRebarDetailing(entry);
  const cls = det.classification;
  const isOneWay = cls.behavior === 'one_way';
  const isCutTop = det.detailing === 'cut_top_bars';

  const L = Math.max(0.5, entry.length || 1);
  const W = Math.max(0.5, entry.width || 1);
  const maxBoxW = 112;
  const maxBoxH = 68;
  const scale = Math.min(maxBoxW / L, maxBoxH / W);
  const rectW = Math.max(36, L * scale);
  const rectH = Math.max(24, W * scale);
  const ox = (140 - rectW) / 2;
  const oy = (86 - rectH) / 2;
  const cx = ox + rectW / 2;
  const cy = oy + rectH / 2;

  const shortIsVertical = cls.shortAxis === 'width'; // Width is plotted vertically, Length horizontally
  const cutFrac = det.cutoffRatio;
  const stripH = Math.max(5, rectH * cutFrac);
  const stripW = Math.max(6, rectW * cutFrac);

  const badgeCls = isOneWay
    ? 'bg-[#FFF4EB] text-[#B85000] ring-[#D95D08]/25'
    : 'bg-[#EEF5FF] text-[#005CC5] ring-[#0071E3]/25';

  return (
    <div className="grid grid-cols-1 gap-3 rounded-xl bg-white p-3 ring-1 ring-black/[0.06] sm:grid-cols-12">
      {/* Plan View SVG */}
      <div className="flex items-center justify-center sm:col-span-5">
        <svg viewBox="0 0 140 94" className="h-[84px] w-[140px] shrink-0" aria-label="Slab plan preview">
          {/* Base slab concrete */}
          <rect
            x={ox}
            y={oy}
            width={rectW}
            height={rectH}
            rx={2.5}
            fill="#F5F5F7"
            stroke="#8E8E93"
            strokeWidth={1.3}
          />

          {/* Top negative-moment support strips when PH Cut Top Bars is active */}
          {isCutTop && (
            <>
              {(shortIsVertical || !isOneWay) && (
                <>
                  <rect
                    x={ox + 0.8}
                    y={oy + 0.8}
                    width={rectW - 1.6}
                    height={Math.min(stripH, rectH / 2 - 1)}
                    fill="#D95D08"
                    fillOpacity={0.14}
                  />
                  <rect
                    x={ox + 0.8}
                    y={oy + rectH - Math.min(stripH, rectH / 2 - 1) - 0.8}
                    width={rectW - 1.6}
                    height={Math.min(stripH, rectH / 2 - 1)}
                    fill="#D95D08"
                    fillOpacity={0.14}
                  />
                </>
              )}
              {(!shortIsVertical || !isOneWay) && (
                <>
                  <rect
                    x={ox + 0.8}
                    y={oy + 0.8}
                    width={Math.min(stripW, rectW / 2 - 1)}
                    height={rectH - 1.6}
                    fill="#D95D08"
                    fillOpacity={0.14}
                  />
                  <rect
                    x={ox + rectW - Math.min(stripW, rectW / 2 - 1) - 0.8}
                    y={oy + 0.8}
                    width={Math.min(stripW, rectW / 2 - 1)}
                    height={rectH - 1.6}
                    fill="#D95D08"
                    fillOpacity={0.14}
                  />
                </>
              )}
            </>
          )}

          {/* Load transfer / main reinforcement arrows */}
          {/* Vertical span arrow (along W) */}
          {(shortIsVertical || !isOneWay) && (
            <g stroke="#0071E3" strokeWidth={1.6} strokeLinecap="round">
              <line x1={cx} y1={oy + 6} x2={cx} y2={oy + rectH - 6} />
              <path d={`M ${cx - 3.5} ${oy + 10} L ${cx} ${oy + 6} L ${cx + 3.5} ${oy + 10}`} fill="none" />
              <path
                d={`M ${cx - 3.5} ${oy + rectH - 10} L ${cx} ${oy + rectH - 6} L ${cx + 3.5} ${oy + rectH - 10}`}
                fill="none"
              />
            </g>
          )}

          {/* Horizontal span arrow (along L) */}
          {(!shortIsVertical || !isOneWay) && (
            <g stroke="#0071E3" strokeWidth={1.6} strokeLinecap="round">
              <line x1={ox + 6} y1={cy} x2={ox + rectW - 6} y2={cy} />
              <path d={`M ${ox + 10} ${cy - 3.5} L ${ox + 6} ${cy} L ${ox + 10} ${cy + 3.5}`} fill="none" />
              <path
                d={`M ${ox + rectW - 10} ${cy - 3.5} L ${ox + rectW - 6} ${cy} L ${ox + rectW - 10} ${cy + 3.5}`}
                fill="none"
              />
            </g>
          )}

          {/* Dashed temperature bar line for One-Way */}
          {isOneWay &&
            (shortIsVertical ? (
              <line
                x1={ox + 6}
                y1={cy}
                x2={ox + rectW - 6}
                y2={cy}
                stroke="#86868B"
                strokeWidth={1.1}
                strokeDasharray="3 2.5"
              />
            ) : (
              <line
                x1={cx}
                y1={oy + 6}
                x2={cx}
                y2={oy + rectH - 6}
                stroke="#86868B"
                strokeWidth={1.1}
                strokeDasharray="3 2.5"
              />
            ))}

          {/* Dimension labels */}
          <text x={cx} y={oy + rectH + 9} textAnchor="middle" className="fill-[#6E6E73] text-[7.5px] font-mono">
            L = {entry.length}m
          </text>
          <text
            x={ox - 4}
            y={cy + 2.5}
            textAnchor="end"
            className="fill-[#6E6E73] text-[7.5px] font-mono"
          >
            {entry.width}m
          </text>
        </svg>
      </div>

      {/* Classification & Detailing Summary */}
      <div className="flex flex-col justify-center gap-1.5 border-t border-black/[0.06] pt-2.5 text-[11px] sm:col-span-7 sm:border-l sm:border-t-0 sm:pl-3.5 sm:pt-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${badgeCls}`}
          >
            {cls.label}
          </span>
          <span className="font-mono-num text-[10.5px] font-semibold text-[#1D1D1F]">
            L/S = {cls.aspectRatio.toFixed(2)}
          </span>
          <span className="font-mono-num text-[10px] text-[#86868B]">
            (m = {cls.mRatio.toFixed(2)})
          </span>
          {cls.isOverridden && (
            <span className="rounded-full bg-[#F2F2F7] px-1.5 py-0.5 text-[9.5px] font-medium text-[#6E6E73]">
              Manual override
            </span>
          )}
        </div>
        <p className="text-[11px] leading-snug text-[#515154]">{cls.summary}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono-num text-[10.5px]">
          <span className="font-semibold text-[#0071E3]">
            Main (Short {cls.shortSpanM}m): Ø{det.mainBarSizeMm}mm @ {det.shortSpacingM}m
          </span>
          <span className="text-[#6E6E73]">
            {isOneWay ? 'Temp' : 'Long'} ({cls.longSpanM}m): Ø{det.secondaryBarSizeMm}mm @{' '}
            {det.longSpacingM}m
          </span>
          {isCutTop && (
            <span className="font-semibold text-[#D95D08]">
              Top Cut: {det.cutoffRatio === 0.33 ? 'L/3' : 'L/4'} ({isOneWay ? '2 edges' : '4 edges'})
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
