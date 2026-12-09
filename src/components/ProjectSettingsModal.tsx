import React, { useEffect, useRef, useState } from 'react';
import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import {
  Check,
  Download,
  FolderOpen,
  FolderPlus,
  Route,
  Save,
  House,
  Trash2,
  X,
} from 'lucide-react';
import { REGION_PRESETS } from '../data/phPriceBook';
import type { PriceItem, ProjectEstimate, RegionPreset } from '../types/estimator';
import {
  APPLE_REDUCED_TRANSITION,
  APPLE_SPRING_DEFAULT,
  APPLE_SPRING_MOMENTUM,
  projectMomentum,
  rubberband,
  VelocityTracker,
} from '../utils/applePhysics';
import { formatDateManila } from '../utils/formatters';
import {
  exportWorkspaceBundleFile,
  formatBytesReadable,
  parseAndRestoreBundleText,
  type ImportedBundleResult,
} from '../utils/projectBundle';
import { AppleSwitch } from './ApplePrimitives';

interface ProjectSettingsModalProps {
  open: boolean;
  onClose: () => void;
  projects: ProjectEstimate[];
  activeProject: ProjectEstimate;
  priceBook: PriceItem[];
  onSelectProject: (id: string) => void;
  onCreateProject: () => void;
  onLoadSampleProject: () => void;
  onLoadSampleRoadProject?: () => void;
  onDeleteProject: (id: string) => void;
  onUpdateProject: (patch: Partial<ProjectEstimate>) => void;
  onSaveActiveWorkFile: () => Promise<void> | void;
  onImportBundle: (result: ImportedBundleResult) => void;
  onNotify: (msg: string) => void;
}

export const ProjectSettingsModal: React.FC<ProjectSettingsModalProps> = ({
  open,
  onClose,
  projects,
  activeProject,
  priceBook,
  onSelectProject,
  onCreateProject,
  onLoadSampleProject,
  onLoadSampleRoadProject,
  onDeleteProject,
  onUpdateProject,
  onSaveActiveWorkFile,
  onImportBundle,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const prefersReduced = useReducedMotion();
  const [includePlanPdfs, setIncludePlanPdfs] = useState(true);
  const [exportingBusy, setExportingBusy] = useState(false);

  // Direct manipulation motion value for 1:1 interruptible drag-to-dismiss
  const dragY = useMotionValue(0);
  const backdropFade = useTransform(dragY, [0, 320], [1, 0.15]);

  const activeAnimRef = useRef<ReturnType<typeof animate> | null>(null);
  const dragStartPointerY = useRef<number>(0);
  const dragStartSheetY = useRef<number>(0);
  const isDraggingRef = useRef<boolean>(false);
  const velocityTracker = useRef(new VelocityTracker());

  useEffect(() => {
    if (open) {
      activeAnimRef.current?.stop();
      dragY.set(0);
    }
  }, [open, dragY]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (prefersReduced) return;
    // Ignore pointer downs on buttons inside header
    if ((e.target as HTMLElement).closest('button')) return;

    // Interrupt any in-flight spring immediately from live presentation value
    activeAnimRef.current?.stop();
    e.currentTarget.setPointerCapture(e.pointerId);
    isDraggingRef.current = true;
    dragStartPointerY.current = e.clientY;
    dragStartSheetY.current = dragY.get();
    velocityTracker.current.reset(dragStartSheetY.current);
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    const rawDelta = e.clientY - dragStartPointerY.current;
    const rawY = dragStartSheetY.current + rawDelta;
    // Rubber-band smoothly when pulled upward past the resting top edge
    const nextY = rawY < 0 ? rubberband(rawY, 260, 0.48) : rawY;
    dragY.set(nextY);
    velocityTracker.current.addSample(nextY);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const currentY = dragY.get();
    const releaseVelocity = velocityTracker.current.getVelocity();
    // Apple momentum projection: decide target from projected resting position + velocity direction
    const projectedY = currentY + projectMomentum(releaseVelocity, 0.994);
    const shouldDismiss =
      (releaseVelocity > 480 && currentY > 24) ||
      (projectedY > 150 && releaseVelocity >= -120);

    if (shouldDismiss) {
      // Hand off release velocity seamlessly downward while triggering symmetric exit
      const targetExitY = Math.max(currentY + 140, currentY + Math.min(360, Math.max(0, releaseVelocity * 0.18)));
      activeAnimRef.current = animate(dragY, targetExitY, {
        ...APPLE_SPRING_DEFAULT,
        velocity: releaseVelocity,
      });
      onClose();
    } else {
      // Hand off release velocity into a momentum spring back to rest
      activeAnimRef.current = animate(dragY, 0, {
        ...(Math.abs(releaseVelocity) > 220 ? APPLE_SPRING_MOMENTUM : APPLE_SPRING_DEFAULT),
        velocity: releaseVelocity,
      });
    }
  };

  const regionKeys = Object.keys(REGION_PRESETS) as RegionPreset[];

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const restored = await parseAndRestoreBundleText(text);
      if (restored) {
        onImportBundle(restored);
        onClose();
      } else {
        onNotify('Invalid .kilife.json or backup JSON format');
      }
    } catch {
      onNotify('Could not read work file / JSON backup');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Project Settings and Workspace Manager"
          className="no-print fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-5"
        >
          {/* Dimming Scrim — dynamically linked to sheet drag position */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            style={{ opacity: backdropFade }}
            onClick={onClose}
            className="fixed inset-0 bg-black/35 backdrop-blur-[4px]"
          />

          {/* Symmetric Enter/Exit Presentation Layer */}
          <motion.div
            initial={
              prefersReduced
                ? { opacity: 0 }
                : { opacity: 0, y: 44, scale: 0.985 }
            }
            animate={
              prefersReduced
                ? { opacity: 1 }
                : { opacity: 1, y: 0, scale: 1 }
            }
            exit={
              prefersReduced
                ? { opacity: 0 }
                : { opacity: 0, y: 44, scale: 0.985 }
            }
            transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_DEFAULT}
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 w-full max-w-2xl"
          >
            {/* Independent 1:1 Direct Manipulation Layer (never fights enter/exit y) */}
            <motion.div
              style={{ y: dragY }}
              className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-[24px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.28),0_0_0_1px_rgba(0,0,0,0.06)] sm:rounded-[24px]"
            >
              {/* Drag Handle + Header (1:1 Pointer Capture Target) */}
              <div
                onPointerDown={handleHeaderPointerDown}
                onPointerMove={handleHeaderPointerMove}
                onPointerUp={finishDrag}
                onPointerCancel={finishDrag}
                className="cursor-grab select-none border-b border-black/[0.06] bg-white/95 px-5 pb-4 pt-2.5 active:cursor-grabbing"
                style={{ touchAction: 'none' }}
              >
                {/* iOS Sheet Grabber */}
                <div className="mx-auto mb-3 h-[5px] w-10 rounded-full bg-black/[0.14]" />

                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="apple-title text-[18px] font-semibold text-[#1D1D1F]">
                      Projects &amp; Workspace
                    </h3>
                    <p className="mt-0.5 text-xs text-[#6E6E73]">
                      Configure active project parameters, Philippine wage region, or switch saved estimates.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close project settings"
                    className="btn-press flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[#6E6E73] hover:bg-black/[0.1] hover:text-[#1D1D1F]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Scrollable Settings Body */}
              <div className="space-y-6 overflow-y-auto p-5">
                {/* Active Project Grouped Inset Section */}
                <section className="space-y-2.5">
                  <h4 className="apple-caption px-1 text-[11px] font-semibold text-[#6E6E73]">
                    Active Project Details
                  </h4>
                  <div className="rounded-2xl bg-[#F5F5F7] p-4 ring-1 ring-black/[0.04]">
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                      <label className="flex flex-col gap-1 sm:col-span-2">
                        <span className="text-xs font-medium text-[#1D1D1F]">Project Title</span>
                        <input
                          type="text"
                          value={activeProject.name}
                          onChange={(e) => onUpdateProject({ name: e.target.value })}
                          className="apple-input rounded-xl px-3.5 py-2 text-sm font-medium"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-[#1D1D1F]">Client / Owner</span>
                        <input
                          type="text"
                          value={activeProject.client}
                          placeholder="Optional"
                          onChange={(e) => onUpdateProject({ client: e.target.value })}
                          className="apple-input rounded-xl px-3.5 py-2 text-sm"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-[#1D1D1F]">Site Location</span>
                        <input
                          type="text"
                          value={activeProject.location}
                          onChange={(e) => onUpdateProject({ location: e.target.value })}
                          className="apple-input rounded-xl px-3.5 py-2 text-sm"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-[#1D1D1F]">
                          Philippine Wage Region
                        </span>
                        <select
                          value={activeProject.region}
                          onChange={(e) => {
                            const region = e.target.value as RegionPreset;
                            const preset = REGION_PRESETS[region];
                            onUpdateProject({
                              region,
                              laborRegionMultiplier:
                                region === 'Custom'
                                  ? activeProject.laborRegionMultiplier
                                  : preset.multiplier,
                            });
                          }}
                          className="apple-input rounded-xl px-3 py-2 text-sm"
                        >
                          {regionKeys.map((k) => (
                            <option key={k} value={k}>
                              {REGION_PRESETS[k].label} ({REGION_PRESETS[k].multiplier.toFixed(2)}×)
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-medium text-[#1D1D1F]">Labor Factor</span>
                          <input
                            type="number"
                            min={0.5}
                            max={2}
                            step={0.02}
                            value={activeProject.laborRegionMultiplier}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value);
                              if (Number.isFinite(val) && val > 0) {
                                onUpdateProject({ region: 'Custom', laborRegionMultiplier: val });
                              }
                            }}
                            className="apple-input rounded-xl px-3 py-2 font-mono-num text-sm"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-medium text-[#1D1D1F]">
                            Floor / Paved Area (m²)
                          </span>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={activeProject.floorAreaSqm}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value);
                              onUpdateProject({
                                floorAreaSqm: Number.isFinite(val) && val >= 0 ? val : 0,
                              });
                            }}
                            className="apple-input rounded-xl px-3 py-2 font-mono-num text-sm"
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                </section>

                {/* Saved Local Projects List */}
                <section className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <h4 className="apple-caption text-[11px] font-semibold text-[#6E6E73]">
                      Saved Local Projects ({projects.length})
                    </h4>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onLoadSampleProject();
                          onClose();
                        }}
                        className="btn-press inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold border border-black/10 bg-white text-[#1D1D1F] hover:bg-black/[0.03]"
                      >
                        <House className="h-3.5 w-3.5" />
                        Add Sample House
                      </button>
                      {onLoadSampleRoadProject && (
                        <button
                          type="button"
                          onClick={() => {
                            onLoadSampleRoadProject();
                            onClose();
                          }}
                          className="btn-press inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold border border-black/10 bg-white text-[#1D1D1F] hover:bg-black/[0.03]"
                        >
                          <Route className="h-3.5 w-3.5" />
                          Add Sample Road
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onCreateProject();
                          onClose();
                        }}
                        className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#0062C4]"
                      >
                        <FolderPlus className="h-3.5 w-3.5" />
                        New Project
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-black/[0.06] overflow-hidden rounded-2xl bg-[#F5F5F7] ring-1 ring-black/[0.05]">
                    {projects.map((p) => {
                      const isCurrent = p.id === activeProject.id;
                      return (
                        <div
                          key={p.id}
                          className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors ${isCurrent ? 'bg-[#EEF5FF]/85' : 'bg-white/75 hover:bg-white'
                            }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectProject(p.id);
                              onClose();
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[13px] font-semibold text-[#1D1D1F]">
                                {p.name}
                              </span>
                              {isCurrent && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#0071E3] px-2 py-0.5 text-[10px] font-semibold text-white">
                                  <Check className="h-2.5 w-2.5" />
                                  Active
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#6E6E73]">
                              {p.items.length} item{p.items.length === 1 ? '' : 's'} ·{' '}
                              {p.mode === 'dpwh' ? 'DPWH DUPA' : 'Private'} · {p.region} · Updated{' '}
                              {formatDateManila(p.updatedAt)}
                            </div>
                          </button>
                          {projects.length > 1 && (
                            <button
                              type="button"
                              onClick={() => onDeleteProject(p.id)}
                              className="btn-press rounded-full p-2 text-[#86868B] hover:bg-[#FF3B30]/10 hover:text-[#D70015]"
                              title="Delete project (can be undone)"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Portable Self-Contained Work File (.kilife.json — 100% Local, Zero Cloud) */}
                <section className="space-y-3 rounded-2xl bg-[#F5F5F7] p-4 ring-1 ring-black/[0.04]">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#1D1D1F]">
                        Portable Work File (.kilife.json) · 100% Local (No Cloud)
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#6E6E73]">
                        Save your project, BOQ, prices, calibrated scales, tracings, and uploaded PDFs into one file on your PC to resume anytime on any browser.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] font-medium text-[#515154]">
                      <span>Embed PDFs</span>
                      <AppleSwitch
                        checked={includePlanPdfs}
                        onChange={setIncludePlanPdfs}
                        ariaLabel="Include uploaded plan PDFs in export"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,.kilife.json,application/json"
                      className="hidden"
                      onChange={handleImportFile}
                    />
                    <button
                      type="button"
                      disabled={exportingBusy}
                      onClick={async () => {
                        setExportingBusy(true);
                        try {
                          await onSaveActiveWorkFile();
                        } finally {
                          setExportingBusy(false);
                        }
                      }}
                      className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#0062C4] disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {exportingBusy ? 'Packaging…' : 'Save Active Project (w/ PDFs)'}
                    </button>
                    <button
                      type="button"
                      disabled={exportingBusy}
                      onClick={async () => {
                        setExportingBusy(true);
                        try {
                          const res = await exportWorkspaceBundleFile(
                            projects,
                            priceBook,
                            includePlanPdfs
                          );
                          const pdfNote =
                            res.embeddedFiles > 0
                              ? ` + ${res.embeddedFiles} plan file(s) (${formatBytesReadable(res.totalAssetBytes)})`
                              : '';
                          onNotify(
                            `Exported ${projects.length} project(s)${pdfNote} to "${res.filename}"`
                          );
                        } catch {
                          onNotify('Could not export workspace bundle');
                        } finally {
                          setExportingBusy(false);
                        }
                      }}
                      className="btn-press inline-flex items-center gap-1.5 rounded-full border border-black/[0.1] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1D1D1F] shadow-2xs hover:bg-[#FAFAFC] disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5 text-[#0071E3]" />
                      Export All ({projects.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="btn-press inline-flex items-center gap-1.5 rounded-full border border-black/[0.1] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1D1D1F] shadow-2xs hover:bg-[#FAFAFC]"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-[#6E6E73]" />
                      Open / Restore File
                    </button>
                  </div>
                </section>
              </div>
            </motion.div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
