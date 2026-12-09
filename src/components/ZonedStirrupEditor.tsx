import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Plus, X } from 'lucide-react';
import {
  calcClosedTieGeometry,
  calcStirrupsPerMember,
  checkRebarEntryNscpCompliance,
  formatStirrupNotation,
  getResolvedStirrupZones,
  parseStirrupNotation,
} from '../engine/rebarDetailing';
import type { RebarEntry, StirrupZone } from '../types/estimator';
import { APPLE_REDUCED_TRANSITION, APPLE_SPRING_SNAPPY } from '../utils/applePhysics';

interface ZonedStirrupEditorProps {
  row: RebarEntry;
  onPatch: (patch: Partial<RebarEntry>) => void;
}

const PRESETS: { label: string; zones: StirrupZone[]; rest: number }[] = [
  {
    label: '1@50, 3@100, 5@150, rest@200',
    zones: [
      { count: 1, spacingMm: 50 },
      { count: 3, spacingMm: 100 },
      { count: 5, spacingMm: 150 },
    ],
    rest: 200,
  },
  {
    label: 'SMF Col: 1@50, 5@100, rest@150',
    zones: [
      { count: 1, spacingMm: 50 },
      { count: 5, spacingMm: 100 },
    ],
    rest: 150,
  },
  {
    label: '4-Zone: 1@50, 4@75, 4@100, 4@150, rest@200',
    zones: [
      { count: 1, spacingMm: 50 },
      { count: 4, spacingMm: 75 },
      { count: 4, spacingMm: 100 },
      { count: 4, spacingMm: 150 },
    ],
    rest: 200,
  },
];

export const ZonedStirrupEditor: React.FC<ZonedStirrupEditorProps> = ({
  row,
  onPatch,
}) => {
  const prefersReduced = useReducedMotion();
  const zones = getResolvedStirrupZones(row);
  const restMm = row.stirrupRestSpacingMm ?? 200;
  const canonicalNotation = formatStirrupNotation(zones, restMm);

  const [shorthand, setShorthand] = useState(canonicalNotation);
  const [parseError, setParseError] = useState(false);
  const [isEditingShorthand, setIsEditingShorthand] = useState(false);

  useEffect(() => {
    if (!isEditingShorthand) {
      setShorthand(canonicalNotation);
      setParseError(false);
    }
  }, [canonicalNotation, isEditingShorthand]);

  const applyZones = (nextZones: StirrupZone[], nextRest = restMm) => {
    onPatch({
      stirrupPattern: 'zoned',
      stirrupZones: nextZones,
      stirrupRestSpacingMm: nextRest,
    });
  };

  const handleShorthandChange = (val: string) => {
    setShorthand(val);
    const parsed = parseStirrupNotation(val);
    if (parsed) {
      setParseError(false);
      onPatch({
        stirrupPattern: 'zoned',
        stirrupZones: parsed.zones,
        stirrupRestSpacingMm: parsed.restSpacingMm,
      });
    } else {
      setParseError(val.trim().length > 0);
    }
  };

  const updateZone = (idx: number, patch: Partial<StirrupZone>) => {
    const next = zones.map((z, i) => (i === idx ? { ...z, ...patch } : z));
    applyZones(next);
  };

  const removeZone = (idx: number) => {
    applyZones(zones.filter((_, i) => i !== idx));
  };

  const addZone = () => {
    const lastSpace = zones[zones.length - 1]?.spacingMm ?? 50;
    const nextSpace = Math.min(restMm, lastSpace + 50);
    applyZones([...zones, { count: 4, spacingMm: nextSpace }]);
  };

  const sStats = calcStirrupsPerMember(row);
  const tieGeom = calcClosedTieGeometry(row.coreWidth, row.coreDepth, row.stirrupSizeMm, true);
  const nscpChecks = checkRebarEntryNscpCompliance(row);

  return (
    <div className="space-y-3 rounded-xl bg-white p-3.5 ring-1 ring-black/[0.06]">
      {/* Header + Quick Templates */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="apple-caption text-[10.5px] font-semibold uppercase text-[#0071E3]">
          Manual Stirrup Schedule (Any Number of Zones)
        </span>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((pr) => (
            <button
              key={pr.label}
              type="button"
              onClick={() => applyZones(pr.zones, pr.rest)}
              className="btn-press rounded-full bg-[#F2F2F7] px-2.5 py-0.5 font-mono-num text-[10px] font-medium text-[#515154] hover:bg-[#EEF5FF] hover:text-[#0071E3]"
            >
              {pr.label}
            </button>
          ))}
        </div>
      </div>

      {/* Direct Plan Shorthand Input */}
      <label className="flex flex-col gap-1">
        <span className="text-[11px] font-medium text-[#6E6E73]">
          Type directly from plan (e.g.{' '}
          <code className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 font-mono-num text-[10px] text-[#1D1D1F]">
            1@50, 4@75, 5@100, 3@150, rest@200
          </code>{' '}
          or{' '}
          <code className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 font-mono-num text-[10px] text-[#1D1D1F]">
            2-50, 6-100, rest 200
          </code>
          )
        </span>
        <input
          type="text"
          value={shorthand}
          onFocus={() => setIsEditingShorthand(true)}
          onChange={(e) => handleShorthandChange(e.target.value)}
          onBlur={() => {
            setIsEditingShorthand(false);
            setShorthand(canonicalNotation);
            setParseError(false);
          }}
          placeholder="1@50, 3@100, 5@150, rest@200"
          className={`apple-input w-full rounded-xl px-3 py-2 font-mono-num text-xs font-semibold text-[#0071E3] ${parseError ? '!border-[#D95D08] !shadow-[0_0_0_3px_rgba(217,93,8,0.16)]' : ''
            }`}
        />
      </label>

      {/* Dynamic Editable Zone Pills */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="apple-caption text-[10px] font-semibold uppercase text-[#86868B]">
            End Zones ({zones.length}) — Count @ Spacing (mm)
          </span>
          <button
            type="button"
            onClick={addZone}
            className="btn-press inline-flex items-center gap-1 rounded-full bg-[#EEF5FF] px-2.5 py-1 text-[11px] font-semibold text-[#0071E3] hover:bg-[#DCEBFF]"
          >
            <Plus className="h-3 w-3" />
            Add Zone
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <AnimatePresence initial={false}>
            {zones.map((z, idx) => (
              <motion.div
                key={`zone-${idx}`}
                initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
                className="inline-flex items-center gap-1 rounded-xl bg-[#F5F5F7] px-2 py-1 ring-1 ring-black/[0.06]"
              >
                <span className="text-[10px] font-semibold text-[#86868B]">Z{idx + 1}</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={z.count}
                  onChange={(e) =>
                    updateZone(idx, { count: Math.max(1, parseInt(e.target.value, 10) || 1) })
                  }
                  className="apple-input w-11 rounded-lg px-1.5 py-0.5 text-center font-mono-num text-xs font-semibold"
                  title="Number of spaces / ties in this zone"
                />
                <span className="font-mono-num text-xs font-bold text-[#86868B]">@</span>
                <input
                  type="number"
                  min={25}
                  step={5}
                  value={z.spacingMm}
                  onChange={(e) =>
                    updateZone(idx, {
                      spacingMm: Math.max(25, parseInt(e.target.value, 10) || 50),
                    })
                  }
                  className="apple-input w-14 rounded-lg px-1.5 py-0.5 text-center font-mono-num text-xs font-semibold"
                  title="Spacing in mm"
                />
                <span className="text-[10px] text-[#86868B]">mm</span>
                <button
                  type="button"
                  onClick={() => removeZone(idx)}
                  className="btn-press ml-0.5 rounded-full p-0.5 text-[#86868B] hover:bg-[#FF3B30]/10 hover:text-[#D70015]"
                  title="Remove zone"
                >
                  <X className="h-3 w-3" />
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
          {zones.length === 0 && (
            <span className="text-[11px] italic text-[#86868B]">
              No end zones — using Rest O.C. uniformly across span. Click &quot;Add Zone&quot; to add confinement zones.
            </span>
          )}
        </div>
      </div>

      {/* Rest O.C., Spans & Symmetric Toggle */}
      <div className="grid grid-cols-3 gap-2.5 pt-0.5">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-[#6E6E73]">Rest (Mid) O.C.</span>
          <div className="relative flex items-center">
            <input
              type="number"
              min={25}
              step={10}
              value={restMm}
              onChange={(e) =>
                onPatch({
                  stirrupRestSpacingMm: Math.max(25, parseInt(e.target.value, 10) || 200),
                })
              }
              className="apple-input w-full rounded-xl px-2.5 py-1.5 pr-9 font-mono-num text-xs font-medium"
            />
            <span className="pointer-events-none absolute right-2.5 text-[10px] text-[#86868B]">
              mm
            </span>
          </div>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-[#6E6E73]">Clear Spans / Flrs</span>
          <div className="relative flex items-center">
            <input
              type="number"
              min={1}
              step={1}
              value={row.clearSpansPerMember ?? 1}
              onChange={(e) =>
                onPatch({
                  clearSpansPerMember: Math.max(1, parseInt(e.target.value, 10) || 1),
                })
              }
              className="apple-input w-full rounded-xl px-2.5 py-1.5 pr-11 font-mono-num text-xs font-medium"
            />
            <span className="pointer-events-none absolute right-2.5 text-[10px] text-[#86868B]">
              spans
            </span>
          </div>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-[#6E6E73]">Apply Zones</span>
          <select
            value={row.stirrupBothEnds === false ? 'one_end' : 'both_ends'}
            onChange={(e) => onPatch({ stirrupBothEnds: e.target.value === 'both_ends' })}
            className="apple-input w-full rounded-xl px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="both_ends">Both Ends (Sym.)</option>
            <option value="one_end">1 End Only</option>
          </select>
        </label>
      </div>

      {/* Live Summary & NSCP Checks */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#EEF5FF] px-3 py-2 font-mono-num text-[11px] text-[#005CC5]">
        <span>{sStats.detailedBreakdown}</span>
        <span className="font-semibold">
          Tie cut: {tieGeom.cutLengthM.toFixed(2)}m (Pin Ø{tieGeom.pinDiameterMm}mm, 2×
          {tieGeom.seismicHookExtMm}mm 135° hooks)
        </span>
      </div>

      {nscpChecks.length > 0 && (
        <div className="space-y-1.5">
          {nscpChecks.map((chk, idx) => (
            <div
              key={idx}
              className={`rounded-xl px-3 py-1.5 text-[10.5px] leading-snug ${chk.severity === 'warn'
                  ? 'bg-[#FFF4EB] text-[#9A3F00] ring-1 ring-[#D95D08]/25'
                  : 'bg-[#F5F5F7] text-[#515154] ring-1 ring-black/[0.05]'
                }`}
            >
              <strong className="font-mono-num">[{chk.section}]</strong> {chk.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
