import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  FileImage,
  FileText,
  FileUp,
  FolderOpen,
  Hand,
  HelpCircle,
  Layers,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  Pencil,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Ruler,
  Save,
  Scissors,
  SlidersHorizontal,
  Square,
  Target,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  annotationFontPx,
  annotationLineWidthMult,
  buildBoqItemFromPlanLabel,
  computeLinearLabelAnchor,
  computePolygonLabelAnchor,
  computeSegmentMeasurements,
  computeShapeLeaderStart,
  DEFAULT_PLAN_ANNOTATION_SETTINGS,
  defaultSheetName,
  evaluatePlanLabel,
  exportPlanTakeoffCsv,
  formatPlanMeasurementLabel,
  formatScaleRatio,
  listSyncableBoqMarks,
  measureAreaSqm,
  measureLengthM,
  nearestPointOnSegment,
  PLAN_COLORS,
  PLAN_FLOORS,
  PLAN_WORKS,
  PLAN_WORKS_BY_KEY,
  pointDistance,
  resolvePageScale,
  resolvePlanAnnotations,
  resolvePlanSheets,
  resolvePlanTakeoffState,
  resolveSheetDisplayPosition,
  snapOrthoPoint,
  STANDARD_METRIC_SCALES,
  type EvaluatedPlanLabel,
} from '../engine/planGeometry';
import {
  collectUserSnapGeometry,
  DEFAULT_OSNAP_SETTINGS,
  PlanSnapIndex,
  type OsnapSettings,
  type SnapHit,
  type SnapSegment,
} from '../engine/planSnap';
import type {
  AnyTradeInputs,
  PlanAnnotationSettings,
  PlanDocument,
  PlanLabelFontSize,
  PlanLabelStyle,
  PlanLinearLabelAnchor,
  PlanLineWidth,
  PlanPoint,
  PlanSheetPage,
  PlanTakeoffLabel,
  PlanTakeoffState,
  PlanToolMode,
  PlanWorkKey,
  ProjectEstimate,
  TradeId,
} from '../types/estimator';
import { extractPdfPageSnapSegments } from '../utils/pdfVectorExtract';
import {
  downloadAnnotatedPlanPdf,
  downloadAnnotatedPlanPng,
  downloadAnnotatedSheetsPdf,
} from '../utils/planExporter';
import {
  disposeLoadedPlanAsset,
  getPlanBytes,
  loadPlanAssetFromBytes,
  planStorageKey,
  putPlanBytes,
  sha256Hex,
  type LoadedPlanAsset,
} from '../utils/planStorage';
import {
  AppleDisclosure,
  AppleSegmentedControl,
  AppleSwitch,
} from './ApplePrimitives';
import { PdfPagePickerModal, PlanPagesSidebar } from './PlanPagesSidebar';

interface PlansTakeoffViewProps {
  project: ProjectEstimate;
  bundleReloadTick?: number;
  /** When false (e.g. Plans-only guest account), hides BOQ push & mark-sync controls */
  allowBoqSync?: boolean;
  onUpdatePlanState: (next: PlanTakeoffState) => void;
  onPushLabelToBoq: (
    labelId: string,
    payload: {
      tradeId: TradeId;
      title: string;
      mark: string;
      inputs: AnyTradeInputs;
      notes: string;
    },
    existingBoqItemId?: string
  ) => string;
  onSyncCountToBoqMark: (targetMark: string, count: number) => number;
  onSaveWorkFile?: () => Promise<void> | void;
  onOpenWorkFile?: (file: File) => Promise<void> | void;
  onNotify: (msg: string) => void;
}

type PlanSubView = 'canvas' | 'summary';
type InteractionMode = 'idle' | 'draw' | 'scale' | 'scaleask' | 'dim';

interface SelectedShapeRef {
  labelId: string;
  shapeId: string;
}

type DragState =
  | { kind: 'vertex'; labelId: string; shapeId: string; ptIndex: number; moved: boolean; startX: number; startY: number }
  | { kind: 'shapeLabel'; labelId: string; shapeId: string; moved: boolean; startX: number; startY: number }
  | { kind: 'segLabel'; labelId: string; shapeId: string; segIndex: number; moved: boolean; startX: number; startY: number }
  | { kind: 'dimLabel'; dimId: string; moved: boolean; startX: number; startY: number }
  | { kind: 'pan'; startX: number; startY: number; scrollLeft: number; scrollTop: number };

const ZOOM_PRESETS = [25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 600];

export const PlansTakeoffView: React.FC<PlansTakeoffViewProps> = ({
  project,
  bundleReloadTick = 0,
  allowBoqSync = true,
  onUpdatePlanState,
  onPushLabelToBoq,
  onSyncCountToBoqMark,
  onSaveWorkFile,
  onOpenWorkFile,
  onNotify,
}) => {
  const state = useMemo(() => resolvePlanTakeoffState(project), [project]);

  const [subView, setSubView] = useState<PlanSubView>('canvas');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [renderZoom, setRenderZoom] = useState(1);
  const zoomRef = useRef(1);
  const pendingZoomAnchorRef = useRef<{
    pageX: number;
    pageY: number;
    cx: number;
    cy: number;
    nextZ: number;
  } | null>(null);
  const [baseSize, setBaseSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [renderStatus, setRenderStatus] = useState<string>('');
  const [exporting, setExporting] = useState(false);

  // Interactive drafting state
  const [mode, setMode] = useState<InteractionMode>('idle');
  const [isCutout, setIsCutout] = useState(false);
  const [draftPts, setDraftPts] = useState<PlanPoint[]>([]);
  const [redoPts, setRedoPts] = useState<PlanPoint[]>([]);
  const [hoverPt, setHoverPt] = useState<PlanPoint | null>(null);
  const [activeSnap, setActiveSnap] = useState<SnapHit | null>(null);
  const [shiftHeld, setShiftHeld] = useState(false);
  const [altHeld, setAltHeld] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [osnapMenuOpen, setOsnapMenuOpen] = useState(false);
  const [annotMenuOpen, setAnnotMenuOpen] = useState(false);
  const [canvasMenu, setCanvasMenu] = useState<{
    x: number;
    y: number;
    targetShape?: SelectedShapeRef | null;
    targetDimId?: string | null;
  } | null>(null);
  const [pagePickerDocId, setPagePickerDocId] = useState<string | null>(null);
  const [selectedShape, setSelectedShape] = useState<SelectedShapeRef | null>(null);
  const [selectedDimId, setSelectedDimId] = useState<string | null>(null);

  // Extracted CAD PDF vector segments cache per `${storageKey}:${page}`
  const pdfVectorsRef = useRef<Map<string, SnapSegment[]>>(new Map());
  const [pdfVectorCount, setPdfVectorCount] = useState<number>(0);
  const [pdfVectorsVersion, setPdfVectorsVersion] = useState<number>(0);
  const osnapPopoverRef = useRef<HTMLDivElement>(null);
  const annotPopoverRef = useRef<HTMLDivElement>(null);
  const canvasMenuRef = useRef<HTMLDivElement>(null);

  // Scale calibration dialog inputs (in sidebar during mode === 'scaleask')
  const [scaleRealMm, setScaleRealMm] = useState('3000');
  const [scaleAxis, setScaleAxis] = useState<'both' | 'h' | 'v'>('both');
  const [customScaleInput, setCustomScaleInput] = useState('');

  // Undo/Redo snapshots of PlanTakeoffState
  const undoStackRef = useRef<PlanTakeoffState[]>([]);
  const redoStackRef = useRef<PlanTakeoffState[]>([]);
  const [historyTick, setHistoryTick] = useState(0);

  // Loaded PDF / Image assets cached in memory per storage key
  const assetCacheRef = useRef<Map<string, LoadedPlanAsset>>(new Map());
  const [assetVersion, setAssetVersion] = useState(0);

  // DOM refs
  const fileInputRef = useRef<HTMLInputElement>(null);
  const workFileInputRef = useRef<HTMLInputElement>(null);
  const [savingWorkFile, setSavingWorkFile] = useState(false);
  const reattachPlanIdRef = useRef<string | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const renderTaskRef = useRef<{ cancel: () => void; promise: Promise<unknown> } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const countShapeIdRef = useRef<string | null>(null);

  // Cleanup PDF proxies/object URLs on unmount
  useEffect(() => {
    const cache = assetCacheRef.current;
    return () => {
      cache.forEach((asset) => disposeLoadedPlanAsset(asset));
      cache.clear();
    };
  }, []);

  // Curated PlanSwift-style Pages / Sheets list
  const sheets = useMemo(() => resolvePlanSheets(state), [state]);
  const pagesPanelCollapsed = !!state.ui?.pagesPanelCollapsed;

  const activeSheet: PlanSheetPage | null = useMemo(() => {
    if (sheets.length === 0) return null;
    if (state.ui?.activeSheetId) {
      const byId = sheets.find((s) => s.id === state.ui?.activeSheetId);
      if (byId) return byId;
    }
    if (state.ui?.activePlanId) {
      const byPlanPage = sheets.find(
        (s) => s.planId === state.ui?.activePlanId && s.page === (state.ui?.activePage ?? 1)
      );
      if (byPlanPage) return byPlanPage;
      const byPlan = sheets.find((s) => s.planId === state.ui?.activePlanId);
      if (byPlan) return byPlan;
    }
    return sheets[0];
  }, [sheets, state.ui?.activeSheetId, state.ui?.activePlanId, state.ui?.activePage]);

  // Resolve active plan, page, label
  const activePlan: PlanDocument | null = useMemo(() => {
    if (activeSheet) {
      const bySheet = state.documents.find((d) => d.id === activeSheet.planId);
      if (bySheet) return bySheet;
    }
    // If user explicitly curated/removed all sheets, do not ghost-render an unlisted page
    if (Array.isArray(state.sheets) && sheets.length === 0) {
      return null;
    }
    const found = state.documents.find((d) => d.id === state.ui?.activePlanId);
    return found ?? state.documents[0] ?? null;
  }, [activeSheet, state.sheets, sheets.length, state.documents, state.ui?.activePlanId]);

  const activePage = useMemo(() => {
    const raw = activeSheet ? activeSheet.page : (state.ui?.activePage ?? 1);
    if (!activePlan) return 1;
    return Math.min(Math.max(1, raw), activePlan.pages);
  }, [activeSheet, activePlan, state.ui?.activePage]);

  // Canonical 1-based sheet display numbering (matches viewer stepper e.g. "2/2" everywhere)
  const activePagePos = useMemo(
    () =>
      activePlan
        ? resolveSheetDisplayPosition(sheets, activePlan.id, activePage, activeSheet?.id)
        : { position: 1, total: 0, shortLabel: '1', pageLabel: 'Page 1', sheet: null },
    [sheets, activePlan, activePage, activeSheet?.id]
  );

  const activeLabel: PlanTakeoffLabel | null = useMemo(() => {
    const found = state.labels.find((l) => l.id === state.ui?.activeLabelId);
    return found ?? state.labels[0] ?? null;
  }, [state.labels, state.ui?.activeLabelId]);

  const orthoEnabled = !!state.ui?.ortho;
  const hideAll = !!state.ui?.hideAll;
  const osnap: OsnapSettings = useMemo(
    () => ({
      ...DEFAULT_OSNAP_SETTINGS,
      ...(state.ui?.osnap ?? {}),
    }),
    [state.ui?.osnap]
  );

  const annotations: PlanAnnotationSettings = useMemo(
    () => resolvePlanAnnotations(state.ui?.annotations),
    [state.ui?.annotations]
  );

  const activeScale = useMemo(
    () => (activePlan ? resolvePageScale(state.scales, activePlan.id, activePage) : null),
    [state.scales, activePlan, activePage]
  );
  const activeScaleBasis = activePlan
    ? state.scaleBasis[`${activePlan.id}:${activePage}`]
    : undefined;

  const activeAsset = activePlan
    ? assetCacheRef.current.get(planStorageKey(activePlan))
    : undefined;

  // Close OSNAP / Annotations popovers & right-click menu when clicking outside
  useEffect(() => {
    if (!osnapMenuOpen && !annotMenuOpen && !canvasMenu) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (osnapMenuOpen && osnapPopoverRef.current && !osnapPopoverRef.current.contains(target)) {
        setOsnapMenuOpen(false);
      }
      if (annotMenuOpen && annotPopoverRef.current && !annotPopoverRef.current.contains(target)) {
        setAnnotMenuOpen(false);
      }
      if (canvasMenu && canvasMenuRef.current && !canvasMenuRef.current.contains(target)) {
        setCanvasMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [osnapMenuOpen, annotMenuOpen, canvasMenu]);

  // Background extraction of PDF CAD vector segments for AutoCAD-style OSNAP (END/INT/MID/PER)
  useEffect(() => {
    if (!activePlan || !activeAsset || activeAsset.kind !== 'pdf') {
      setPdfVectorCount(0);
      return;
    }
    const cacheKey = `${planStorageKey(activePlan)}:${activePage}`;
    const cached = pdfVectorsRef.current.get(cacheKey);
    if (cached) {
      setPdfVectorCount(cached.length);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const segs = await extractPdfPageSnapSegments(activeAsset.pdfDoc, activePage);
        if (cancelled) return;
        pdfVectorsRef.current.set(cacheKey, segs);
        setPdfVectorCount(segs.length);
        setPdfVectorsVersion((v) => v + 1);
      } catch {
        if (!cancelled) setPdfVectorCount(0);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activePlan, activeAsset, activePage, assetVersion]);

  // Spatial OSNAP index combining PDF CAD vectors + user-drawn shapes/dims/draft points
  const snapIndex = useMemo(() => {
    if (!activePlan) return new PlanSnapIndex([]);
    const pdfKey = `${planStorageKey(activePlan)}:${activePage}`;
    const pdfSegs = pdfVectorsRef.current.get(pdfKey) ?? [];
    const draggingShapeId =
      dragRef.current?.kind === 'vertex' ? dragRef.current.shapeId : undefined;
    const { segments: userSegs, standalonePoints } = collectUserSnapGeometry(
      state,
      activePlan.id,
      activePage,
      draftPts,
      draggingShapeId
    );
    return new PlanSnapIndex([...pdfSegs, ...userSegs], standalonePoints);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, activePlan, activePage, draftPts, pdfVectorsVersion]);

  // Evaluate every label cleanly
  const evaluatedLabels: EvaluatedPlanLabel[] = useMemo(
    () => state.labels.map((l) => evaluatePlanLabel(l, state)),
    [state]
  );

  const evalById = useMemo(
    () => Object.fromEntries(evaluatedLabels.map((e) => [e.label.id, e])) as Record<string, EvaluatedPlanLabel>,
    [evaluatedLabels]
  );

  const syncableBoqMarks = useMemo(() => listSyncableBoqMarks(project), [project]);

  // Helper to commit plan state with undo snapshot
  const commitState = useCallback(
    (updater: (prev: PlanTakeoffState) => PlanTakeoffState, recordHistory = true) => {
      if (recordHistory) {
        undoStackRef.current.push(structuredClone(state));
        if (undoStackRef.current.length > 80) undoStackRef.current.shift();
        redoStackRef.current = [];
        setHistoryTick((t) => t + 1);
      }
      onUpdatePlanState(updater(structuredClone(state)));
    },
    [state, onUpdatePlanState]
  );

  const handleUndo = useCallback(() => {
    if (draftPts.length > 0 && mode !== 'scaleask') {
      const next = [...draftPts];
      const popped = next.pop()!;
      setDraftPts(next);
      setRedoPts((r) => [...r, popped]);
      return;
    }
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    redoStackRef.current.push(structuredClone(state));
    setHistoryTick((t) => t + 1);
    setSelectedShape(null);
    setSelectedDimId(null);
    setDraftPts([]);
    setRedoPts([]);
    if (mode === 'scaleask') setMode('idle');
    onUpdatePlanState(prev);
  }, [draftPts, mode, onUpdatePlanState, state]);

  const handleRedo = useCallback(() => {
    if (redoPts.length > 0 && mode === 'draw') {
      const nextRedo = [...redoPts];
      const restored = nextRedo.pop()!;
      setRedoPts(nextRedo);
      setDraftPts((pts) => [...pts, restored]);
      return;
    }
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current.push(structuredClone(state));
    setHistoryTick((t) => t + 1);
    setSelectedShape(null);
    setSelectedDimId(null);
    setDraftPts([]);
    setRedoPts([]);
    onUpdatePlanState(next);
  }, [redoPts, mode, onUpdatePlanState, state]);

  // Hydrate active plan bytes from IndexedDB automatically on mount / plan change
  useEffect(() => {
    if (!activePlan) {
      setBaseSize({ w: 0, h: 0 });
      setRenderStatus('');
      return;
    }
    const key = planStorageKey(activePlan);
    if (assetCacheRef.current.has(key)) return;

    let cancelled = false;
    setRenderStatus(`Loading ${activePlan.name}…`);
    (async () => {
      try {
        const bytes = await getPlanBytes(key);
        if (cancelled) return;
        if (!bytes) {
          setRenderStatus(
            `"${activePlan.name}" is not cached in this browser. Click Reattach to select the original file — your calibrated scale and tracings will automatically reconnect.`
          );
          return;
        }
        const mime = /\.png$/i.test(activePlan.name)
          ? 'image/png'
          : /\.webp$/i.test(activePlan.name)
            ? 'image/webp'
            : 'image/jpeg';
        const asset = await loadPlanAssetFromBytes(bytes, activePlan.kind, mime);
        if (cancelled) {
          disposeLoadedPlanAsset(asset);
          return;
        }
        assetCacheRef.current.set(key, asset);
        setRenderStatus('');
        setAssetVersion((v) => v + 1);
      } catch {
        if (!cancelled) {
          setRenderStatus(`Could not load "${activePlan.name}". Try reattaching the file.`);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activePlan, bundleReloadTick]);

  // Debounce high-DPI PDF/image re-rasterization while zooming so mouse-wheel zoom stays
  // 60fps smooth with zero blank-white flashes (CSS scales the existing crisp bitmap in real time).
  useEffect(() => {
    const t = window.setTimeout(() => {
      setRenderZoom(zoom);
    }, 140);
    return () => window.clearTimeout(t);
  }, [zoom]);

  // Render active PDF page or image onto <canvas> whenever plan, page, debounced renderZoom, or asset changes
  useEffect(() => {
    if (subView !== 'canvas') return;
    const canvas = canvasRef.current;
    if (!activePlan || !activeAsset || !canvas) return;

    let cancelled = false;

    const renderPage = async () => {
      try {
        if (renderTaskRef.current) {
          renderTaskRef.current.cancel();
          await renderTaskRef.current.promise.catch(() => {});
          renderTaskRef.current = null;
        }
        if (cancelled) return;

        if (activeAsset.kind === 'pdf') {
          const pg = await activeAsset.pdfDoc.getPage(activePage);
          if (cancelled) return;
          const vp1 = pg.getViewport({ scale: 1 });
          const vp = pg.getViewport({ scale: renderZoom });
          setBaseSize({ w: vp1.width, h: vp1.height });

          // Safely bound backing bitmap for large construction sheets
          const dpr = Math.min(
            2,
            window.devicePixelRatio || 1,
            Math.sqrt(16_000_000 / Math.max(1, vp.width * vp.height)),
            8192 / Math.max(1, Math.max(vp.width, vp.height))
          );

          // Render into an offscreen buffer first so the visible canvas NEVER flashes white
          // while zooming or cancelling an in-flight render.
          const offscreen = document.createElement('canvas');
          offscreen.width = Math.max(1, Math.floor(vp.width * dpr));
          offscreen.height = Math.max(1, Math.floor(vp.height * dpr));
          const offCtx = offscreen.getContext('2d');
          if (!offCtx) return;
          offCtx.setTransform(1, 0, 0, 1, 0, 0);
          offCtx.fillStyle = '#ffffff';
          offCtx.fillRect(0, 0, offscreen.width, offscreen.height);

          const task = pg.render({
            canvasContext: offCtx,
            viewport: vp,
            canvas: offscreen,
            transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
          });
          renderTaskRef.current = task;
          await task.promise;
          if (cancelled) return;

          canvas.width = offscreen.width;
          canvas.height = offscreen.height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.drawImage(offscreen, 0, 0);
          }
          setRenderStatus('');
        } else {
          const w = activeAsset.width * renderZoom;
          const h = activeAsset.height * renderZoom;
          setBaseSize({ w: activeAsset.width, h: activeAsset.height });

          const dpr = Math.min(
            2,
            window.devicePixelRatio || 1,
            Math.sqrt(16_000_000 / Math.max(1, w * h)),
            8192 / Math.max(1, Math.max(w, h))
          );
          canvas.width = Math.max(1, Math.floor(w * dpr));
          canvas.height = Math.max(1, Math.floor(h * dpr));

          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(activeAsset.img, 0, 0, w, h);
          setRenderStatus('');
        }
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (!cancelled && name !== 'RenderingCancelledException') {
          setRenderStatus('Could not render plan page. Try a lower zoom or reattach the file.');
        }
      }
    };

    void renderPage();
    return () => {
      cancelled = true;
    };
  }, [activePlan, activeAsset, activePage, renderZoom, subView, assetVersion]);

  // Attach / Reattach files (PDFs & Images)
  const handleFilesSelected = async (files: FileList | File[]) => {
    const fileArr = Array.from(files);
    if (fileArr.length === 0) return;

    const reattachId = reattachPlanIdRef.current;
    reattachPlanIdRef.current = null;
    const original = reattachId ? state.documents.find((d) => d.id === reattachId) : null;

    const addedDocs: PlanDocument[] = [];
    let firstPlanId: string | null = null;
    const failed: string[] = [];

    for (const file of original ? fileArr.slice(0, 1) : fileArr) {
      const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
      const isImg =
        /\.(png|jpe?g|webp)$/i.test(file.name) || file.type.startsWith('image/');
      if (!isPdf && !isImg) {
        failed.push(file.name);
        continue;
      }

      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const hash = await sha256Hex(bytes);
        const kind: 'pdf' | 'image' = isPdf ? 'pdf' : 'image';
        const asset = await loadPlanAssetFromBytes(bytes, kind, file.type || 'image/png');

        if (original && original.pages !== asset.pages) {
          disposeLoadedPlanAsset(asset);
          onNotify(`Page count mismatch (${asset.pages} vs ${original.pages} pages)`);
          return;
        }

        const doc: PlanDocument = original
          ? { ...original, sha256: hash ?? original.sha256 }
          : {
              id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: file.name,
              kind,
              pages: asset.pages,
              sha256: hash,
            };

        const key = planStorageKey(doc);
        const existingAsset = assetCacheRef.current.get(key);
        if (existingAsset) disposeLoadedPlanAsset(existingAsset);
        assetCacheRef.current.set(key, asset);
        await putPlanBytes(key, bytes);

        addedDocs.push(doc);
        if (!firstPlanId) firstPlanId = doc.id;
      } catch {
        failed.push(file.name);
      }
    }

    if (addedDocs.length > 0) {
      let multiPageDocToPick: PlanDocument | null = null;
      let firstAddedSheetId: string | null = null;

      commitState((prev) => {
        const nextDocs = original
          ? prev.documents.map((d) => (d.id === original.id ? addedDocs[0] : d))
          : [...prev.documents, ...addedDocs];
        const prevSheets = resolvePlanSheets(prev);
        let nextSheets = [...prevSheets];

        if (!original) {
          for (const d of addedDocs) {
            if (d.pages > 1 && addedDocs.length === 1) {
              // Single multi-page PDF uploaded: add all pages initially & immediately open the visual Page Picker
              // so user can keep only the pages they need!
              multiPageDocToPick = d;
            }
            for (let p = 1; p <= d.pages; p++) {
              const sid = `sheet_${d.id}_${p}_${Math.random().toString(36).slice(2, 5)}`;
              if (!firstAddedSheetId) firstAddedSheetId = sid;
              nextSheets.push({
                id: sid,
                planId: d.id,
                page: p,
                name: defaultSheetName(d, p),
              });
            }
          }
        }

        return {
          ...prev,
          documents: nextDocs,
          sheets: nextSheets,
          ui: {
            ...prev.ui,
            activePlanId: firstPlanId ?? prev.ui?.activePlanId,
            activePage: original ? prev.ui?.activePage ?? 1 : 1,
            activeSheetId: original ? prev.ui?.activeSheetId : (firstAddedSheetId ?? prev.ui?.activeSheetId),
          },
        };
      }, !original);

      setAssetVersion((v) => v + 1);
      setSelectedShape(null);
      setSelectedDimId(null);
      setDraftPts([]);
      setMode('idle');

      if (multiPageDocToPick) {
        setPagePickerDocId((multiPageDocToPick as PlanDocument).id);
      }

      onNotify(
        original
          ? `Restored "${addedDocs[0].name}"`
          : `Attached ${addedDocs.length} plan file${addedDocs.length === 1 ? '' : 's'}`
      );
    }

    if (failed.length > 0) {
      onNotify(`Could not open: ${failed.join(', ')}`);
    }
  };

  // Stop any active drafting tool cleanly
  const stopTool = useCallback(() => {
    setMode('idle');
    setIsCutout(false);
    setDraftPts([]);
    setRedoPts([]);
    setHoverPt(null);
    setActiveSnap(null);
    countShapeIdRef.current = null;
  }, []);

  // Reset per-project undo/redo history & transient drafting state when switching projects
  useEffect(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    setHistoryTick((t) => t + 1);
    setSelectedShape(null);
    setSelectedDimId(null);
    setPagePickerDocId(null);
    stopTool();
  }, [project.id, stopTool]);

  // Commit in-progress Area/Length polygon/polyline (supports closing linear loops & stopping draw mode)
  const finishShapeWithOptions = useCallback(
    (opts?: { closeLoop?: boolean; stopAfter?: boolean }) => {
      if (mode !== 'draw' || !activeLabel || !activePlan) return;
      const work = PLAN_WORKS_BY_KEY[activeLabel.workKey];
      if (work.tool === 'count') {
        stopTool();
        return;
      }

      const cleaned = draftPts.filter(
        (p, i, arr) => i === 0 || pointDistance(p, arr[i - 1]) > 1.5 / zoom
      );
      const minPts = work.tool === 'area' || opts?.closeLoop ? 3 : 2;
      if (cleaned.length < minPts) {
        if (draftPts.length > 0) {
          onNotify(
            work.tool === 'area'
              ? 'An area needs at least 3 corners.'
              : opts?.closeLoop
                ? 'A closed loop needs at least 3 points.'
                : 'A length needs at least 2 points.'
          );
        }
        setDraftPts([]);
        setRedoPts([]);
        if (opts?.stopAfter) stopTool();
        return;
      }

      const finalPts =
        opts?.closeLoop && work.tool === 'linear' && pointDistance(cleaned[0], cleaned[cleaned.length - 1]) > 1.5 / zoom
          ? [...cleaned, [cleaned[0][0], cleaned[0][1]] as PlanPoint]
          : cleaned;

      const newShapeId = `sh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      commitState((prev) => ({
        ...prev,
        labels: prev.labels.map((l) =>
          l.id === activeLabel.id
            ? {
                ...l,
                shapes: [
                  ...l.shapes,
                  {
                    id: newShapeId,
                    planId: activePlan.id,
                    page: activePage,
                    pts: finalPts,
                    neg: isCutout && work.tool === 'area' ? true : undefined,
                  },
                ],
              }
            : l
        ),
      }));

      setDraftPts([]);
      setRedoPts([]);
      if (opts?.stopAfter) {
        stopTool();
      }
    },
    [mode, activeLabel, activePlan, activePage, draftPts, zoom, isCutout, commitState, onNotify, stopTool]
  );

  const finishShape = useCallback(() => {
    finishShapeWithOptions();
  }, [finishShapeWithOptions]);

  // Apply 2-point written scale calibration
  const applyTwoPointScale = useCallback(() => {
    if (!activePlan || draftPts.length !== 2) return;
    const mm = parseFloat(scaleRealMm);
    const dx = Math.abs(draftPts[0][0] - draftPts[1][0]);
    const dy = Math.abs(draftPts[0][1] - draftPts[1][1]);
    const d = pointDistance(draftPts[0], draftPts[1]);

    if (!Number.isFinite(mm) || mm <= 0 || d <= 0) {
      onNotify('Enter the real length in mm (e.g. 3000 for 3.0 m).');
      return;
    }
    if ((scaleAxis === 'h' && dx <= 0) || (scaleAxis === 'v' && dy <= 0)) {
      onNotify('Pick two points along the chosen axis.');
      return;
    }

    const rawScale = mm / (scaleAxis === 'h' ? dx : scaleAxis === 'v' ? dy : d);
    if (rawScale < 1e-6 || rawScale > 1e8) {
      onNotify('Check the real length and calibration points.');
      return;
    }

    const key = `${activePlan.id}:${activePage}`;
    commitState((prev) => {
      const cur = resolvePageScale(prev.scales, activePlan.id, activePage);
      const prevBasis = prev.scaleBasis[key];
      const nextScales = { ...prev.scales };
      const nextBasis = { ...prev.scaleBasis };

      if (scaleAxis === 'h') {
        nextScales[key] = [rawScale, cur ? cur[1] : rawScale];
        nextBasis[key] =
          prevBasis === 'vertical' || prevBasis === 'bothAxes' ? 'bothAxes' : 'horizontal';
      } else if (scaleAxis === 'v') {
        nextScales[key] = [cur ? cur[0] : rawScale, rawScale];
        nextBasis[key] =
          prevBasis === 'horizontal' || prevBasis === 'bothAxes' ? 'bothAxes' : 'vertical';
      } else {
        nextScales[key] = rawScale;
        nextBasis[key] = 'written';
      }
      return { ...prev, scales: nextScales, scaleBasis: nextBasis };
    });

    setMode('idle');
    setDraftPts([]);
    setHoverPt(null);
    onNotify(`Calibrated ${activePagePos.pageLabel} scale from written dimension (${mm} mm)`);
  }, [activePlan, activePage, activePagePos.pageLabel, draftPts, scaleRealMm, scaleAxis, commitState, onNotify]);

  const applyStandardScaleRatio = (ratio: number) => {
    if (!activePlan || !Number.isFinite(ratio) || ratio <= 0) return;
    const mmPerPt = (25.4 / 72) * ratio;
    const key = `${activePlan.id}:${activePage}`;
    commitState((prev) => ({
      ...prev,
      scales: { ...prev.scales, [key]: mmPerPt },
      scaleBasis: { ...prev.scaleBasis, [key]: 'nominal' },
    }));
    if (mode === 'scale' || mode === 'scaleask') stopTool();
    onNotify(`Set nominal 1:${ratio} scale on ${activePagePos.pageLabel} — verify against a written dimension`);
  };

  // Add a new Takeoff Label
  const handleAddLabel = (tool: PlanToolMode) => {
    const n = state.labels.length;
    const defaultWork: PlanWorkKey =
      tool === 'area'
        ? 'tiling_60'
        : tool === 'linear'
          ? 'chb_150'
          : allowBoqSync
            ? 'count_sync_mark'
            : 'count_manual';
    const newLabel: PlanTakeoffLabel = {
      id: `lab_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name:
        tool === 'area'
          ? `Floor Area ${n + 1}`
          : tool === 'linear'
            ? `CHB Wall ${n + 1}`
            : `Count ${n + 1}`,
      mark: tool === 'area' ? `A${n + 1}` : tool === 'linear' ? `W${n + 1}` : `C${n + 1}`,
      floor: PLAN_FLOORS[1],
      color: PLAN_COLORS[n % PLAN_COLORS.length],
      workKey: defaultWork,
      heightMm: 2700,
      plasterSides: 2,
      slabThicknessMm: 125,
      linked: true,
      manualQty: 0,
      syncMarkTarget: syncableBoqMarks[0]?.mark ?? '',
      shapes: [],
    };

    commitState((prev) => ({
      ...prev,
      labels: [...prev.labels, newLabel],
      ui: { ...prev.ui, activeLabelId: newLabel.id },
    }));
    stopTool();
  };

  const updateLabel = (labelId: string, patch: Partial<PlanTakeoffLabel>, recordHistory = false) => {
    commitState(
      (prev) => ({
        ...prev,
        labels: prev.labels.map((l) => (l.id === labelId ? { ...l, ...patch } : l)),
      }),
      recordHistory
    );
  };

  const handleDeleteLabel = (labelId: string) => {
    const target = state.labels.find((l) => l.id === labelId);
    commitState((prev) => {
      const remaining = prev.labels.filter((l) => l.id !== labelId);
      return {
        ...prev,
        labels: remaining,
        ui: {
          ...prev.ui,
          activeLabelId:
            prev.ui?.activeLabelId === labelId ? remaining[0]?.id ?? null : prev.ui?.activeLabelId,
        },
      };
    });
    setSelectedShape(null);
    stopTool();
    if (target) onNotify(`Removed label "${target.name}" (Ctrl+Z to undo)`);
  };

  const handleDeleteSelectedShape = useCallback(() => {
    if (!selectedShape) return;
    commitState((prev) => ({
      ...prev,
      labels: prev.labels.map((l) =>
        l.id === selectedShape.labelId
          ? { ...l, shapes: l.shapes.filter((sh) => sh.id !== selectedShape.shapeId) }
          : l
      ),
    }));
    setSelectedShape(null);
    onNotify('Removed shape (Ctrl+Z to undo)');
  }, [selectedShape, commitState, onNotify]);

  const handleResetShapeLabelPos = useCallback(
    (labelId: string, shapeId: string) => {
      commitState((prev) => ({
        ...prev,
        labels: prev.labels.map((l) =>
          l.id !== labelId
            ? l
            : {
                ...l,
                shapes: l.shapes.map((sh) =>
                  sh.id !== shapeId
                    ? sh
                    : { ...sh, labelPos: undefined, segLabelPos: undefined }
                ),
              }
        ),
      }));
      onNotify('Snapped measurement label(s) back to default anchor');
    },
    [commitState, onNotify]
  );

  const handleResetDimLabelPos = useCallback(
    (dimId: string) => {
      commitState((prev) => ({
        ...prev,
        dims: prev.dims.map((d) => (d.id === dimId ? { ...d, labelPos: undefined } : d)),
      }));
      onNotify('Reset dimension label position');
    },
    [commitState, onNotify]
  );

  const handleResetPageLabelPositions = useCallback(() => {
    if (!activePlan) return;
    let count = 0;
    commitState((prev) => ({
      ...prev,
      labels: prev.labels.map((l) => ({
        ...l,
        shapes: l.shapes.map((sh) => {
          const hasSegPos = sh.segLabelPos && Object.keys(sh.segLabelPos).length > 0;
          if (sh.planId === activePlan.id && sh.page === activePage && (sh.labelPos || hasSegPos)) {
            count++;
            return { ...sh, labelPos: undefined, segLabelPos: undefined };
          }
          return sh;
        }),
      })),
      dims: prev.dims.map((d) => {
        if (d.planId === activePlan.id && d.page === activePage && d.labelPos) {
          count++;
          return { ...d, labelPos: undefined };
        }
        return d;
      }),
    }));
    onNotify(
      count > 0
        ? `Reset ${count} dragged label${count === 1 ? '' : 's'} on this page`
        : 'All labels on this page are already on their default anchors'
    );
  }, [activePlan, activePage, commitState, onNotify]);

  const handleDeleteSelectedDim = useCallback(() => {
    if (!selectedDimId) return;
    commitState((prev) => ({
      ...prev,
      dims: prev.dims.filter((d) => d.id !== selectedDimId),
    }));
    setSelectedDimId(null);
    onNotify('Removed dimension (Ctrl+Z to undo)');
  }, [selectedDimId, commitState, onNotify]);

  // ── PlanSwift-Style Pages & Folders Management Handlers ──

  const handleSelectSheet = (sheet: PlanSheetPage) => {
    commitState(
      (prev) => ({
        ...prev,
        ui: {
          ...prev.ui,
          activeSheetId: sheet.id,
          activePlanId: sheet.planId,
          activePage: sheet.page,
        },
      }),
      false
    );
    stopTool();
    setSelectedShape(null);
    setSelectedDimId(null);
  };

  const handleRemoveSheet = (sheetId: string) => {
    const target = sheets.find((s) => s.id === sheetId);
    if (!target) return;
    commitState((prev) => {
      const currentSheets = resolvePlanSheets(prev);
      const idx = currentSheets.findIndex((s) => s.id === sheetId);
      const nextSheets = currentSheets.filter((s) => s.id !== sheetId);
      const fallback = nextSheets[Math.min(idx, nextSheets.length - 1)] ?? null;
      return {
        ...prev,
        sheets: nextSheets,
        ui: {
          ...prev.ui,
          activeSheetId:
            prev.ui?.activeSheetId === sheetId ? (fallback?.id ?? null) : prev.ui?.activeSheetId,
          activePlanId:
            prev.ui?.activeSheetId === sheetId || !fallback
              ? (fallback?.planId ?? null)
              : prev.ui?.activePlanId,
          activePage:
            prev.ui?.activeSheetId === sheetId || !fallback
              ? (fallback?.page ?? 1)
              : prev.ui?.activePage,
        },
      };
    });
    stopTool();
    setSelectedShape(null);
    onNotify(`Removed page "${target.name}" (Ctrl+Z to undo)`);
  };

  const handleRenameSheet = (sheetId: string, newName: string) => {
    commitState((prev) => {
      const currentSheets = resolvePlanSheets(prev);
      return {
        ...prev,
        sheets: currentSheets.map((s) => (s.id === sheetId ? { ...s, name: newName } : s)),
      };
    });
  };

  const handleMoveSheet = (sheetId: string, dir: -1 | 1) => {
    commitState((prev) => {
      const currentSheets = [...resolvePlanSheets(prev)];
      const idx = currentSheets.findIndex((s) => s.id === sheetId);
      const swapIdx = idx + dir;
      if (idx < 0 || swapIdx < 0 || swapIdx >= currentSheets.length) return prev;
      [currentSheets[idx], currentSheets[swapIdx]] = [currentSheets[swapIdx], currentSheets[idx]];
      return { ...prev, sheets: currentSheets };
    });
  };

  const handleSetSheetFolder = (sheetId: string, folder: string | undefined) => {
    commitState((prev) => {
      const currentSheets = resolvePlanSheets(prev);
      return {
        ...prev,
        sheets: currentSheets.map((s) => (s.id === sheetId ? { ...s, folder } : s)),
      };
    });
  };

  const handleCreateFolder = (folderName: string) => {
    const clean = folderName.trim();
    if (!clean) return;
    commitState((prev) => {
      const existing = prev.folders ?? [];
      if (existing.includes(clean)) return prev;
      return { ...prev, folders: [...existing, clean] };
    });
    onNotify(`Created folder "${clean}"`);
  };

  const handleDeleteFolder = (folderName: string) => {
    commitState((prev) => {
      const currentSheets = resolvePlanSheets(prev);
      return {
        ...prev,
        folders: (prev.folders ?? []).filter((f) => f !== folderName),
        sheets: currentSheets.map((s) =>
          s.folder === folderName ? { ...s, folder: undefined } : s
        ),
      };
    });
    onNotify(`Removed folder "${folderName}" (pages kept ungrouped)`);
  };

  const handleConfirmPagePicker = (selectedPages: number[], folder?: string) => {
    const doc = state.documents.find((d) => d.id === pagePickerDocId);
    setPagePickerDocId(null);
    if (!doc) return;

    commitState((prev) => {
      const currentSheets = resolvePlanSheets(prev);
      const keptOtherDocs = currentSheets.filter((s) => s.planId !== doc.id);
      const existingByPage = new Map(
        currentSheets.filter((s) => s.planId === doc.id).map((s) => [s.page, s])
      );

      const newDocSheets: PlanSheetPage[] = selectedPages.map((pg) => {
        const existing = existingByPage.get(pg);
        if (existing) {
          return folder ? { ...existing, folder } : existing;
        }
        return {
          id: `sheet_${doc.id}_${pg}_${Math.random().toString(36).slice(2, 5)}`,
          planId: doc.id,
          page: pg,
          name: defaultSheetName(doc, pg),
          folder,
        };
      });

      const nextSheets = [...keptOtherDocs, ...newDocSheets];
      const nextFolders =
        folder && !(prev.folders ?? []).includes(folder)
          ? [...(prev.folders ?? []), folder]
          : prev.folders;
      const firstActive = newDocSheets[0] ?? nextSheets[0] ?? null;

      return {
        ...prev,
        sheets: nextSheets,
        folders: nextFolders,
        ui: {
          ...prev.ui,
          activeSheetId: firstActive?.id ?? null,
          activePlanId: firstActive?.planId ?? null,
          activePage: firstActive?.page ?? 1,
        },
      };
    });

    onNotify(`Kept ${selectedPages.length} of ${doc.pages} pages from "${doc.name}"`);
  };

  const handleRemoveActivePlan = () => {
    if (!activePlan) return;
    const removedName = activePlan.name;
    const removeId = activePlan.id;
    commitState((prev) => {
      const nextDocs = prev.documents.filter((d) => d.id !== removeId);
      const nextSheets = resolvePlanSheets(prev).filter((s) => s.planId !== removeId);
      const nextScales = { ...prev.scales };
      const nextBasis = { ...prev.scaleBasis };
      Object.keys(nextScales).forEach((k) => {
        if (k.startsWith(`${removeId}:`)) {
          delete nextScales[k];
          delete nextBasis[k];
        }
      });
      const fallback = nextSheets[0] ?? null;
      return {
        ...prev,
        documents: nextDocs,
        sheets: nextSheets,
        scales: nextScales,
        scaleBasis: nextBasis,
        labels: prev.labels.map((l) => ({
          ...l,
          shapes: l.shapes.filter((sh) => sh.planId !== removeId),
        })),
        dims: prev.dims.filter((d) => d.planId !== removeId),
        ui: {
          ...prev.ui,
          activeSheetId: fallback?.id ?? null,
          activePlanId: fallback?.planId ?? nextDocs[0]?.id ?? null,
          activePage: fallback?.page ?? 1,
        },
      };
    });
    stopTool();
    setSelectedShape(null);
    setSelectedDimId(null);
    onNotify(`Removed "${removedName}" and its tracings (Ctrl+Z to undo)`);
  };

  // Zoom around pointer or center using live zoomRef + pre-paint useLayoutEffect
  // so rapid wheel ticks never drift or read stale closure zoom values.
  const applyZoom = useCallback(
    (nextZoomRaw: number, clientPt?: [number, number]) => {
      const prevZ = zoomRef.current;
      const nextZ = Math.min(6, Math.max(0.25, +nextZoomRaw.toFixed(3)));
      const vp = viewportRef.current;
      const svg = svgRef.current;
      if (!vp || !svg || baseSize.w <= 0 || nextZ === prevZ) {
        zoomRef.current = nextZ;
        setZoom(nextZ);
        return;
      }
      const vpRect = vp.getBoundingClientRect();
      const cx = clientPt ? clientPt[0] : vpRect.left + vp.clientWidth / 2;
      const cy = clientPt ? clientPt[1] : vpRect.top + vp.clientHeight / 2;

      const pending = pendingZoomAnchorRef.current;
      let pageX: number;
      let pageY: number;
      if (pending) {
        pageX = pending.pageX + (cx - pending.cx) / prevZ;
        pageY = pending.pageY + (cy - pending.cy) / prevZ;
      } else {
        const svgRect = svg.getBoundingClientRect();
        pageX = (cx - svgRect.left) / prevZ;
        pageY = (cy - svgRect.top) / prevZ;
      }

      zoomRef.current = nextZ;
      pendingZoomAnchorRef.current = { pageX, pageY, cx, cy, nextZ };
      setZoom(nextZ);
    },
    [baseSize.w]
  );

  // Synchronously restore pointer scroll anchor before browser paint
  useLayoutEffect(() => {
    zoomRef.current = zoom;
    const anchor = pendingZoomAnchorRef.current;
    if (!anchor) return;
    pendingZoomAnchorRef.current = null;
    const vp = viewportRef.current;
    const svg = svgRef.current;
    if (!vp || !svg) return;
    const afterRect = svg.getBoundingClientRect();
    vp.scrollLeft += afterRect.left + anchor.pageX * zoom - anchor.cx;
    vp.scrollTop += afterRect.top + anchor.pageY * zoom - anchor.cy;
  }, [zoom]);

  const handleFitWidth = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || baseSize.w <= 0) return;
    applyZoom((vp.clientWidth - 28) / baseSize.w);
  }, [applyZoom, baseSize.w]);

  const updateOsnap = useCallback(
    (patch: Partial<OsnapSettings>) => {
      commitState(
        (prev) => ({
          ...prev,
          ui: {
            ...prev.ui,
            osnap: {
              ...DEFAULT_OSNAP_SETTINGS,
              ...(prev.ui?.osnap ?? {}),
              ...patch,
            },
          },
        }),
        false
      );
    },
    [commitState]
  );

  const updateAnnotations = useCallback(
    (patch: Partial<PlanAnnotationSettings>) => {
      commitState(
        (prev) => ({
          ...prev,
          ui: {
            ...prev.ui,
            annotations: {
              ...resolvePlanAnnotations(prev.ui?.annotations),
              ...patch,
            },
          },
        }),
        false
      );
    },
    [commitState]
  );

  // Lock page scroll cleanly while Focus Fullscreen mode is active
  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isFullscreen]);

  // Keyboard shortcuts (F3 Snap, F8 Ortho, Shift invert Ortho, Alt bypass Snap, Space pan, Enter finish, Esc stop / exit fullscreen, Ctrl+Z/Y, Delete)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftHeld(true);
      if (e.key === 'Alt') setAltHeld(true);
      if (e.code === 'Space' && !/^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName)) {
        setSpaceHeld(true);
      }
      if (subView !== 'canvas') return;
      const inInput = /^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName);
      if (inInput) {
        if (e.key === 'Enter' && mode === 'scaleask') {
          e.preventDefault();
          applyTwoPointScale();
        }
        return;
      }

      if (e.key === 'F3') {
        e.preventDefault();
        updateOsnap({ enabled: !osnap.enabled });
        return;
      }
      if (e.key === 'F8') {
        e.preventDefault();
        commitState(
          (prev) => ({ ...prev, ui: { ...prev.ui, ortho: !prev.ui?.ortho } }),
          false
        );
        return;
      }
      if ((e.ctrlKey || e.metaKey) && /^[zZyY]$/.test(e.key)) {
        e.preventDefault();
        if (/[yY]/.test(e.key) || e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_' || e.key === '0')) {
        if (activePlan && activeAsset) {
          e.preventDefault();
          if (e.key === '0') handleFitWidth();
          else if (e.key === '-' || e.key === '_') applyZoom(zoomRef.current / 1.15);
          else applyZoom(zoomRef.current * 1.15);
          return;
        }
      }
      if (e.key === 'Enter' && mode === 'draw') {
        e.preventDefault();
        finishShape();
        return;
      }
      if (e.key === 'Escape') {
        if (canvasMenu) {
          setCanvasMenu(null);
          return;
        }
        if (pagePickerDocId !== null) {
          setPagePickerDocId(null);
          return;
        }
        if (osnapMenuOpen) {
          setOsnapMenuOpen(false);
          return;
        }
        if (annotMenuOpen) {
          setAnnotMenuOpen(false);
          return;
        }
        if (mode === 'draw' && draftPts.length > 0) {
          setDraftPts([]);
          setRedoPts([]);
          return;
        }
        if (mode !== 'idle') {
          stopTool();
          return;
        }
        if (isFullscreen) {
          setIsFullscreen(false);
          setSelectedShape(null);
          setSelectedDimId(null);
          return;
        }
        setSelectedShape(null);
        setSelectedDimId(null);
        return;
      }
      if (e.key === 'Backspace' && draftPts.length > 0 && mode !== 'scaleask') {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDimId) {
        e.preventDefault();
        handleDeleteSelectedDim();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedShape) {
        e.preventDefault();
        handleDeleteSelectedShape();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftHeld(false);
      if (e.key === 'Alt') setAltHeld(false);
      if (e.code === 'Space') setSpaceHeld(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    subView,
    isFullscreen,
    activePlan,
    activeAsset,
    applyZoom,
    handleFitWidth,
    mode,
    osnap.enabled,
    osnapMenuOpen,
    annotMenuOpen,
    canvasMenu,
    pagePickerDocId,
    draftPts.length,
    selectedDimId,
    selectedShape,
    applyTwoPointScale,
    commitState,
    updateOsnap,
    finishShape,
    handleUndo,
    handleRedo,
    stopTool,
    handleDeleteSelectedDim,
    handleDeleteSelectedShape,
  ]);

  // Convert client pointer event into 1× page coordinates
  const clientToPage = (clientX: number, clientY: number): PlanPoint => {
    const svg = svgRef.current;
    if (!svg) return [0, 0];
    const r = svg.getBoundingClientRect();
    return [(clientX - r.left) / zoom, (clientY - r.top) / zoom];
  };

  const effectiveOrtho = orthoEnabled !== shiftHeld;

  /**
   * AutoCAD-style coordinate resolver:
   * OSNAP (Endpoint / Intersection / Midpoint / Perpendicular / Nearest) locks first when enabled
   * (unless Alt is held to temporarily bypass); otherwise falls back to Ortho snapping.
   */
  const resolveCursorPoint = (
    rawPt: PlanPoint,
    anchorPt: PlanPoint | undefined,
    allowOrtho: boolean
  ): { point: PlanPoint; snap: SnapHit | null } => {
    if (osnap.enabled && !altHeld) {
      const hit = snapIndex.query(rawPt, zoom, osnap, anchorPt);
      if (hit) return { point: hit.point, snap: hit };
    }
    return {
      point: snapOrthoPoint(rawPt, anchorPt, allowOrtho),
      snap: null,
    };
  };

  const handleCanvasContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!activePlan) return;
    setOsnapMenuOpen(false);
    setAnnotMenuOpen(false);

    let targetShape: SelectedShapeRef | null = null;
    let targetDimId: string | null = null;

    if (mode === 'idle') {
      const el = e.target as Element | null;
      const shapeEl = el?.closest('[data-shape-id]');
      const dimEl = el?.closest('[data-dim-id]');
      if (shapeEl) {
        const shId = shapeEl.getAttribute('data-shape-id');
        if (shId) {
          for (const l of state.labels) {
            if (l.shapes.some((s) => s.id === shId)) {
              targetShape = { labelId: l.id, shapeId: shId };
              setSelectedShape(targetShape);
              setSelectedDimId(null);
              break;
            }
          }
        }
      } else if (dimEl) {
        const dId = dimEl.getAttribute('data-dim-id');
        if (dId) {
          targetDimId = dId;
          setSelectedDimId(dId);
          setSelectedShape(null);
        }
      } else {
        targetShape = selectedShape;
        targetDimId = selectedDimId;
      }
    }

    const menuW = 248;
    const menuH = 310;
    const clampedX = Math.max(12, Math.min(e.clientX, window.innerWidth - menuW - 12));
    const clampedY = Math.max(12, Math.min(e.clientY, window.innerHeight - menuH - 12));
    setCanvasMenu({ x: clampedX, y: clampedY, targetShape, targetDimId });
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (canvasMenu) {
      setCanvasMenu(null);
      return;
    }
    if (dragRef.current || spaceHeld || !activePlan) return;
    const rawPt = clientToPage(e.clientX, e.clientY);
    const anchor = draftPts[draftPts.length - 1];
    const allowOrtho = effectiveOrtho && mode !== 'idle' && mode !== 'scaleask';
    const { point: snapped } = resolveCursorPoint(rawPt, anchor, allowOrtho);

    if (mode === 'dim') {
      if (draftPts.length === 0) {
        setDraftPts([snapped]);
      } else {
        const a = draftPts[0];
        commitState((prev) => ({
          ...prev,
          dims: [
            ...prev.dims,
            {
              id: `dim_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              planId: activePlan.id,
              page: activePage,
              a,
              b: snapped,
            },
          ],
        }));
        setDraftPts([]);
      }
      return;
    }

    if (mode === 'scale') {
      if (draftPts.length === 0) {
        setDraftPts([snapped]);
      } else {
        setDraftPts([draftPts[0], snapped]);
        setActiveSnap(null);
        setMode('scaleask');
      }
      return;
    }

    if (mode === 'draw' && activeLabel) {
      const work = PLAN_WORKS_BY_KEY[activeLabel.workKey];
      if (work.tool === 'count') {
        // Count pins also benefit from OSNAP (snaps cleanly to column corners/intersections if near!)
        const pinPt = snapped;
        commitState((prev) => ({
          ...prev,
          labels: prev.labels.map((l) => {
            if (l.id !== activeLabel.id) return l;
            const existing = l.shapes.find(
              (sh) =>
                sh.id === countShapeIdRef.current &&
                sh.planId === activePlan.id &&
                sh.page === activePage
            );
            if (existing) {
              return {
                ...l,
                shapes: l.shapes.map((sh) =>
                  sh.id === existing.id ? { ...sh, pts: [...sh.pts, pinPt] } : sh
                ),
              };
            }
            const nextId = `cnt_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
            countShapeIdRef.current = nextId;
            return {
              ...l,
              shapes: [
                ...l.shapes,
                { id: nextId, planId: activePlan.id, page: activePage, pts: [pinPt] },
              ],
            };
          }),
        }));
        return;
      }

      if (e.detail >= 2) {
        finishShape();
        return;
      }
      setRedoPts([]);
      setDraftPts((pts) => [...pts, snapped]);
      return;
    }

    // Idle mode: clicking blank canvas deselects
    const target = e.target as Element;
    if (!target.closest('[data-shape-id]') && !target.closest('[data-dim-id]')) {
      setSelectedShape(null);
      setSelectedDimId(null);
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (drag) {
      if (drag.kind === 'pan') {
        const vp = viewportRef.current;
        if (vp) {
          vp.scrollLeft = drag.scrollLeft - (e.clientX - drag.startX);
          vp.scrollTop = drag.scrollTop - (e.clientY - drag.startY);
        }
        return;
      }

      if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) {
        return;
      }
      const rawPt = clientToPage(e.clientX, e.clientY);
      const isFirstMove = !drag.moved;
      drag.moved = true;

      if (drag.kind === 'vertex') {
        const { point: snappedPt, snap } = resolveCursorPoint(rawPt, undefined, false);
        setActiveSnap(snap);
        commitState(
          (prev) => ({
            ...prev,
            labels: prev.labels.map((l) =>
              l.id !== drag.labelId
                ? l
                : {
                    ...l,
                    shapes: l.shapes.map((sh) =>
                      sh.id !== drag.shapeId
                        ? sh
                        : {
                            ...sh,
                            pts: sh.pts.map((p, idx) => (idx === drag.ptIndex ? snappedPt : p)),
                          }
                    ),
                  }
            ),
          }),
          isFirstMove
        );
      } else if (drag.kind === 'shapeLabel') {
        commitState(
          (prev) => ({
            ...prev,
            labels: prev.labels.map((l) =>
              l.id !== drag.labelId
                ? l
                : {
                    ...l,
                    shapes: l.shapes.map((sh) =>
                      sh.id !== drag.shapeId ? sh : { ...sh, labelPos: rawPt }
                    ),
                  }
            ),
          }),
          isFirstMove
        );
      } else if (drag.kind === 'segLabel') {
        commitState(
          (prev) => ({
            ...prev,
            labels: prev.labels.map((l) =>
              l.id !== drag.labelId
                ? l
                : {
                    ...l,
                    shapes: l.shapes.map((sh) =>
                      sh.id !== drag.shapeId
                        ? sh
                        : {
                            ...sh,
                            segLabelPos: {
                              ...(sh.segLabelPos ?? {}),
                              [drag.segIndex]: rawPt,
                            },
                          }
                    ),
                  }
            ),
          }),
          isFirstMove
        );
      } else if (drag.kind === 'dimLabel') {
        commitState(
          (prev) => ({
            ...prev,
            dims: prev.dims.map((d) => (d.id === drag.dimId ? { ...d, labelPos: rawPt } : d)),
          }),
          isFirstMove
        );
      }
      return;
    }

    if (mode !== 'idle' && mode !== 'scaleask') {
      const rawPt = clientToPage(e.clientX, e.clientY);
      const { point, snap } = resolveCursorPoint(
        rawPt,
        draftPts[draftPts.length - 1],
        effectiveOrtho
      );
      setHoverPt(point);
      setActiveSnap(snap);
    } else if (activeSnap) {
      setActiveSnap(null);
    }
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragRef.current) {
      dragRef.current = null;
      setActiveSnap(null);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const vp = viewportRef.current;
    if (!vp) return;
    if (e.button === 1 || (spaceHeld && e.button === 0)) {
      e.preventDefault();
      dragRef.current = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        scrollLeft: vp.scrollLeft,
        scrollTop: vp.scrollTop,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.kind === 'pan') {
      const vp = viewportRef.current;
      if (vp) {
        vp.scrollLeft = drag.scrollLeft - (e.clientX - drag.startX);
        vp.scrollTop = drag.scrollTop - (e.clientY - drag.startY);
      }
    }
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.kind === 'pan') {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  // Permanent capture-phase non-passive wheel listener:
  // Attached ONCE on mount using live refs so it NEVER detaches between zoom ticks or
  // after switching Canvas <-> Audit. Always blocks Chrome's Ctrl/Meta+wheel page zoom
  // while on the plan canvas (both normal mode and Focus Fullscreen, including GAS iframes).
  const hasViewport = Boolean(activePlan && activeAsset);
  const wheelCtxRef = useRef({
    subView,
    hasViewport,
    isFullscreen,
    applyZoom,
  });
  wheelCtxRef.current = { subView, hasViewport, isFullscreen, applyZoom };

  useEffect(() => {
    const onWindowWheel = (e: WheelEvent) => {
      const ctx = wheelCtxRef.current;
      if (ctx.subView !== 'canvas' || !ctx.hasViewport) return;
      if (!e.ctrlKey && !e.metaKey) return;

      // Always intercept Ctrl/Meta+wheel in capture phase so the browser page never zooms
      e.preventDefault();

      const rawDy =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 240 : e.deltaY;
      if (rawDy === 0) return;

      // Discrete mouse wheel notches (|dy| >= 45) step cleanly by 15%;
      // trackpad pinch / smooth high-res wheels scale proportionally without overshooting.
      const factor =
        Math.abs(rawDy) >= 45
          ? rawDy < 0
            ? 1.15
            : 1 / 1.15
          : Math.exp(-Math.max(-60, Math.min(60, rawDy)) * 0.008);

      const vp = viewportRef.current;
      if (vp) {
        const r = vp.getBoundingClientRect();
        const insideVp =
          e.clientX >= r.left &&
          e.clientX <= r.right &&
          e.clientY >= r.top &&
          e.clientY <= r.bottom;
        if (insideVp) {
          ctx.applyZoom(zoomRef.current * factor, [e.clientX, e.clientY]);
          return;
        }
      }
      if (ctx.isFullscreen) {
        ctx.applyZoom(zoomRef.current * factor);
      }
    };

    window.addEventListener('wheel', onWindowWheel, { passive: false, capture: true });
    return () => window.removeEventListener('wheel', onWindowWheel, { capture: true });
  }, []);

  const handleStartDraw = (cutoutMode: boolean) => {
    if (!activeLabel) return;
    if (mode === 'draw' && isCutout === cutoutMode) {
      finishShape();
      stopTool();
      return;
    }
    if (!activePlan || !activeAsset) {
      onNotify('Attach a PDF or plan image first.');
      return;
    }
    const work = PLAN_WORKS_BY_KEY[activeLabel.workKey];
    if (work.tool !== 'count' && !activeScale) {
      onNotify('Set the scale on this page first (pick 1:100 or click Set Scale).');
      return;
    }
    setMode('draw');
    setIsCutout(cutoutMode);
    setDraftPts([]);
    setRedoPts([]);
    setSelectedShape(null);
    setSelectedDimId(null);
    countShapeIdRef.current = null;
  };

  // Push Area/Length Label into Project BOQ (creates or updates linked item)
  const handleSendLabelToBoq = (ev: EvaluatedPlanLabel) => {
    if (ev.work.syncsMemberCount) {
      const target = ev.label.syncMarkTarget?.trim();
      if (!target) {
        onNotify('Pick a Target BOQ Mark first (e.g. C1, F1, B1).');
        return;
      }
      if (ev.estimateQty <= 0) {
        onNotify('Place at least 1 count pin (or enter a manual count) first.');
        return;
      }
      const updated = onSyncCountToBoqMark(target, ev.estimateQty);
      if (updated === 0) {
        onNotify(`No BOQ items found with mark "${target}". Add that mark in Calculators first.`);
      }
      return;
    }

    const payload = buildBoqItemFromPlanLabel(ev);
    if (!payload) {
      onNotify('Trace at least one scaled shape (or enter a manual quantity > 0) first.');
      return;
    }
    const boqId = onPushLabelToBoq(ev.label.id, payload, ev.label.linkedBoqItemId);
    if (boqId !== ev.label.linkedBoqItemId) {
      updateLabel(ev.label.id, { linkedBoqItemId: boqId }, false);
    }
  };

  // Export annotated PNG / PDF
  const handleExportPng = async () => {
    if (!activePlan || !activeAsset) return;
    setExporting(true);
    try {
      await downloadAnnotatedPlanPng(project, state, activePlan, activeAsset, activePage);
      onNotify(`Downloaded annotated PNG (${activePagePos.pageLabel})`);
    } catch {
      onNotify('Could not export annotated PNG');
    } finally {
      setExporting(false);
    }
  };

  const handleExportPdf = async (allTraced: boolean) => {
    if (!activePlan || !activeAsset) return;
    setExporting(true);
    try {
      if (!allTraced) {
        await downloadAnnotatedPlanPdf(project, state, activePlan, activeAsset, [activePage]);
        onNotify(`Downloaded annotated PDF (${activePagePos.pageLabel})`);
        return;
      }

      // Collect traced pages across ALL attached documents in curated Pages & Sheets order
      const tracedKeys = new Set<string>();
      if (!hideAll) {
        state.labels
          .filter((l) => !l.hidden)
          .forEach((l) =>
            l.shapes.forEach((sh) => {
              tracedKeys.add(`${sh.planId}:${sh.page}`);
            })
          );
        state.dims.forEach((d) => {
          tracedKeys.add(`${d.planId}:${d.page}`);
        });
      }

      const targets: { planId: string; page: number }[] = [];
      const seenTargets = new Set<string>();
      for (const sh of sheets) {
        const key = `${sh.planId}:${sh.page}`;
        if (tracedKeys.has(key) && !seenTargets.has(key)) {
          seenTargets.add(key);
          targets.push({ planId: sh.planId, page: sh.page });
        }
      }
      // Fallback: if nothing traced yet (or hidden), export active page
      if (targets.length === 0) {
        targets.push({ planId: activePlan.id, page: activePage });
      }

      const docMap = new Map(state.documents.map((d) => [d.id, d]));
      const entries: { docMeta: PlanDocument; asset: LoadedPlanAsset; pageNum: number }[] = [];

      for (const t of targets) {
        const doc = docMap.get(t.planId);
        if (!doc) continue;
        const storageKey = planStorageKey(doc);
        let asset = assetCacheRef.current.get(storageKey);
        if (!asset) {
          const bytes = await getPlanBytes(storageKey);
          if (!bytes) continue;
          const mime = /\.png$/i.test(doc.name)
            ? 'image/png'
            : /\.webp$/i.test(doc.name)
              ? 'image/webp'
              : 'image/jpeg';
          asset = await loadPlanAssetFromBytes(bytes, doc.kind, mime);
          assetCacheRef.current.set(storageKey, asset);
        }
        entries.push({ docMeta: doc, asset, pageNum: t.page });
      }

      if (entries.length === 0) {
        onNotify('No cached plan pages available to export.');
        return;
      }

      const uniqueDocs = new Set(entries.map((e) => e.docMeta.id)).size;
      const stem = uniqueDocs > 1 ? (project.name || 'plans') : entries[0].docMeta.name;
      await downloadAnnotatedSheetsPdf(project, state, entries, stem);
      onNotify(`Downloaded annotated PDF (${entries.length} page${entries.length === 1 ? '' : 's'})`);
    } catch {
      onNotify('Could not export annotated PDF');
    } finally {
      setExporting(false);
    }
  };

  // Live status banner text
  const statusBanner = useMemo(() => {
    if (renderStatus) return renderStatus;
    if (mode === 'scale') {
      return draftPts.length === 0
        ? 'Calibrating scale: click the first end of a known dimension on the plan. (Esc to cancel)'
        : 'Calibrating scale: click the second end of that dimension. Hold Shift to toggle Ortho.';
    }
    if (mode === 'scaleask') {
      return 'Enter the real length between your two calibration points in the calibration popup.';
    }
    if (mode === 'dim') {
      if (draftPts.length === 1 && hoverPt && activeScale) {
        const liveM = measureLengthM([draftPts[0], hoverPt], activeScale, false);
        return `Measuring: ${liveM.toFixed(2)} m — click second point to pin blue dimension. (Esc to stop)`;
      }
      return 'Measure tool: click two points to place a reference dimension (not added to BOQ). Esc stops.';
    }
    if (mode === 'draw' && activeLabel) {
      const w = PLAN_WORKS_BY_KEY[activeLabel.workKey];
      if (w.tool === 'count') {
        return `Counting "${activeLabel.name}": click each item on the plan to drop a numbered pin. Esc stops.`;
      }
      const liveDist =
        draftPts.length > 0 && hoverPt && activeScale
          ? ` (seg: ${measureLengthM([draftPts[draftPts.length - 1], hoverPt], activeScale, false).toFixed(2)} m)`
          : '';
      return `${isCutout ? 'Cut-out from' : 'Tracing'} "${activeLabel.name}"${liveDist}: click corners, right-click for Close/Stop, or press Enter to finish. F3 Snap, F8 Ortho.`;
    }
    return 'Select a label and click Draw on Plan (right-click canvas anytime for quick actions). F3 Snap, F8 Ortho, Hold Alt to bypass snap, Space+Drag pans.';
  }, [renderStatus, mode, draftPts, hoverPt, activeScale, activeLabel, isCutout]);

  // Checklist progress
  const steps = useMemo(
    () => [
      {
        done: Boolean(activePlan && activeAsset),
        title: 'Attach PDF or Plan Image',
        hint: 'Multi-page PDFs & PNG/JPG drawings saved locally.',
      },
      {
        done: Boolean(activeScale),
        title: 'Calibrate Page Scale',
        hint: 'Pick 1:100 or click 2 ends of a known dimension.',
      },
      {
        done: state.labels.length > 0,
        title: 'Create Takeoff Label',
        hint: 'Add Area, Length, or Count & choose what trade it feeds.',
      },
      {
        done: state.labels.some((l) => l.shapes.length > 0),
        title: allowBoqSync ? 'Trace & Send to BOQ' : 'Trace & Export Takeoff',
        hint: allowBoqSync
          ? 'Click corners on plan, then click Send to Project BOQ.'
          : 'Click corners on plan, then export PNG, PDF, or CSV summary.',
      },
    ],
    [activePlan, activeAsset, activeScale, state.labels, allowBoqSync]
  );
  const nextStepIdx = steps.findIndex((s) => !s.done);

  // Summary totals for Summary Sub-View
  const summaryTotals = useMemo(() => {
    const totalArea = evaluatedLabels
      .filter((e) => e.measuredUnit === 'm²')
      .reduce((acc, e) => acc + e.measuredValue, 0);
    const totalLen = evaluatedLabels
      .filter((e) => e.measuredUnit === 'm')
      .reduce((acc, e) => acc + e.measuredValue, 0);
    const totalCount = evaluatedLabels
      .filter((e) => e.measuredUnit === 'pcs')
      .reduce((acc, e) => acc + e.measuredValue, 0);
    const totalShapes = evaluatedLabels.reduce((acc, e) => acc + e.label.shapes.length, 0);
    return { totalArea, totalLen, totalCount, totalShapes };
  }, [evaluatedLabels]);

  const pageDims = useMemo(
    () =>
      activePlan
        ? state.dims.filter((d) => d.planId === activePlan.id && d.page === activePage)
        : [],
    [state.dims, activePlan, activePage]
  );

  const zoomPercent = Math.round(zoom * 100);
  const zoomOptions = useMemo(
    () => Array.from(new Set([...ZOOM_PRESETS, zoomPercent])).sort((a, b) => a - b),
    [zoomPercent]
  );

  const canUndo = undoStackRef.current.length > 0 || (draftPts.length > 0 && mode !== 'scaleask');
  const canRedo = redoStackRef.current.length > 0 || (redoPts.length > 0 && mode === 'draw');
  void historyTick;

  const activeEval = activeLabel ? evalById[activeLabel.id] : null;
  const activeWork = activeLabel ? PLAN_WORKS_BY_KEY[activeLabel.workKey] : null;

  return (
    <div className="space-y-4">
      {/* Hidden Multi-File Picker (PDF + Images) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      <input
        ref={workFileInputRef}
        type="file"
        accept=".json,.kilife.json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && onOpenWorkFile) void onOpenWorkFile(f);
          e.target.value = '';
        }}
      />

      {/* Top Studio Header (hidden in Focus Fullscreen mode so every pixel goes to the plan) */}
      {!isFullscreen && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
          <div>
            <h2 className="apple-title text-[20px] font-semibold text-[#1D1D1F]">
              Plan Takeoff Studio (PDF &amp; Drawings)
            </h2>
            <p className="mt-0.5 text-xs text-[#6E6E73]">
              Calibrate any architectural or structural plan, trace areas, wall runs, cut-outs, and column/footing counts, then push straight into your Project BOQ.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <AppleSegmentedControl<PlanSubView>
              size="sm"
              ariaLabel="Plans sub-view"
              value={subView}
              onChange={(v) => {
                if (v === 'summary') {
                  stopTool();
                  setIsFullscreen(false);
                }
                setSubView(v);
              }}
              options={[
                { value: 'canvas', label: 'Plan Canvas' },
                {
                  value: 'summary',
                  label: `Takeoff Summary (${state.labels.length})`,
                },
              ]}
            />

            {subView === 'canvas' && (
              <button
                type="button"
                onClick={() => setIsFullscreen(true)}
                className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_2px_10px_rgba(0,113,227,0.34)] ring-2 ring-[#0071E3]/20 hover:bg-[#0062C4]"
                title="Focus Fullscreen on Plans (press Esc to exit)"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Fullscreen
              </button>
            )}

            {onSaveWorkFile && (
              <button
                type="button"
                disabled={savingWorkFile}
                onClick={async () => {
                  setSavingWorkFile(true);
                  try {
                    await onSaveWorkFile();
                  } finally {
                    setSavingWorkFile(false);
                  }
                }}
                className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#EEF5FF] px-3.5 py-1.5 text-xs font-semibold text-[#005CC5] ring-1 ring-[#0071E3]/20 hover:bg-[#DCEBFF] disabled:opacity-50"
                title="Save portable .kilife.json work file (includes uploaded PDFs, scales, tracings & BOQ — saved on your PC, not cloud)"
              >
                <Save className="h-3.5 w-3.5" />
                {savingWorkFile ? 'Saving…' : 'Save Work'}
              </button>
            )}

            {onOpenWorkFile && (
              <button
                type="button"
                onClick={() => workFileInputRef.current?.click()}
                className="btn-press inline-flex items-center gap-1.5 rounded-full border border-black/[0.09] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1D1D1F] shadow-2xs hover:bg-[#FAFAFC]"
                title="Open a saved .kilife.json work file to resume plans, PDFs & tracings on any browser"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#6E6E73]" />
                Open Work
              </button>
            )}

            <button
              type="button"
              disabled={state.labels.length === 0}
              onClick={() => {
                exportPlanTakeoffCsv(project, state);
                onNotify('Exported Plan Takeoff Summary (.csv)');
              }}
              className="btn-press inline-flex items-center gap-1.5 rounded-full border border-black/[0.09] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1D1D1F] shadow-2xs hover:bg-[#FAFAFC] disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5 text-[#6E6E73]" />
              Export CSV
            </button>
          </div>
        </div>
      )}

      {subView === 'summary' ? (
        /* ── TAKEOFF SUMMARY SUB-VIEW ── */
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
            <div className="apple-hero-obsidian rounded-2xl p-4 text-white sm:p-5">
              <div className="apple-caption text-[10.5px] font-semibold uppercase text-white/60">
                Takeoff Labels
              </div>
              <div className="apple-display mt-1.5 text-[26px] font-bold">
                {state.labels.length}
              </div>
              <div className="mt-1 text-xs text-white/65">
                {summaryTotals.totalShapes} traced shape{summaryTotals.totalShapes === 1 ? '' : 's'} across {state.documents.length} plan{state.documents.length === 1 ? '' : 's'}
              </div>
            </div>
            <div className="apple-card rounded-2xl p-4 sm:p-5">
              <div className="apple-caption text-[10.5px] font-semibold uppercase text-[#6E6E73]">
                Total Traced Area
              </div>
              <div className="apple-display mt-1.5 text-[22px] font-bold text-[#1D1D1F]">
                {summaryTotals.totalArea.toFixed(2)} m²
              </div>
              <div className="mt-1 text-xs text-[#6E6E73]">Net of validated cut-outs</div>
            </div>
            <div className="apple-card rounded-2xl p-4 sm:p-5">
              <div className="apple-caption text-[10.5px] font-semibold uppercase text-[#6E6E73]">
                Total Traced Length
              </div>
              <div className="apple-display mt-1.5 text-[22px] font-bold text-[#1D1D1F]">
                {summaryTotals.totalLen.toFixed(2)} m
              </div>
              <div className="mt-1 text-xs text-[#6E6E73]">CHB walls, painting &amp; runs</div>
            </div>
            <div className="apple-card rounded-2xl p-4 sm:p-5">
              <div className="apple-caption text-[10.5px] font-semibold uppercase text-[#6E6E73]">
                Total Counted Pins
              </div>
              <div className="apple-display mt-1.5 text-[22px] font-bold text-[#1D1D1F]">
                {Math.round(summaryTotals.totalCount)} pcs
              </div>
              <div className="mt-1 text-xs text-[#6E6E73]">Columns, footings &amp; fixtures</div>
            </div>
          </div>

          {evaluatedLabels.length === 0 ? (
            <div className="apple-card rounded-2xl px-6 py-14 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F5F5F7]">
                <Layers className="h-6 w-6 text-[#86868B]" />
              </div>
              <h4 className="apple-headline mt-3 text-base font-semibold text-[#1D1D1F]">
                No Plan Takeoff Labels Yet
              </h4>
              <p className="mt-1 text-xs text-[#6E6E73]">
                Switch to Plan Canvas, attach a PDF or image plan, calibrate scale, and trace your first label.
              </p>
              <button
                type="button"
                onClick={() => setSubView('canvas')}
                className="btn-press mt-4 rounded-full bg-[#0071E3] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0062C4]"
              >
                Back to Plan Canvas
              </button>
            </div>
          ) : (
            <>
              <section className="apple-card overflow-hidden rounded-2xl">
                <div className="flex items-center justify-between border-b border-black/[0.06] bg-[#FAFAFC] px-5 py-3">
                  <h3 className="apple-headline text-sm font-semibold text-[#1D1D1F]">
                    Labels &amp; Measurements ({evaluatedLabels.length})
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-black/[0.06] bg-white text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                        <th className="px-4 py-2.5">Label</th>
                        <th className="px-3 py-2.5">Feeds Work</th>
                        <th className="px-3 py-2.5">Floor</th>
                        <th className="px-3 py-2.5 text-right">Shapes</th>
                        <th className="px-3 py-2.5 text-right">Measured</th>
                        <th className="px-3 py-2.5 text-right">Estimate Qty</th>
                        <th className="px-3 py-2.5">Source</th>
                        {allowBoqSync && <th className="px-4 py-2.5 text-right">BOQ Action</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05]">
                      {evaluatedLabels.map((ev) => (
                        <tr key={ev.label.id} className="hover:bg-[#F7F7FA]">
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2 font-semibold text-[#1D1D1F]">
                              <span
                                className="h-3 w-3 shrink-0 rounded-sm"
                                style={{ backgroundColor: ev.label.color }}
                              />
                              <span>{ev.label.name}</span>
                              {ev.label.mark && (
                                <span className="rounded bg-[#0071E3]/10 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#0071E3]">
                                  {ev.label.mark}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-[#515154]">{ev.work.label}</td>
                          <td className="px-3 py-2.5 text-[#6E6E73]">{ev.label.floor}</td>
                          <td className="px-3 py-2.5 text-right font-mono-num text-[#515154]">
                            {ev.label.shapes.length}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num text-[#515154]">
                            {ev.measuredUnit === 'pcs'
                              ? Math.round(ev.measuredValue)
                              : ev.measuredValue.toFixed(2)}{' '}
                            {ev.measuredUnit}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num font-bold text-[#1D1D1F]">
                            {ev.estimateUnit === 'pcs'
                              ? Math.round(ev.estimateQty)
                              : ev.estimateQty.toFixed(2)}{' '}
                            {ev.estimateUnit}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                ev.label.linked
                                  ? 'bg-[#EDF9F1] text-[#1D8348]'
                                  : 'bg-[#FFF4EB] text-[#B85000]'
                              }`}
                            >
                              {ev.label.linked ? 'LINKED' : 'MANUAL'}
                            </span>
                          </td>
                          {allowBoqSync && (
                            <td className="px-4 py-2.5 text-right">
                              {(ev.work.tradeId || ev.work.syncsMemberCount) && (
                                <button
                                  type="button"
                                  disabled={ev.estimateQty <= 0}
                                  onClick={() => handleSendLabelToBoq(ev)}
                                  className="btn-press inline-flex items-center gap-1 rounded-full bg-[#EEF5FF] px-2.5 py-1 text-[11px] font-semibold text-[#0071E3] hover:bg-[#DCEBFF] disabled:opacity-45"
                                >
                                  <ArrowUpRight className="h-3 w-3" />
                                  {ev.work.syncsMemberCount
                                    ? `Sync ${ev.label.syncMarkTarget || 'Mark'}`
                                    : ev.label.linkedBoqItemId &&
                                        project.items.some((i) => i.id === ev.label.linkedBoqItemId)
                                      ? 'Update BOQ'
                                      : 'Send to BOQ'}
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Every Shape Audit Table */}
              <section className="apple-card overflow-hidden rounded-2xl">
                <div className="border-b border-black/[0.06] bg-[#FAFAFC] px-5 py-3">
                  <h3 className="apple-headline text-sm font-semibold text-[#1D1D1F]">
                    Every Traced Shape Audit ({summaryTotals.totalShapes})
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-black/[0.06] bg-white text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                        <th className="px-4 py-2.5">Label</th>
                        <th className="px-3 py-2.5 text-right">#</th>
                        <th className="px-3 py-2.5">Drawing File</th>
                        <th className="px-3 py-2.5 text-right">Page</th>
                        <th className="px-3 py-2.5">Kind</th>
                        <th className="px-3 py-2.5 text-right">Measurement</th>
                        <th className="px-4 py-2.5">Review</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05]">
                      {evaluatedLabels.flatMap((ev) =>
                        ev.shapes.map((sh, idx) => {
                          const docName =
                            state.documents.find((d) => d.id === sh.shape.planId)?.name ??
                            '(missing file)';
                          return (
                            <tr key={sh.shape.id} className="hover:bg-[#F7F7FA]">
                              <td className="px-4 py-2 font-medium text-[#1D1D1F]">
                                <span
                                  className="mr-2 inline-block h-2.5 w-2.5 rounded-xs align-middle"
                                  style={{ backgroundColor: ev.label.color }}
                                />
                                {ev.label.name}
                              </td>
                              <td className="px-3 py-2 text-right font-mono-num text-[#6E6E73]">
                                {idx + 1}
                              </td>
                              <td className="max-w-[200px] truncate px-3 py-2 text-[#515154]">
                                {docName}
                              </td>
                              <td className="px-3 py-2 text-right font-mono-num text-[#6E6E73]">
                                {resolveSheetDisplayPosition(sheets, sh.shape.planId, sh.shape.page).shortLabel}
                              </td>
                              <td className="px-3 py-2 text-[#515154]">{sh.kindLabel}</td>
                              <td className="px-3 py-2 text-right font-mono-num font-semibold text-[#1D1D1F]">
                                {sh.quantity === null
                                  ? '—'
                                  : sh.unit === 'pcs'
                                    ? `${sh.quantity} pcs`
                                    : `${sh.quantity.toFixed(2)} ${sh.unit}`}
                              </td>
                              <td className="px-4 py-2">
                                {sh.issue ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#D95D08]">
                                    <AlertTriangle className="h-3 w-3" />
                                    {sh.issue}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-[#1D8348]">
                                    <CheckCircle2 className="h-3 w-3" />
                                    Verified
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      ) : (
        /* ── INTERACTIVE 3-PANE PLANSWIFT-MEETS-APPLE WORKSPACE ── */
        <div
          className={
            isFullscreen
              ? 'fixed inset-0 z-40 flex flex-col gap-3 bg-[#F5F5F7] p-3'
              : 'flex flex-col gap-3.5'
          }
        >
          {/* Prominent Open-by-Default How-to-Measure Quick Guide (visible immediately for first-time users) */}
          <AppleDisclosure isOpen={guideOpen}>
            <section className="apple-card shrink-0 rounded-2xl border border-[#0071E3]/18 bg-white px-4 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#EEF5FF] text-[#0071E3]">
                    <HelpCircle className="h-3.5 w-3.5" />
                  </span>
                  <h3 className="apple-headline text-xs font-bold uppercase tracking-wide text-[#1D1D1F]">
                    How to Measure — Quick Guide
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <div className="h-1.5 w-20 overflow-hidden rounded-full bg-black/[0.07]">
                      <div
                        className="h-full rounded-full bg-[#1D8348] transition-all duration-300"
                        style={{
                          width: `${(steps.filter((s) => s.done).length / steps.length) * 100}%`,
                        }}
                      />
                    </div>
                    <span className="font-mono-num text-[10.5px] font-semibold text-[#515154]">
                      {steps.filter((s) => s.done).length}/{steps.length} complete
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setGuideOpen(false)}
                  className="btn-press rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#6E6E73] hover:bg-black/[0.08] hover:text-[#1D1D1F]"
                  title="Hide quick guide (reopen anytime via Guide button in toolbar)"
                >
                  Hide Guide
                </button>
              </div>

              {/* 4 Scannable Actionable Steps */}
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {steps.map((st, idx) => {
                  const isNext = idx === nextStepIdx;
                  return (
                    <div
                      key={st.title}
                      className={`flex items-start gap-2.5 rounded-xl px-3 py-2.5 transition-colors ${
                        st.done
                          ? 'bg-[#F5FBF7] ring-1 ring-[#1D8348]/20'
                          : isNext
                            ? 'bg-[#EEF5FF] ring-1.5 ring-[#0071E3]/40'
                            : 'bg-[#F7F7FA] ring-1 ring-black/[0.05]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono-num text-[11px] font-bold ${
                          st.done
                            ? 'bg-[#1D8348] text-white'
                            : isNext
                              ? 'bg-[#0071E3] text-white'
                              : 'bg-black/[0.09] text-[#515154]'
                        }`}
                      >
                        {st.done ? <Check className="h-3 w-3" /> : idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-xs font-semibold text-[#1D1D1F]">{st.title}</span>
                          {!st.done && isNext && (
                            <span className="rounded-full bg-[#0071E3] px-1.5 py-[1px] text-[9px] font-bold uppercase text-white">
                              Next
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] leading-snug text-[#515154]">{st.hint}</p>

                        {/* Fixed-height action/status footer so completing a step NEVER jumps the page layout */}
                        <div className="mt-2 flex min-h-[26px] items-center">
                          {st.done ? (
                            <span className="inline-flex h-[24px] items-center gap-1 rounded-full bg-[#EDF9F1] px-2.5 text-[10.5px] font-semibold text-[#1D8348]">
                              <Check className="h-3 w-3" />
                              Done
                            </span>
                          ) : idx === 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                reattachPlanIdRef.current = null;
                                fileInputRef.current?.click();
                              }}
                              className="btn-press inline-flex h-[24px] items-center gap-1 rounded-full bg-[#0071E3] px-2.5 text-[10.5px] font-semibold text-white hover:bg-[#0062C4]"
                            >
                              <FileUp className="h-3 w-3" />
                              Attach PDF / Image
                            </button>
                          ) : idx === 1 && activePlan && activeAsset ? (
                            <button
                              type="button"
                              onClick={() => {
                                setMode('scale');
                                setDraftPts([]);
                                setSelectedShape(null);
                              }}
                              className="btn-press inline-flex h-[24px] items-center gap-1 rounded-full bg-[#D95D08] px-2.5 text-[10.5px] font-semibold text-white hover:bg-[#B84D05]"
                            >
                              <Crosshair className="h-3 w-3" />
                              Start 2-Point Scale
                            </button>
                          ) : idx === 2 ? (
                            <div className="flex flex-wrap gap-1">
                              <button
                                type="button"
                                onClick={() => handleAddLabel('area')}
                                className="btn-press inline-flex h-[24px] items-center rounded-full bg-[#0071E3] px-2 text-[10px] font-semibold text-white"
                              >
                                + Area
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAddLabel('linear')}
                                className="btn-press inline-flex h-[24px] items-center rounded-full bg-[#D95D08] px-2 text-[10px] font-semibold text-white"
                              >
                                + Length
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAddLabel('count')}
                                className="btn-press inline-flex h-[24px] items-center rounded-full bg-[#1D8348] px-2 text-[10px] font-semibold text-white"
                              >
                                + Count
                              </button>
                            </div>
                          ) : idx === 3 && activeLabel && activePlan && activeAsset ? (
                            <button
                              type="button"
                              onClick={() => handleStartDraw(false)}
                              className="btn-press inline-flex h-[24px] max-w-full items-center gap-1 truncate rounded-full bg-[#0071E3] px-2.5 text-[10.5px] font-semibold text-white hover:bg-[#0062C4]"
                            >
                              <Pencil className="h-3 w-3 shrink-0" />
                              <span className="truncate">Draw &quot;{activeLabel.name}&quot;</span>
                            </button>
                          ) : (
                            <span className="inline-flex h-[24px] items-center text-[10.5px] text-[#86868B]">
                              Complete previous step first
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Always-Visible Controls & Keyboard Shortcuts Cheat-Sheet */}
              <div className="mt-2.5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-t border-black/[0.06] pt-2 text-[10.5px] text-[#515154]">
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#1D1D1F] ring-1 ring-black/[0.08]">
                    F3
                  </kbd>
                  Snap (END/INT/MID/PER)
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#1D1D1F] ring-1 ring-black/[0.08]">
                    Alt
                  </kbd>
                  Bypass snap
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#1D1D1F] ring-1 ring-black/[0.08]">
                    F8
                  </kbd>
                  Ortho 90°
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#1D1D1F] ring-1 ring-black/[0.08]">
                    Space + Drag
                  </kbd>
                  Pan
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#1D1D1F] ring-1 ring-black/[0.08]">
                    Ctrl + Wheel
                  </kbd>
                  Zoom
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#1D1D1F] ring-1 ring-black/[0.08]">
                    Dbl-Click / Enter
                  </kbd>
                  Finish shape
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#1D1D1F] ring-1 ring-black/[0.08]">
                    Ctrl + Z
                  </kbd>
                  Undo
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#1D1D1F] ring-1 ring-black/[0.08]">
                    Esc
                  </kbd>
                  Stop / Exit Fullscreen
                </span>
              </div>
            </section>
          </AppleDisclosure>

          {/* 3-Pane Workspace Row (Pages | Plan Canvas | Labels & Inspector) */}
          <div
            className={
              isFullscreen
                ? 'flex min-h-0 flex-1 flex-col gap-3 lg:flex-row lg:items-stretch'
                : 'flex flex-col gap-4 lg:flex-row lg:items-start'
            }
          >
          {/* Left PlanSwift-Style Pages & Sheets Dock (Collapsible) */}
          <PlanPagesSidebar
            state={state}
            sheets={sheets}
            activeSheetId={activeSheet?.id ?? null}
            collapsed={pagesPanelCollapsed}
            fullscreen={isFullscreen}
            onToggleCollapse={() =>
              commitState(
                (prev) => ({
                  ...prev,
                  ui: { ...prev.ui, pagesPanelCollapsed: !prev.ui?.pagesPanelCollapsed },
                }),
                false
              )
            }
            onSelectSheet={handleSelectSheet}
            onAttachFiles={() => {
              reattachPlanIdRef.current = null;
              fileInputRef.current?.click();
            }}
            onRemoveSheet={handleRemoveSheet}
            onRenameSheet={handleRenameSheet}
            onMoveSheet={handleMoveSheet}
            onSetSheetFolder={handleSetSheetFolder}
            onCreateFolder={handleCreateFolder}
            onDeleteFolder={handleDeleteFolder}
            onOpenPagePickerForDoc={(doc) => setPagePickerDocId(doc.id)}
          />

          {/* Center Main Plan Stage */}
          <div
            className={`apple-card flex min-w-0 flex-1 flex-col rounded-2xl ${
              isFullscreen ? 'min-h-0' : ''
            }`}
          >
            {/* Plan Toolbar */}
            <div className="flex flex-wrap items-center gap-1.5 rounded-t-2xl border-b border-black/[0.06] bg-[#FAFAFC] px-3.5 py-2.5">
              {/* Attach / File Controls */}
              <button
                type="button"
                onClick={() => {
                  reattachPlanIdRef.current = null;
                  fileInputRef.current?.click();
                }}
                className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-3 py-1.5 text-xs font-semibold text-white shadow-[0_2px_6px_rgba(0,113,227,0.28)] hover:bg-[#0062C4]"
              >
                <FileUp className="h-3.5 w-3.5" />
                Attach PDF / Image
              </button>

              {activeSheet && (
                <span
                  className="max-w-[180px] truncate px-1.5 text-xs font-semibold text-[#1D1D1F]"
                  title={`${activePagePos.pageLabel} — ${activeSheet.name}`}
                >
                  {activeSheet.name}
                </span>
              )}

              {activePlan && !activeAsset && (
                <button
                  type="button"
                  onClick={() => {
                    reattachPlanIdRef.current = activePlan.id;
                    fileInputRef.current?.click();
                  }}
                  className="btn-press rounded-full bg-[#FFF4EB] px-2.5 py-1 text-xs font-semibold text-[#D95D08] hover:bg-[#FFE8D6]"
                >
                  Reattach File
                </button>
              )}

              {activePlan && (
                <>
                  <button
                    type="button"
                    onClick={handleRemoveActivePlan}
                    className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-[#FF3B30]/10 hover:text-[#D70015]"
                    title={`Remove entire file "${activePlan.name}" and its pages`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>

                  <span className="mx-0.5 h-4 w-px bg-black/[0.1]" />

                  {/* Curated Sheet Step Navigation (synced 1:1 with Pages Panel) */}
                  {sheets.length > 1 && activeSheet && (() => {
                    const sheetIdx = sheets.findIndex((s) => s.id === activeSheet.id);
                    return (
                      <div className="inline-flex items-center gap-0.5 rounded-full bg-black/[0.045] p-0.5">
                        <button
                          type="button"
                          disabled={sheetIdx <= 0}
                          onClick={() => {
                            if (sheetIdx > 0) handleSelectSheet(sheets[sheetIdx - 1]);
                          }}
                          className="btn-press rounded-full p-1 text-[#515154] hover:bg-white disabled:opacity-35"
                          title="Previous page in Pages list"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <span className="px-1.5 font-mono-num text-[11px] font-semibold text-[#1D1D1F]">
                          {sheetIdx + 1}/{sheets.length}
                        </span>
                        <button
                          type="button"
                          disabled={sheetIdx < 0 || sheetIdx >= sheets.length - 1}
                          onClick={() => {
                            if (sheetIdx >= 0 && sheetIdx < sheets.length - 1) {
                              handleSelectSheet(sheets[sheetIdx + 1]);
                            }
                          }}
                          className="btn-press rounded-full p-1 text-[#515154] hover:bg-white disabled:opacity-35"
                          title="Next page in Pages list"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })()}

                  {/* Zoom Controls */}
                  <div className="inline-flex items-center gap-0.5 rounded-full bg-black/[0.045] p-0.5">
                    <button
                      type="button"
                      disabled={zoom <= 0.25}
                      onClick={() => {
                        const lower =
                          [...ZOOM_PRESETS].reverse().find((z) => z < zoomPercent) ?? 25;
                        applyZoom(lower / 100);
                      }}
                      className="btn-press rounded-full p-1 text-[#515154] hover:bg-white disabled:opacity-35"
                      title="Zoom out"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <select
                      value={zoomPercent}
                      onChange={(e) => applyZoom(Number(e.target.value) / 100)}
                      className="bg-transparent px-1 font-mono-num text-[11px] font-semibold text-[#1D1D1F] focus:outline-none"
                      aria-label="Zoom level"
                    >
                      {zoomOptions.map((z) => (
                        <option key={z} value={z}>
                          {z}%
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={zoom >= 6}
                      onClick={() => {
                        const higher = ZOOM_PRESETS.find((z) => z > zoomPercent) ?? 600;
                        applyZoom(higher / 100);
                      }}
                      className="btn-press rounded-full p-1 text-[#515154] hover:bg-white disabled:opacity-35"
                      title="Zoom in"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={handleFitWidth}
                    className="btn-press inline-flex items-center gap-1 rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#515154] hover:bg-black/[0.08] hover:text-[#1D1D1F]"
                    title="Fit page width"
                  >
                    <Maximize2 className="h-3 w-3" />
                    Fit
                  </button>

                  <span className="mx-0.5 h-4 w-px bg-black/[0.1]" />

                  {/* Scale Calibration Controls (fixed min-widths prevent toolbar reflow/jump on apply) */}
                  <button
                    type="button"
                    onClick={() => {
                      if (mode === 'scale' || mode === 'scaleask') {
                        stopTool();
                      } else {
                        setMode('scale');
                        setDraftPts([]);
                        setSelectedShape(null);
                      }
                    }}
                    className={`btn-press inline-flex min-w-[108px] items-center justify-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${
                      mode === 'scale' || mode === 'scaleask'
                        ? 'bg-[#D95D08] text-white shadow-xs'
                        : activeScale
                          ? 'bg-[#F2F2F7] text-[#1D1D1F] hover:bg-black/[0.08]'
                          : 'bg-[#FFF4EB] text-[#D95D08] ring-1 ring-[#D95D08]/30 hover:bg-[#FFE8D6]'
                    }`}
                    title="Click 2 ends of a known written dimension to calibrate"
                  >
                    <Crosshair className="h-3.5 w-3.5 shrink-0" />
                    {mode === 'scale' || mode === 'scaleask' ? 'Cancel Scale' : 'Set Scale'}
                  </button>

                  <select
                    value=""
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (val > 0) applyStandardScaleRatio(val);
                    }}
                    className="apple-input rounded-full px-2 py-1 text-[11px] font-medium"
                    title="Pick standard metric drawing scale"
                  >
                    <option value="">1:Scale</option>
                    {STANDARD_METRIC_SCALES.map((r) => (
                      <option key={r} value={r}>
                        1:{r}
                      </option>
                    ))}
                  </select>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const v = parseFloat(customScaleInput);
                      if (v > 0) {
                        applyStandardScaleRatio(v);
                        setCustomScaleInput('');
                      }
                    }}
                    className="inline-flex items-center gap-0.5"
                  >
                    <span className="text-[11px] text-[#86868B]">1:</span>
                    <input
                      type="number"
                      min={1}
                      step="any"
                      value={customScaleInput}
                      onChange={(e) => setCustomScaleInput(e.target.value)}
                      placeholder="custom"
                      className="apple-input w-[76px] rounded-full px-2.5 py-0.5 font-mono-num text-[11px]"
                      title="Type custom metric scale (e.g. 60 for 1:60) and press Enter"
                    />
                  </form>

                  <span
                    className={`inline-flex min-w-[78px] items-center justify-center whitespace-nowrap rounded-full px-2.5 py-0.5 font-mono-num text-[10.5px] font-bold ${
                      !activeScale
                        ? 'bg-[#FFF0F0] text-[#D70015]'
                        : activeScaleBasis === 'written' || activeScaleBasis === 'bothAxes'
                          ? 'bg-[#EDF9F1] text-[#1D8348]'
                          : 'bg-[#FFF4EB] text-[#B85000]'
                    }`}
                    title={
                      activeScale
                        ? activeScaleBasis === 'written' || activeScaleBasis === 'bothAxes'
                          ? 'Calibrated from written dimension'
                          : 'Nominal PDF scale — verify with Set Scale against a written dimension'
                        : 'Set scale before tracing areas or lengths'
                    }
                  >
                    {formatScaleRatio(activeScale)}
                  </span>

                  <span className="mx-0.5 h-4 w-px bg-black/[0.1]" />

                  {/* Undo / Redo / Measure / Ortho / HideAll / Exports */}
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={handleUndo}
                    className="btn-press rounded-full p-1.5 text-[#515154] hover:bg-black/[0.06] disabled:opacity-35"
                    title="Undo (Ctrl+Z)"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canRedo}
                    onClick={handleRedo}
                    className="btn-press rounded-full p-1.5 text-[#515154] hover:bg-black/[0.06] disabled:opacity-35"
                    title="Redo (Ctrl+Y)"
                  >
                    <Redo2 className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (mode === 'dim') {
                        stopTool();
                      } else {
                        if (!activeScale) {
                          onNotify('Set page scale before using Measure.');
                          return;
                        }
                        setMode('dim');
                        setDraftPts([]);
                        setSelectedShape(null);
                      }
                    }}
                    className={`btn-press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      mode === 'dim'
                        ? 'bg-[#0071E3] text-white'
                        : 'bg-[#F2F2F7] text-[#515154] hover:bg-black/[0.08] hover:text-[#1D1D1F]'
                    }`}
                    title="Measure distance (places reference blue dimension)"
                  >
                    <Ruler className="h-3.5 w-3.5" />
                    Measure
                  </button>

                  {selectedDimId && (
                    <button
                      type="button"
                      onClick={handleDeleteSelectedDim}
                      className="btn-press rounded-full bg-[#FFF0F0] px-2.5 py-1 text-[11px] font-semibold text-[#D70015]"
                    >
                      Delete Dim
                    </button>
                  )}

                  {pageDims.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        commitState((prev) => ({
                          ...prev,
                          dims: prev.dims.filter(
                            (d) => !(d.planId === activePlan.id && d.page === activePage)
                          ),
                        }));
                        setSelectedDimId(null);
                      }}
                      className="btn-press rounded-full bg-[#F2F2F7] px-2 py-1 text-[11px] font-medium text-[#6E6E73] hover:text-[#1D1D1F]"
                      title="Clear blue reference dimensions on this page"
                    >
                      Clear Dims ({pageDims.length})
                    </button>
                  )}

                  {/* AutoCAD-style OSNAP (F3) Toggle + Popover Settings */}
                  <div ref={osnapPopoverRef} className="relative inline-flex items-center">
                    <div
                      className={`inline-flex items-center rounded-full p-0.5 transition-colors ${
                        osnap.enabled
                          ? 'bg-[#1D8348] text-white shadow-[0_1px_4px_rgba(29,131,72,0.28)]'
                          : 'bg-[#F2F2F7] text-[#515154]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => updateOsnap({ enabled: !osnap.enabled })}
                        className="btn-press inline-flex items-center gap-1 rounded-full py-0.5 pl-2.5 pr-1.5 text-[11px] font-semibold"
                        title="Toggle AutoCAD Object Snap ON/OFF (F3 · Hold Alt to bypass)"
                      >
                        <Magnet className="h-3 w-3" />
                        <span>Snap {osnap.enabled ? 'ON' : 'OFF'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setOsnapMenuOpen((v) => !v)}
                        aria-label="Configure OSNAP modes"
                        aria-expanded={osnapMenuOpen}
                        className={`btn-press rounded-full p-1 transition-colors ${
                          osnap.enabled ? 'hover:bg-white/15' : 'hover:bg-black/[0.08]'
                        }`}
                        title="Choose OSNAP modes (Endpoint, Intersection, Midpoint, Perpendicular, Nearest)"
                      >
                        <ChevronDown className="h-3 w-3" />
                      </button>
                    </div>

                    {osnapMenuOpen && (
                      <div className="apple-card absolute left-0 top-full z-40 mt-2 w-64 rounded-2xl p-3.5 shadow-[0_16px_40px_-8px_rgba(0,0,0,0.2)]">
                        <div className="mb-2.5 flex items-center justify-between">
                          <span className="apple-caption text-[10.5px] font-semibold uppercase text-[#1D1D1F]">
                            Object Snap (OSNAP · F3)
                          </span>
                          <AppleSwitch
                            accent="green"
                            checked={osnap.enabled}
                            onChange={(enabled) => updateOsnap({ enabled })}
                            ariaLabel="Enable Object Snap"
                          />
                        </div>

                        <div className="mb-2.5 rounded-xl bg-[#F5F5F7] px-2.5 py-1.5 text-[10.5px] text-[#515154]">
                          {pdfVectorCount > 0 ? (
                            <span className="flex items-center gap-1.5">
                              <span className="h-2 w-2 rounded-full bg-[#1D8348]" />
                              <strong className="font-mono-num text-[#1D1D1F]">
                                {pdfVectorCount.toLocaleString()}
                              </strong>{' '}
                              CAD PDF lines indexed
                            </span>
                          ) : (
                            <span className="flex items-center gap-1.5">
                              <span className="h-2 w-2 rounded-full bg-[#D95D08]" />
                              Raster/image sheet — snapping to traced shapes
                            </span>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          {(
                            [
                              {
                                key: 'endpoint' as const,
                                code: 'END',
                                glyph: '□',
                                label: 'Endpoint',
                                desc: 'Corners, wall ends & vertices',
                              },
                              {
                                key: 'intersection' as const,
                                code: 'INT',
                                glyph: '×',
                                label: 'Intersection',
                                desc: 'Grid crossings & wall junctions',
                              },
                              {
                                key: 'midpoint' as const,
                                code: 'MID',
                                glyph: '△',
                                label: 'Midpoint',
                                desc: 'Segment centers',
                              },
                              {
                                key: 'perpendicular' as const,
                                code: 'PER',
                                glyph: '∟',
                                label: 'Perpendicular',
                                desc: '90° snap from previous point',
                              },
                              {
                                key: 'nearest' as const,
                                code: 'NEA',
                                glyph: '⋈',
                                label: 'Nearest',
                                desc: 'Any point along an edge',
                              },
                            ] as const
                          ).map((opt) => (
                            <div
                              key={opt.key}
                              onClick={() => updateOsnap({ [opt.key]: !osnap[opt.key] })}
                              className={`flex cursor-pointer select-none items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 transition-colors hover:bg-[#F5F5F7] ${
                                !osnap.enabled ? 'opacity-50' : ''
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <span className="flex h-5 w-5 items-center justify-center rounded-md bg-[#EDF9F1] font-mono-num text-xs font-bold text-[#1D8348]">
                                  {opt.glyph}
                                </span>
                                <div>
                                  <div className="text-xs font-semibold text-[#1D1D1F]">
                                    {opt.label}{' '}
                                    <span className="font-mono-num text-[10px] font-medium text-[#86868B]">
                                      {opt.code}
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-[#6E6E73]">{opt.desc}</div>
                                </div>
                              </div>
                              <div onClick={(e) => e.stopPropagation()}>
                                <AppleSwitch
                                  accent="green"
                                  checked={osnap[opt.key]}
                                  disabled={!osnap.enabled}
                                  onChange={(val) => updateOsnap({ [opt.key]: val })}
                                  ariaLabel={opt.label}
                                />
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="mt-2.5 border-t border-black/[0.06] pt-2 text-[10px] text-[#6E6E73]">
                          Press <strong className="font-mono-num text-[#1D1D1F]">F3</strong> to toggle Snap · Hold{' '}
                          <strong className="font-mono-num text-[#1D1D1F]">Alt</strong> to bypass temporarily.
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Measurements & Annotations Settings Popover */}
                  <div ref={annotPopoverRef} className="relative inline-flex items-center">
                    <button
                      type="button"
                      onClick={() => {
                        setOsnapMenuOpen(false);
                        setAnnotMenuOpen((v) => !v);
                      }}
                      aria-label="Measurements and Annotations settings"
                      aria-expanded={annotMenuOpen}
                      className={`btn-press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        annotMenuOpen || annotations.showSegmentLengths || annotations.showLabelName || !annotations.showMeasurements
                          ? 'bg-[#EEF5FF] text-[#0071E3] ring-1 ring-[#0071E3]/25'
                          : 'bg-[#F2F2F7] text-[#515154] hover:bg-black/[0.08]'
                      }`}
                      title="Configure measurement label placement, segment lengths, size & decimals"
                    >
                      <Type className="h-3 w-3" />
                      <span>Labels</span>
                      <ChevronDown className="h-3 w-3" />
                    </button>

                    {annotMenuOpen && (
                      <div className="apple-card absolute left-0 top-full z-40 mt-2 max-h-[76vh] w-80 overflow-y-auto rounded-2xl p-3.5 shadow-[0_16px_40px_-8px_rgba(0,0,0,0.2)]">
                        <div className="mb-2.5 flex items-center justify-between gap-2">
                          <span className="apple-caption flex items-center gap-1.5 text-[10.5px] font-semibold uppercase text-[#1D1D1F]">
                            <SlidersHorizontal className="h-3 w-3 text-[#0071E3]" />
                            Measurements &amp; Export Style
                          </span>
                          <button
                            type="button"
                            onClick={() => updateAnnotations(DEFAULT_PLAN_ANNOTATION_SETTINGS)}
                            className="btn-press text-[10.5px] font-semibold text-[#0071E3] hover:underline"
                          >
                            Reset
                          </button>
                        </div>

                        <div className="space-y-1.5">
                          <div
                            onClick={() =>
                              updateAnnotations({ showMeasurements: !annotations.showMeasurements })
                            }
                            className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 hover:bg-[#F5F5F7]"
                          >
                            <div>
                              <div className="text-xs font-semibold text-[#1D1D1F]">
                                Show Measurements
                              </div>
                              <div className="text-[10px] text-[#6E6E73]">
                                Display m &amp; m² totals on canvas &amp; export
                              </div>
                            </div>
                            <div onClick={(e) => e.stopPropagation()}>
                              <AppleSwitch
                                checked={annotations.showMeasurements}
                                onChange={(showMeasurements) =>
                                  updateAnnotations({ showMeasurements })
                                }
                                ariaLabel="Show Measurements"
                              />
                            </div>
                          </div>

                          <div
                            onClick={() =>
                              updateAnnotations({ showSegmentLengths: !annotations.showSegmentLengths })
                            }
                            className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 hover:bg-[#F5F5F7]"
                          >
                            <div>
                              <div className="text-xs font-semibold text-[#1D1D1F]">
                                Show Segment Lengths
                              </div>
                              <div className="text-[10px] text-[#6E6E73]">
                                Label each leg (freely draggable in Select mode)
                              </div>
                            </div>
                            <div onClick={(e) => e.stopPropagation()}>
                              <AppleSwitch
                                checked={annotations.showSegmentLengths}
                                onChange={(showSegmentLengths) =>
                                  updateAnnotations({ showSegmentLengths })
                                }
                                ariaLabel="Show Segment Lengths"
                              />
                            </div>
                          </div>

                          <div
                            onClick={() =>
                              updateAnnotations({ showLabelName: !annotations.showLabelName })
                            }
                            className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 hover:bg-[#F5F5F7]"
                          >
                            <div>
                              <div className="text-xs font-semibold text-[#1D1D1F]">
                                Show Mark / Label Prefix
                              </div>
                              <div className="text-[10px] text-[#6E6E73]">
                                Prefix callouts like <span className="font-mono-num">WF-2 · 5.74 m</span>
                              </div>
                            </div>
                            <div onClick={(e) => e.stopPropagation()}>
                              <AppleSwitch
                                checked={annotations.showLabelName}
                                onChange={(showLabelName) =>
                                  updateAnnotations({ showLabelName })
                                }
                                ariaLabel="Show Mark or Label Prefix"
                              />
                            </div>
                          </div>
                        </div>

                        <div className="mt-2.5 space-y-2.5 border-t border-black/[0.06] pt-2.5">
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                                Label Style
                              </div>
                              <div className="grid grid-cols-2 gap-0.5 rounded-xl bg-[#F2F2F7] p-0.5">
                                {(
                                  [
                                    { id: 'halo', label: 'Clean Halo' },
                                    { id: 'pill', label: 'Pill Box' },
                                  ] as { id: PlanLabelStyle; label: string }[]
                                ).map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => updateAnnotations({ labelStyle: opt.id })}
                                    className={`btn-press rounded-lg px-1.5 py-1 text-[10.5px] font-semibold transition-colors ${
                                      annotations.labelStyle === opt.id
                                        ? 'bg-white text-[#1D1D1F] shadow-2xs'
                                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div>
                              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                                Trace Width
                              </div>
                              <div className="grid grid-cols-3 gap-0.5 rounded-xl bg-[#F2F2F7] p-0.5">
                                {(
                                  [
                                    { id: 'thin', label: 'Thin' },
                                    { id: 'normal', label: 'Med' },
                                    { id: 'bold', label: 'Bold' },
                                  ] as { id: PlanLineWidth; label: string }[]
                                ).map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => updateAnnotations({ lineWidth: opt.id })}
                                    className={`btn-press rounded-lg py-1 text-[10.5px] font-semibold transition-colors ${
                                      annotations.lineWidth === opt.id
                                        ? 'bg-white text-[#1D1D1F] shadow-2xs'
                                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div>
                            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                              Linear Label Anchor
                            </div>
                            <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#F2F2F7] p-0.5">
                              {(
                                [
                                  { id: 'longest_segment', label: 'Longest Leg' },
                                  { id: 'path_midpoint', label: 'Path Mid' },
                                  { id: 'centroid', label: 'Center' },
                                ] as { id: PlanLinearLabelAnchor; label: string }[]
                              ).map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => updateAnnotations({ linearAnchor: opt.id })}
                                  className={`btn-press rounded-lg px-1.5 py-1 text-[10.5px] font-semibold transition-colors ${
                                    annotations.linearAnchor === opt.id
                                      ? 'bg-white text-[#1D1D1F] shadow-2xs'
                                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                                Text Size
                              </div>
                              <div className="grid grid-cols-4 gap-0.5 rounded-xl bg-[#F2F2F7] p-0.5">
                                {(
                                  [
                                    { id: 'xs', label: 'XS' },
                                    { id: 'sm', label: 'S' },
                                    { id: 'md', label: 'M' },
                                    { id: 'lg', label: 'L' },
                                  ] as { id: PlanLabelFontSize; label: string }[]
                                ).map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => updateAnnotations({ fontSize: opt.id })}
                                    className={`btn-press rounded-lg py-1 text-[10.5px] font-semibold transition-colors ${
                                      annotations.fontSize === opt.id
                                        ? 'bg-white text-[#1D1D1F] shadow-2xs'
                                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div>
                              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                                Decimals
                              </div>
                              <div className="grid grid-cols-3 gap-0.5 rounded-xl bg-[#F2F2F7] p-0.5">
                                {([1, 2, 3] as const).map((dec) => (
                                  <button
                                    key={dec}
                                    type="button"
                                    onClick={() => updateAnnotations({ decimals: dec })}
                                    className={`btn-press rounded-lg py-1 font-mono-num text-[10.5px] font-semibold transition-colors ${
                                      annotations.decimals === dec
                                        ? 'bg-white text-[#1D1D1F] shadow-2xs'
                                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                                    }`}
                                  >
                                    .{Array(dec).fill('0').join('')}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div className="space-y-1 border-t border-black/[0.06] pt-2">
                            <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                              PNG / PDF Export Options
                            </div>
                            <div
                              onClick={() =>
                                updateAnnotations({
                                  includeReferenceDims: !annotations.includeReferenceDims,
                                })
                              }
                              className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-xl px-2 py-1 hover:bg-[#F5F5F7]"
                            >
                              <span className="text-[11px] font-medium text-[#1D1D1F]">
                                Include Blue Reference Dims
                              </span>
                              <div onClick={(e) => e.stopPropagation()}>
                                <AppleSwitch
                                  checked={annotations.includeReferenceDims}
                                  onChange={(includeReferenceDims) =>
                                    updateAnnotations({ includeReferenceDims })
                                  }
                                  ariaLabel="Include Blue Reference Dimensions on Export"
                                />
                              </div>
                            </div>
                            <div
                              onClick={() =>
                                updateAnnotations({
                                  includeLegendOnExport: !annotations.includeLegendOnExport,
                                })
                              }
                              className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-xl px-2 py-1 hover:bg-[#F5F5F7]"
                            >
                              <span className="text-[11px] font-medium text-[#1D1D1F]">
                                Include Title &amp; Legend Footer
                              </span>
                              <div onClick={(e) => e.stopPropagation()}>
                                <AppleSwitch
                                  checked={annotations.includeLegendOnExport}
                                  onChange={(includeLegendOnExport) =>
                                    updateAnnotations({ includeLegendOnExport })
                                  }
                                  ariaLabel="Include Title and Legend Footer on Export"
                                />
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              handleResetPageLabelPositions();
                              setAnnotMenuOpen(false);
                            }}
                            className="btn-press flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#F5F5F7] px-2.5 py-1.5 text-[11px] font-semibold text-[#515154] hover:bg-black/[0.08] hover:text-[#1D1D1F]"
                            title="Snap all manually dragged measurement callouts on this page back onto their lines/rooms"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Reset Dragged Labels on Page
                          </button>
                          <p className="px-1 text-[10px] leading-snug text-[#6E6E73]">
                            All settings above apply to both screen &amp; exports. In Select mode, drag any total, leg, or blue dimension freely before exporting.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      commitState(
                        (prev) => ({ ...prev, ui: { ...prev.ui, ortho: !prev.ui?.ortho } }),
                        false
                      )
                    }
                    className={`btn-press rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      orthoEnabled
                        ? 'bg-[#1D1D1F] text-white'
                        : 'bg-[#F2F2F7] text-[#515154] hover:bg-black/[0.08]'
                    }`}
                    title="Lock lines horizontal/vertical (F8, Shift temporarily flips)"
                  >
                    Ortho {orthoEnabled ? 'ON' : 'OFF'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      commitState(
                        (prev) => ({ ...prev, ui: { ...prev.ui, hideAll: !prev.ui?.hideAll } }),
                        false
                      );
                      setSelectedShape(null);
                    }}
                    className={`btn-press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      hideAll
                        ? 'bg-[#FFF4EB] text-[#B85000]'
                        : 'bg-[#F2F2F7] text-[#515154] hover:bg-black/[0.08]'
                    }`}
                    title="Show or hide all labels & dimensions (nothing deleted)"
                  >
                    {hideAll ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                    {hideAll ? 'Hidden' : 'Shown'}
                  </button>

                  {activeAsset && (
                    <>
                      <span className="mx-0.5 h-4 w-px bg-black/[0.1]" />
                      <button
                        type="button"
                        disabled={exporting}
                        onClick={() => void handleExportPng()}
                        className="btn-press inline-flex items-center gap-1 rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#1D1D1F] hover:bg-black/[0.08] disabled:opacity-45"
                        title="Download annotated plan page as PNG (includes Takeoff Legend & Title Block)"
                      >
                        <FileImage className="h-3 w-3 text-[#0071E3]" />
                        PNG + Legend
                      </button>
                      <button
                        type="button"
                        disabled={exporting}
                        onClick={() => void handleExportPdf(false)}
                        className="btn-press inline-flex items-center gap-1 rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#1D1D1F] hover:bg-black/[0.08] disabled:opacity-45"
                        title="Download this annotated page as PDF (includes Takeoff Legend & Title Block)"
                      >
                        <FileText className="h-3 w-3 text-[#D95D08]" />
                        Page PDF
                      </button>
                      {sheets.length > 1 && (
                        <button
                          type="button"
                          disabled={exporting}
                          onClick={() => void handleExportPdf(true)}
                          className="btn-press inline-flex items-center gap-1 rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#1D1D1F] hover:bg-black/[0.08] disabled:opacity-45"
                          title="Download all traced pages across your active sheet list into one annotated PDF with per-page Takeoff Legends"
                        >
                          <FileText className="h-3 w-3 text-[#1D8348]" />
                          All Traced PDF
                        </button>
                      )}
                    </>
                  )}
                </>
              )}

              {/* Quick Guide & Focus Fullscreen Controls (always reachable in toolbar) */}
              <div className="ml-auto flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setGuideOpen((v) => !v)}
                  className={`btn-press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    guideOpen
                      ? 'bg-[#EEF5FF] text-[#0071E3] ring-1 ring-[#0071E3]/25'
                      : 'bg-[#F2F2F7] text-[#515154] hover:bg-black/[0.08] hover:text-[#1D1D1F]'
                  }`}
                  title={guideOpen ? 'Hide How-to-Measure Guide' : 'Show How-to-Measure Guide'}
                >
                  <HelpCircle className="h-3 w-3" />
                  Guide
                </button>

                <button
                  type="button"
                  onClick={() => setIsFullscreen((v) => !v)}
                  className={`btn-press inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                    isFullscreen
                      ? 'bg-[#D95D08] text-white shadow-[0_2px_8px_rgba(217,93,8,0.34)] hover:bg-[#B85000]'
                      : 'bg-[#0071E3] text-white shadow-[0_2px_8px_rgba(0,113,227,0.34)] ring-2 ring-[#0071E3]/20 hover:bg-[#0062C4]'
                  }`}
                  title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Focus Fullscreen on Plans (Esc to exit)'}
                >
                  {isFullscreen ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" />
                      Exit Fullscreen (Esc)
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" />
                      Fullscreen
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Live Mode / Status Bar */}
            <div className="flex min-h-[36px] items-center justify-between gap-2 border-b border-black/[0.05] bg-white px-4 py-1.5 text-[11.5px] text-[#515154]">
              <span className="truncate" title={statusBanner}>
                {statusBanner}
              </span>
              {spaceHeld && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[10px] font-semibold text-[#0071E3]">
                  <Hand className="h-3 w-3" />
                  Pan Mode
                </span>
              )}
            </div>

            {/* Drawing Viewport (or Dropzone Empty State) */}
            {!activePlan || !activeAsset ? (
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files?.length) {
                    void handleFilesSelected(e.dataTransfer.files);
                  }
                }}
                className={`flex flex-col items-center justify-center rounded-b-2xl bg-[#F5F5F7]/70 px-6 py-12 text-center ${
                  isFullscreen ? 'min-h-0 flex-1' : 'min-h-[480px]'
                }`}
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white shadow-sm ring-1 ring-black/[0.06]">
                  <FileUp className="h-7 w-7 text-[#0071E3]" />
                </div>
                <h3 className="apple-headline mt-4 text-base font-semibold text-[#1D1D1F]">
                  {activePlan
                    ? `Reattach "${activePlan.name}"`
                    : 'Drop a PDF or Floor Plan Image Here'}
                </h3>
                <p className="mt-1 max-w-md text-xs text-[#6E6E73]">
                  Supports multi-page CAD PDFs (A1/A3/A4) and PNG/JPG/WebP plan images. Stored offline in your browser&apos;s IndexedDB so your scale &amp; tracings stay ready.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      reattachPlanIdRef.current = activePlan ? activePlan.id : null;
                      fileInputRef.current?.click();
                    }}
                    className="btn-press inline-flex items-center gap-2 rounded-full bg-[#0071E3] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_2px_10px_rgba(0,113,227,0.3)] hover:bg-[#0062C4]"
                  >
                    <FileUp className="h-4 w-4" />
                    {activePlan ? 'Select Original File to Reattach' : 'Choose PDF or Plan Image'}
                  </button>
                  {!activePlan && state.documents.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPagePickerDocId(state.documents[0].id)}
                      className="btn-press inline-flex items-center gap-1.5 rounded-full border border-black/[0.1] bg-white px-4 py-2.5 text-xs font-semibold text-[#1D1D1F] shadow-2xs hover:bg-[#FAFAFC]"
                    >
                      Restore Pages from &quot;{state.documents[0].name}&quot;
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div
                className={`relative flex w-full flex-col overflow-hidden rounded-b-2xl ${
                  isFullscreen ? 'min-h-0 flex-1' : 'h-[68vh] min-h-[460px]'
                }`}
              >
                {/* Floating 2-Point Scale Calibration Card (pinned over viewport so Right Inspector & layout NEVER jump) */}
                {mode === 'scaleask' && (
                  <div className="absolute right-3 top-3 z-30 w-[min(310px,calc(100%-24px))] rounded-2xl bg-white/95 p-4 shadow-[0_18px_44px_-10px_rgba(0,0,0,0.28)] ring-2 ring-[#D95D08]/40 backdrop-blur-md">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Crosshair className="h-4 w-4 shrink-0 text-[#D95D08]" />
                          <h3 className="apple-headline text-sm font-semibold text-[#1D1D1F]">
                            Calibrate {activePagePos.pageLabel} Scale
                          </h3>
                        </div>
                        {activeSheet && (
                          <div className="mt-0.5 truncate pl-5.5 text-[11px] text-[#6E6E73]">
                            {activeSheet.name}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={stopTool}
                        aria-label="Cancel scale calibration"
                        className="btn-press rounded-full p-1 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-3 space-y-3">
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-[#1D1D1F]">
                          Real length between your 2 points (mm)
                        </span>
                        <input
                          type="number"
                          min={1}
                          step="any"
                          autoFocus
                          value={scaleRealMm}
                          onChange={(e) => setScaleRealMm(e.target.value)}
                          placeholder="e.g. 3000 for 3.0 m"
                          className="apple-input rounded-xl px-3 py-2 font-mono-num text-sm font-semibold"
                        />
                        <span className="text-[10.5px] text-[#6E6E73]">
                          Tip: 1.0 m = 1000 mm · 4.5 m = 4500 mm
                        </span>
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-[#1D1D1F]">Applies to</span>
                        <select
                          value={scaleAxis}
                          onChange={(e) => setScaleAxis(e.target.value as 'both' | 'h' | 'v')}
                          className="apple-input rounded-xl px-3 py-2 text-xs font-medium"
                        >
                          <option value="both">All directions (normal CAD PDF)</option>
                          <option value="h">Horizontal only (stretched scan)</option>
                          <option value="v">Vertical only (stretched scan)</option>
                        </select>
                      </label>

                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={applyTwoPointScale}
                          className="btn-press flex-1 rounded-full bg-[#0071E3] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0062C4]"
                        >
                          Apply Scale
                        </button>
                        <button
                          type="button"
                          onClick={stopTool}
                          className="btn-press rounded-full bg-[#F2F2F7] px-3.5 py-2 text-xs font-semibold text-[#515154] hover:bg-black/[0.08]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div
                  ref={viewportRef}
                  onPointerDown={handleViewportPointerDown}
                  onPointerMove={handleViewportPointerMove}
                  onPointerUp={handleViewportPointerUp}
                  onPointerCancel={handleViewportPointerUp}
                  onContextMenu={handleCanvasContextMenu}
                  className="relative min-h-0 w-full flex-1 overflow-auto bg-[#E5E5EA] p-4"
                  style={{
                    cursor: spaceHeld
                      ? 'grab'
                      : mode === 'draw' || mode === 'scale' || mode === 'dim'
                        ? 'crosshair'
                        : 'default',
                  }}
                >
                <div
                  className="relative mx-auto bg-white shadow-[0_8px_30px_rgba(0,0,0,0.16)] ring-1 ring-black/[0.08]"
                  style={{
                    width: baseSize.w > 0 ? `${baseSize.w * zoom}px` : undefined,
                    height: baseSize.h > 0 ? `${baseSize.h * zoom}px` : undefined,
                  }}
                >
                  <canvas
                    ref={canvasRef}
                    className="block"
                    style={{
                      width: baseSize.w > 0 ? '100%' : undefined,
                      height: baseSize.h > 0 ? '100%' : undefined,
                    }}
                  />
                  <svg
                    ref={svgRef}
                    onClick={handleSvgClick}
                    onDoubleClick={(e) => {
                      // Shape finishing runs once on click (e.detail >= 2); prevent browser text selection only
                      if (mode === 'draw') e.preventDefault();
                    }}
                    onPointerMove={handleSvgPointerMove}
                    onPointerUp={handleSvgPointerUp}
                    onPointerCancel={handleSvgPointerUp}
                    onPointerLeave={() => {
                      if (!dragRef.current) {
                        setHoverPt(null);
                        setActiveSnap(null);
                      }
                    }}
                    className="absolute inset-0 select-none"
                    style={{
                      width: baseSize.w > 0 ? `${baseSize.w * zoom}px` : '100%',
                      height: baseSize.h > 0 ? `${baseSize.h * zoom}px` : '100%',
                    }}
                  >
                    {/* All Labels' Shapes on Active Page */}
                    {state.labels.map((label) => {
                      const work = PLAN_WORKS_BY_KEY[label.workKey];
                      const forceVisible = mode === 'draw' && activeLabel?.id === label.id;
                      if ((hideAll || label.hidden) && !forceVisible) return null;

                      let pinNo = 0;
                      return label.shapes
                        .filter((sh) => sh.planId === activePlan.id && sh.page === activePage)
                        .map((sh) => {
                          const isSel =
                            selectedShape?.labelId === label.id &&
                            selectedShape?.shapeId === sh.id;
                          const scaledPts = sh.pts.map(
                            (p) => [p[0] * zoom, p[1] * zoom] as [number, number]
                          );
                          const polyStr = scaledPts
                            .map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`)
                            .join(' ');

                          const selectThis = (e: React.MouseEvent) => {
                            if (mode !== 'idle') return;
                            e.stopPropagation();
                            setSelectedShape({ labelId: label.id, shapeId: sh.id });
                            setSelectedDimId(null);
                            if (activeLabel?.id !== label.id) {
                              commitState(
                                (prev) => ({
                                  ...prev,
                                  ui: { ...prev.ui, activeLabelId: label.id },
                                }),
                                false
                              );
                            }
                          };

                          if (work.tool === 'count') {
                            return (
                              <g key={sh.id} data-shape-id={sh.id} onClick={selectThis}>
                                {scaledPts.map((pt, idx) => {
                                  pinNo++;
                                  return (
                                    <g key={idx} className="cursor-pointer">
                                      <circle
                                        cx={pt[0]}
                                        cy={pt[1]}
                                        r={isSel ? 11 : 9}
                                        fill={label.color}
                                        stroke="#ffffff"
                                        strokeWidth={2}
                                      />
                                      <text
                                        x={pt[0]}
                                        y={pt[1]}
                                        textAnchor="middle"
                                        dominantBaseline="central"
                                        fill="#ffffff"
                                        fontSize={isSel ? 10 : 9}
                                        fontWeight={700}
                                        pointerEvents="none"
                                      >
                                        {pinNo}
                                      </text>
                                    </g>
                                  );
                                })}
                              </g>
                            );
                          }

                          const baseFontPx = annotationFontPx(annotations.fontSize);
                          const segFontPx = Math.max(8, baseFontPx - 2);
                          const lineMult = annotationLineWidthMult(annotations.lineWidth);
                          const isAreaTool = work.tool === 'area';
                          const isPillStyle = annotations.labelStyle === 'pill';

                          const linearInfo = !isAreaTool
                            ? computeLinearLabelAnchor(sh.pts, annotations.linearAnchor)
                            : null;
                          const defaultAnchorPage: PlanPoint = isAreaTool
                            ? computePolygonLabelAnchor(sh.pts)
                            : linearInfo!.anchor;
                          const defaultNormal: PlanPoint = linearInfo ? linearInfo.normal : [0, -1];
                          const defaultOffsetPx = isAreaTool
                            ? 0
                            : annotations.linearAnchor === 'centroid'
                              ? 10
                              : annotations.showSegmentLengths && sh.pts.length >= 3
                                ? 14
                                : 12;

                          const tx = sh.labelPos
                            ? sh.labelPos[0] * zoom
                            : defaultAnchorPage[0] * zoom +
                              (annotations.linearAnchor === 'centroid' && !isAreaTool
                                ? 0
                                : defaultNormal[0] * defaultOffsetPx);
                          const ty = sh.labelPos
                            ? sh.labelPos[1] * zoom
                            : defaultAnchorPage[1] * zoom +
                              (annotations.linearAnchor === 'centroid' && !isAreaTool
                                ? -defaultOffsetPx
                                : defaultNormal[1] * defaultOffsetPx);

                          const leaderStartPage =
                            sh.labelPos && annotations.showMeasurements
                              ? computeShapeLeaderStart(sh.pts, isAreaTool ? 'area' : 'linear', sh.labelPos)
                              : null;
                          const leaderX = leaderStartPage ? leaderStartPage[0] * zoom : 0;
                          const leaderY = leaderStartPage ? leaderStartPage[1] * zoom : 0;
                          const showLeader =
                            Boolean(leaderStartPage) && Math.hypot(leaderX - tx, leaderY - ty) > 12;

                          const labelText =
                            activeScale && annotations.showMeasurements
                              ? formatPlanMeasurementLabel({
                                  value: isAreaTool
                                    ? measureAreaSqm(sh.pts, activeScale)
                                    : measureLengthM(sh.pts, activeScale, false),
                                  unit: isAreaTool ? 'm²' : 'm',
                                  neg: isAreaTool ? sh.neg : false,
                                  labelMark: label.mark,
                                  labelName: label.name,
                                  annotations,
                                })
                              : null;

                          const segmentMeasures =
                            activeScale &&
                            annotations.showSegmentLengths &&
                            sh.pts.length >= 3
                              ? computeSegmentMeasurements(sh.pts, activeScale, isAreaTool)
                              : [];

                          return (
                            <g key={sh.id} data-shape-id={sh.id}>
                              {isAreaTool ? (
                                <polygon
                                  points={polyStr}
                                  fill={sh.neg ? '#ffffff' : label.color}
                                  fillOpacity={sh.neg ? 0.78 : isSel ? 0.42 : 0.24}
                                  stroke={label.color}
                                  strokeWidth={(isSel ? 3.5 : 2) * lineMult}
                                  strokeDasharray={sh.neg ? '6 4' : undefined}
                                  onClick={selectThis}
                                  className={mode === 'idle' ? 'cursor-pointer' : undefined}
                                />
                              ) : (
                                <polyline
                                  points={polyStr}
                                  fill="none"
                                  stroke={label.color}
                                  strokeWidth={(isSel ? 5.2 : 3.2) * lineMult}
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  onClick={selectThis}
                                  className={mode === 'idle' ? 'cursor-pointer' : undefined}
                                />
                              )}

                              {showLeader && labelText && (
                                <line
                                  x1={leaderX}
                                  y1={leaderY}
                                  x2={tx}
                                  y2={ty}
                                  stroke={label.color}
                                  strokeWidth={1.1}
                                  strokeDasharray="3 3"
                                  pointerEvents="none"
                                />
                              )}

                              {/* Optional Per-Segment Leg Dimensions (Freely Draggable in Select Mode!) */}
                              {segmentMeasures.map((seg) => {
                                const customPos = sh.segLabelPos?.[seg.index];
                                const minPx = isAreaTool ? 24 : 18;
                                if (!customPos && seg.rawLen * zoom < minPx) return null;
                                const flipForAnchor =
                                  !isAreaTool &&
                                  !sh.labelPos &&
                                  annotations.showMeasurements &&
                                  linearInfo?.segmentIndex === seg.index;
                                const sign = flipForAnchor ? -1 : 1;
                                const off = isAreaTool ? 9 : 11;
                                const sx = customPos
                                  ? customPos[0] * zoom
                                  : seg.mid[0] * zoom + seg.normal[0] * off * sign;
                                const sy = customPos
                                  ? customPos[1] * zoom
                                  : seg.mid[1] * zoom + seg.normal[1] * off * sign;
                                const segTxt = `${seg.lengthM.toFixed(annotations.decimals)} m`;
                                const segPillW = segTxt.length * segFontPx * 0.58 + segFontPx * 0.8;
                                const segPillH = segFontPx * 1.44;
                                const segLeaderPt = customPos
                                  ? nearestPointOnSegment(customPos, seg.a, seg.b)
                                  : null;
                                const segLeaderX = segLeaderPt ? segLeaderPt[0] * zoom : 0;
                                const segLeaderY = segLeaderPt ? segLeaderPt[1] * zoom : 0;
                                const showSegLeader =
                                  Boolean(segLeaderPt) &&
                                  Math.hypot(segLeaderX - sx, segLeaderY - sy) > 12;

                                return (
                                  <g key={seg.index}>
                                    {showSegLeader && (
                                      <line
                                        x1={segLeaderX}
                                        y1={segLeaderY}
                                        x2={sx}
                                        y2={sy}
                                        stroke={label.color}
                                        strokeOpacity={0.7}
                                        strokeWidth={0.9}
                                        strokeDasharray="2.5 2.5"
                                        pointerEvents="none"
                                      />
                                    )}
                                    <g
                                      onPointerDown={(e) => {
                                        if (mode !== 'idle' || e.button !== 0) return;
                                        e.stopPropagation();
                                        svgRef.current?.setPointerCapture(e.pointerId);
                                        dragRef.current = {
                                          kind: 'segLabel',
                                          labelId: label.id,
                                          shapeId: sh.id,
                                          segIndex: seg.index,
                                          moved: false,
                                          startX: e.clientX,
                                          startY: e.clientY,
                                        };
                                      }}
                                      style={{
                                        cursor: mode === 'idle' ? 'move' : 'default',
                                        pointerEvents: mode === 'idle' ? 'auto' : 'none',
                                      }}
                                    >
                                      <title>Drag to move segment label</title>
                                      {isPillStyle && (
                                        <rect
                                          x={sx - segPillW / 2}
                                          y={sy - segPillH / 2}
                                          width={segPillW}
                                          height={segPillH}
                                          rx={segPillH * 0.35}
                                          fill="rgba(255,255,255,0.92)"
                                          stroke="rgba(0,0,0,0.14)"
                                          strokeWidth={0.75}
                                        />
                                      )}
                                      <text
                                        x={sx}
                                        y={sy}
                                        textAnchor="middle"
                                        dominantBaseline="central"
                                        fontSize={segFontPx}
                                        fontWeight={600}
                                        fill="#515154"
                                        stroke={isPillStyle ? 'none' : '#ffffff'}
                                        strokeWidth={isPillStyle ? 0 : 3.2}
                                        paintOrder="stroke"
                                      >
                                        {segTxt}
                                      </text>
                                    </g>
                                  </g>
                                );
                              })}

                              {labelText && (() => {
                                const pillW = labelText.length * baseFontPx * 0.59 + baseFontPx * 0.9;
                                const pillH = baseFontPx * 1.48;
                                return (
                                  <g
                                    onPointerDown={(e) => {
                                      if (mode !== 'idle' || e.button !== 0) return;
                                      e.stopPropagation();
                                      svgRef.current?.setPointerCapture(e.pointerId);
                                      dragRef.current = {
                                        kind: 'shapeLabel',
                                        labelId: label.id,
                                        shapeId: sh.id,
                                        moved: false,
                                        startX: e.clientX,
                                        startY: e.clientY,
                                      };
                                    }}
                                    style={{
                                      cursor: mode === 'idle' ? 'move' : 'default',
                                      pointerEvents: mode === 'idle' ? 'auto' : 'none',
                                    }}
                                  >
                                    <title>Drag to move measurement label (right-click shape to reset)</title>
                                    {isPillStyle && (
                                      <rect
                                        x={tx - pillW / 2}
                                        y={ty - pillH / 2}
                                        width={pillW}
                                        height={pillH}
                                        rx={pillH * 0.35}
                                        fill="rgba(255,255,255,0.94)"
                                        stroke="rgba(0,0,0,0.16)"
                                        strokeWidth={0.85}
                                      />
                                    )}
                                    <text
                                      x={tx}
                                      y={ty}
                                      textAnchor="middle"
                                      dominantBaseline="central"
                                      fontSize={baseFontPx}
                                      fontWeight={700}
                                      fill="#1D1D1F"
                                      stroke={isPillStyle ? 'none' : '#ffffff'}
                                      strokeWidth={isPillStyle ? 0 : 3.6}
                                      paintOrder="stroke"
                                    >
                                      {labelText}
                                    </text>
                                  </g>
                                );
                              })()}

                              {/* Draggable Corner Vertex Handles when Selected */}
                              {isSel &&
                                mode === 'idle' &&
                                scaledPts.map((pt, idx) => (
                                  <circle
                                    key={idx}
                                    cx={pt[0]}
                                    cy={pt[1]}
                                    r={6}
                                    fill="#ffffff"
                                    stroke={label.color}
                                    strokeWidth={2.5}
                                    className="cursor-move"
                                    onPointerDown={(e) => {
                                      if (e.button !== 0) return;
                                      e.stopPropagation();
                                      svgRef.current?.setPointerCapture(e.pointerId);
                                      dragRef.current = {
                                        kind: 'vertex',
                                        labelId: label.id,
                                        shapeId: sh.id,
                                        ptIndex: idx,
                                        moved: false,
                                        startX: e.clientX,
                                        startY: e.clientY,
                                      };
                                    }}
                                  />
                                ))}
                            </g>
                          );
                        });
                    })}

                    {/* Ad-hoc Blue Reference Dimensions */}
                    {activeScale &&
                      !hideAll &&
                      pageDims.map((d) => {
                        const ax = d.a[0] * zoom;
                        const ay = d.a[1] * zoom;
                        const bx = d.b[0] * zoom;
                        const by = d.b[1] * zoom;
                        const tx = d.labelPos ? d.labelPos[0] * zoom : (ax + bx) / 2;
                        const ty = d.labelPos ? d.labelPos[1] * zoom : (ay + by) / 2 - 9;
                        const isSel = selectedDimId === d.id;
                        return (
                          <g key={d.id} data-dim-id={d.id}>
                            <line
                              x1={ax}
                              y1={ay}
                              x2={bx}
                              y2={by}
                              stroke="transparent"
                              strokeWidth={12}
                              className={mode === 'idle' ? 'cursor-pointer' : undefined}
                              onClick={(e) => {
                                if (mode !== 'idle') return;
                                e.stopPropagation();
                                setSelectedDimId(d.id);
                                setSelectedShape(null);
                              }}
                            />
                            {isSel && (
                              <line
                                x1={ax}
                                y1={ay}
                                x2={bx}
                                y2={by}
                                stroke="#FF9F0A"
                                strokeWidth={7}
                                strokeOpacity={0.55}
                                pointerEvents="none"
                              />
                            )}
                            <line
                              x1={ax}
                              y1={ay}
                              x2={bx}
                              y2={by}
                              stroke="#005CC5"
                              strokeWidth={isSel ? 2.5 : 1.7}
                              pointerEvents="none"
                            />
                            <circle cx={ax} cy={ay} r={3.2} fill="#005CC5" pointerEvents="none" />
                            <circle cx={bx} cy={by} r={3.2} fill="#005CC5" pointerEvents="none" />
                            {(() => {
                              const dimFontPx = annotationFontPx(annotations.fontSize);
                              const dimTxt = `${measureLengthM([d.a, d.b], activeScale, false).toFixed(annotations.decimals)} m`;
                              const dimPill = annotations.labelStyle === 'pill';
                              const dimPillW = dimTxt.length * dimFontPx * 0.59 + dimFontPx * 0.9;
                              const dimPillH = dimFontPx * 1.48;
                              return (
                                <g
                                  style={{
                                    cursor: mode === 'idle' ? 'move' : 'default',
                                    pointerEvents: mode === 'idle' ? 'auto' : 'none',
                                  }}
                                  onPointerDown={(e) => {
                                    if (mode !== 'idle' || e.button !== 0) return;
                                    e.stopPropagation();
                                    svgRef.current?.setPointerCapture(e.pointerId);
                                    dragRef.current = {
                                      kind: 'dimLabel',
                                      dimId: d.id,
                                      moved: false,
                                      startX: e.clientX,
                                      startY: e.clientY,
                                    };
                                  }}
                                >
                                  <title>Drag to move reference dimension label</title>
                                  {dimPill && (
                                    <rect
                                      x={tx - dimPillW / 2}
                                      y={ty - dimPillH / 2}
                                      width={dimPillW}
                                      height={dimPillH}
                                      rx={dimPillH * 0.35}
                                      fill="rgba(255,255,255,0.94)"
                                      stroke="rgba(0,92,197,0.22)"
                                      strokeWidth={0.85}
                                    />
                                  )}
                                  <text
                                    x={tx}
                                    y={ty}
                                    textAnchor="middle"
                                    dominantBaseline="central"
                                    fontSize={dimFontPx}
                                    fontWeight={700}
                                    fill="#005CC5"
                                    stroke={dimPill ? 'none' : '#ffffff'}
                                    strokeWidth={dimPill ? 0 : 3.6}
                                    paintOrder="stroke"
                                  >
                                    {dimTxt}
                                  </text>
                                </g>
                              );
                            })()}
                          </g>
                        );
                      })}

                    {/* Live In-Progress Drafting Geometry + Rubber-Band Preview */}
                    {draftPts.length > 0 && (() => {
                      const col =
                        mode === 'draw' && activeLabel
                          ? activeLabel.color
                          : mode === 'dim'
                            ? '#005CC5'
                            : '#D70015';
                      const pts = draftPts.map(
                        (p) => [p[0] * zoom, p[1] * zoom] as [number, number]
                      );
                      const last = pts[pts.length - 1];
                      const previewPt =
                        hoverPt && mode !== 'scaleask'
                          ? ([hoverPt[0] * zoom, hoverPt[1] * zoom] as [number, number])
                          : null;
                      return (
                        <g pointerEvents="none">
                          <polyline
                            points={pts.map((p) => `${p[0]},${p[1]}`).join(' ')}
                            fill="none"
                            stroke={col}
                            strokeWidth={2.5}
                            strokeDasharray="7 4"
                          />
                          {previewPt && (
                            <line
                              x1={last[0]}
                              y1={last[1]}
                              x2={previewPt[0]}
                              y2={previewPt[1]}
                              stroke={col}
                              strokeWidth={1.7}
                              strokeDasharray="4 4"
                            />
                          )}
                          {pts.map((p, i) => (
                            <circle key={i} cx={p[0]} cy={p[1]} r={4} fill={col} stroke="#fff" strokeWidth={1.2} />
                          ))}
                        </g>
                      );
                    })()}

                    {/* AutoCAD-style OSNAP Visual Glyph (END □, INT ×, MID △, PER ∟, NEA ⋈) */}
                    {activeSnap && (() => {
                      const sx = activeSnap.point[0] * zoom;
                      const sy = activeSnap.point[1] * zoom;
                      const gCol = '#16A34A';
                      return (
                        <g pointerEvents="none">
                          {activeSnap.kind === 'endpoint' && (
                            <>
                              <rect
                                x={sx - 6}
                                y={sy - 6}
                                width={12}
                                height={12}
                                fill="none"
                                stroke="#ffffff"
                                strokeWidth={4}
                              />
                              <rect
                                x={sx - 6}
                                y={sy - 6}
                                width={12}
                                height={12}
                                fill="none"
                                stroke={gCol}
                                strokeWidth={2.2}
                              />
                            </>
                          )}
                          {activeSnap.kind === 'intersection' && (
                            <>
                              <path
                                d={`M ${sx - 6} ${sy - 6} L ${sx + 6} ${sy + 6} M ${sx + 6} ${sy - 6} L ${sx - 6} ${sy + 6}`}
                                stroke="#ffffff"
                                strokeWidth={4.5}
                                strokeLinecap="round"
                              />
                              <path
                                d={`M ${sx - 6} ${sy - 6} L ${sx + 6} ${sy + 6} M ${sx + 6} ${sy - 6} L ${sx - 6} ${sy + 6}`}
                                stroke={gCol}
                                strokeWidth={2.3}
                                strokeLinecap="round"
                              />
                            </>
                          )}
                          {activeSnap.kind === 'midpoint' && (
                            <>
                              <polygon
                                points={`${sx},${sy - 7} ${sx + 7},${sy + 5} ${sx - 7},${sy + 5}`}
                                fill="none"
                                stroke="#ffffff"
                                strokeWidth={4}
                                strokeLinejoin="round"
                              />
                              <polygon
                                points={`${sx},${sy - 7} ${sx + 7},${sy + 5} ${sx - 7},${sy + 5}`}
                                fill="none"
                                stroke={gCol}
                                strokeWidth={2.2}
                                strokeLinejoin="round"
                              />
                            </>
                          )}
                          {activeSnap.kind === 'perpendicular' && (
                            <>
                              <path
                                d={`M ${sx - 5} ${sy - 7} L ${sx - 5} ${sy + 5} L ${sx + 7} ${sy + 5} M ${sx - 5} ${sy - 1} L ${sx + 1} ${sy - 1} L ${sx + 1} ${sy + 5}`}
                                fill="none"
                                stroke="#ffffff"
                                strokeWidth={4}
                                strokeLinejoin="round"
                              />
                              <path
                                d={`M ${sx - 5} ${sy - 7} L ${sx - 5} ${sy + 5} L ${sx + 7} ${sy + 5} M ${sx - 5} ${sy - 1} L ${sx + 1} ${sy - 1} L ${sx + 1} ${sy + 5}`}
                                fill="none"
                                stroke={gCol}
                                strokeWidth={2.1}
                                strokeLinejoin="round"
                              />
                            </>
                          )}
                          {activeSnap.kind === 'nearest' && (
                            <>
                              <polygon
                                points={`${sx - 6},${sy - 6} ${sx + 6},${sy - 6} ${sx - 6},${sy + 6} ${sx + 6},${sy + 6}`}
                                fill="none"
                                stroke="#ffffff"
                                strokeWidth={3.8}
                                strokeLinejoin="round"
                              />
                              <polygon
                                points={`${sx - 6},${sy - 6} ${sx + 6},${sy - 6} ${sx - 6},${sy + 6} ${sx + 6},${sy + 6}`}
                                fill="none"
                                stroke={gCol}
                                strokeWidth={2}
                                strokeLinejoin="round"
                              />
                            </>
                          )}
                          {/* Crisp Micro Snap Code Pill */}
                          <rect
                            x={sx + 9}
                            y={sy - 20}
                            width={30}
                            height={15}
                            rx={4}
                            fill="rgba(29,29,31,0.88)"
                          />
                          <text
                            x={sx + 24}
                            y={sy - 12.5}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill="#4ADE80"
                            fontSize={9}
                            fontWeight={700}
                            fontFamily="ui-monospace, SFMono-Regular, monospace"
                          >
                            {activeSnap.code}
                          </text>
                        </g>
                      );
                    })()}
                  </svg>
                </div>
                </div>
              </div>
            )}

            {/* PlanSwift-Style Right-Click Canvas Context Menu */}
            {canvasMenu && (() => {
              const targetShapeObj = canvasMenu.targetShape
                ? (() => {
                    const lbl = state.labels.find((l) => l.id === canvasMenu.targetShape?.labelId);
                    const shp = lbl?.shapes.find((s) => s.id === canvasMenu.targetShape?.shapeId);
                    return lbl && shp ? { label: lbl, shape: shp } : null;
                  })()
                : null;
              const targetDimObj = canvasMenu.targetDimId
                ? state.dims.find((d) => d.id === canvasMenu.targetDimId) ?? null
                : null;
              const closeMenu = () => setCanvasMenu(null);

              return (
                <div
                  ref={canvasMenuRef}
                  onContextMenu={(e) => e.preventDefault()}
                  style={{ left: canvasMenu.x, top: canvasMenu.y }}
                  className="apple-card fixed z-50 w-60 rounded-2xl border border-black/[0.08] bg-white/95 p-1.5 shadow-[0_18px_48px_-10px_rgba(0,0,0,0.28)] backdrop-blur-xl"
                >
                  {mode === 'draw' && activeLabel && activeWork ? (
                    <>
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                        <span className="truncate text-[10.5px] font-bold uppercase tracking-wide text-[#6E6E73]">
                          {isCutout
                            ? 'Cut-out'
                            : activeWork.tool === 'area'
                              ? 'Drawing Area'
                              : activeWork.tool === 'linear'
                                ? 'Drawing Linear'
                                : 'Counting'}{' '}
                          · {activeLabel.name}
                        </span>
                        {activeWork.tool !== 'count' && (
                          <span className="shrink-0 rounded-full bg-[#F2F2F7] px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-[#515154]">
                            {draftPts.length} pt{draftPts.length === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>
                      <div className="my-1 border-t border-black/[0.06]" />

                      {activeWork.tool === 'area' && (
                        <>
                          <button
                            type="button"
                            disabled={draftPts.length < 3}
                            onClick={() => {
                              finishShapeWithOptions();
                              closeMenu();
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold text-[#1D8348] hover:bg-[#EDF9F1] disabled:opacity-40"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Check className="h-3.5 w-3.5" />
                              Close &amp; Finish Area
                            </span>
                            <span className="font-mono-num text-[10px] text-[#86868B]">Enter</span>
                          </button>
                          <button
                            type="button"
                            disabled={draftPts.length < 3}
                            onClick={() => {
                              finishShapeWithOptions({ stopAfter: true });
                              closeMenu();
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#1D1D1F] hover:bg-[#F2F2F7] disabled:opacity-40"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#0071E3]" />
                            Close &amp; Stop Drawing
                          </button>
                        </>
                      )}

                      {activeWork.tool === 'linear' && (
                        <>
                          <button
                            type="button"
                            disabled={draftPts.length < 2}
                            onClick={() => {
                              finishShapeWithOptions();
                              closeMenu();
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold text-[#1D8348] hover:bg-[#EDF9F1] disabled:opacity-40"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Check className="h-3.5 w-3.5" />
                              Finish Linear Run
                            </span>
                            <span className="font-mono-num text-[10px] text-[#86868B]">Enter</span>
                          </button>
                          <button
                            type="button"
                            disabled={draftPts.length < 3}
                            onClick={() => {
                              finishShapeWithOptions({ closeLoop: true });
                              closeMenu();
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#1D1D1F] hover:bg-[#F2F2F7] disabled:opacity-40"
                          >
                            <Target className="h-3.5 w-3.5 text-[#0071E3]" />
                            Close Loop &amp; Finish
                          </button>
                          <button
                            type="button"
                            disabled={draftPts.length < 2}
                            onClick={() => {
                              finishShapeWithOptions({ stopAfter: true });
                              closeMenu();
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#1D1D1F] hover:bg-[#F2F2F7] disabled:opacity-40"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#0071E3]" />
                            Finish &amp; Stop Drawing
                          </button>
                        </>
                      )}

                      {activeWork.tool !== 'count' ? (
                        <>
                          <button
                            type="button"
                            disabled={draftPts.length === 0}
                            onClick={() => {
                              handleUndo();
                              closeMenu();
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#1D1D1F] hover:bg-[#F2F2F7] disabled:opacity-40"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Undo2 className="h-3.5 w-3.5 text-[#6E6E73]" />
                              Undo Last Point
                            </span>
                            <span className="font-mono-num text-[10px] text-[#86868B]">Bksp</span>
                          </button>
                          <button
                            type="button"
                            disabled={draftPts.length === 0}
                            onClick={() => {
                              setDraftPts([]);
                              setRedoPts([]);
                              closeMenu();
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#B85000] hover:bg-[#FFF4EB] disabled:opacity-40"
                          >
                            <X className="h-3.5 w-3.5" />
                            Cancel Current Shape
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={!canUndo}
                          onClick={() => {
                            handleUndo();
                            closeMenu();
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#1D1D1F] hover:bg-[#F2F2F7] disabled:opacity-40"
                        >
                          <span className="inline-flex items-center gap-2">
                            <Undo2 className="h-3.5 w-3.5 text-[#6E6E73]" />
                            Undo Last Pin
                          </span>
                          <span className="font-mono-num text-[10px] text-[#86868B]">Ctrl+Z</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          stopTool();
                          closeMenu();
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold text-[#D70015] hover:bg-[#FFF0F0]"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Square className="h-3 w-3 fill-current" />
                          {activeWork.tool === 'count' ? 'Stop Counting' : 'Stop Drawing'}
                        </span>
                        <span className="font-mono-num text-[10px] text-[#86868B]">Esc</span>
                      </button>

                      <div className="my-1 border-t border-black/[0.06]" />
                      <div className="grid grid-cols-2 gap-1 px-1 py-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            commitState(
                              (prev) => ({ ...prev, ui: { ...prev.ui, ortho: !prev.ui?.ortho } }),
                              false
                            );
                            closeMenu();
                          }}
                          className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
                            orthoEnabled
                              ? 'bg-[#1D1D1F] text-white'
                              : 'bg-[#F2F2F7] text-[#515154] hover:bg-black/[0.08]'
                          }`}
                        >
                          Ortho: {orthoEnabled ? 'ON' : 'OFF'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            updateOsnap({ enabled: !osnap.enabled });
                            closeMenu();
                          }}
                          className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
                            osnap.enabled
                              ? 'bg-[#1D8348] text-white'
                              : 'bg-[#F2F2F7] text-[#515154] hover:bg-black/[0.08]'
                          }`}
                        >
                          Snap: {osnap.enabled ? 'ON' : 'OFF'}
                        </button>
                      </div>
                    </>
                  ) : mode === 'dim' || mode === 'scale' ? (
                    <>
                      <div className="px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-wide text-[#6E6E73]">
                        {mode === 'dim' ? 'Reference Measure Tool' : '2-Point Scale Calibration'}
                      </div>
                      <div className="my-1 border-t border-black/[0.06]" />
                      {draftPts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setDraftPts([]);
                            closeMenu();
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#1D1D1F] hover:bg-[#F2F2F7]"
                        >
                          <Undo2 className="h-3.5 w-3.5 text-[#6E6E73]" />
                          Clear First Point
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          stopTool();
                          closeMenu();
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold text-[#D70015] hover:bg-[#FFF0F0]"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Square className="h-3 w-3 fill-current" />
                          Stop Tool
                        </span>
                        <span className="font-mono-num text-[10px] text-[#86868B]">Esc</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-wide text-[#6E6E73]">
                        {targetShapeObj
                          ? targetShapeObj.label.name
                          : targetDimObj
                            ? 'Reference Dimension'
                            : 'Plan Canvas'}
                      </div>
                      <div className="my-1 border-t border-black/[0.06]" />

                      {targetShapeObj ? (
                        <>
                          {(targetShapeObj.shape.labelPos ||
                            (targetShapeObj.shape.segLabelPos &&
                              Object.keys(targetShapeObj.shape.segLabelPos).length > 0)) && (
                            <button
                              type="button"
                              onClick={() => {
                                handleResetShapeLabelPos(
                                  targetShapeObj.label.id,
                                  targetShapeObj.shape.id
                                );
                                closeMenu();
                              }}
                              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#0071E3] hover:bg-[#EEF5FF]"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Reset Label Position
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const w = PLAN_WORKS_BY_KEY[targetShapeObj.label.workKey];
                              commitState(
                                (prev) => ({
                                  ...prev,
                                  ui: { ...prev.ui, activeLabelId: targetShapeObj.label.id },
                                }),
                                false
                              );
                              closeMenu();
                              if (w.tool !== 'count' && !activeScale) {
                                onNotify('Set the scale on this page first (pick 1:100 or click Set Scale).');
                                return;
                              }
                              setMode('draw');
                              setIsCutout(false);
                              setDraftPts([]);
                              setRedoPts([]);
                              setSelectedShape(null);
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#1D1D1F] hover:bg-[#F2F2F7]"
                          >
                            <Pencil className="h-3.5 w-3.5 text-[#0071E3]" />
                            Draw More ({targetShapeObj.label.name})
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              handleDeleteSelectedShape();
                              closeMenu();
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold text-[#D70015] hover:bg-[#FFF0F0]"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete Shape
                            </span>
                            <span className="font-mono-num text-[10px] text-[#86868B]">Del</span>
                          </button>
                        </>
                      ) : targetDimObj ? (
                        <>
                          {targetDimObj.labelPos && (
                            <button
                              type="button"
                              onClick={() => {
                                handleResetDimLabelPos(targetDimObj.id);
                                closeMenu();
                              }}
                              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#0071E3] hover:bg-[#EEF5FF]"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Reset Label Position
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              handleDeleteSelectedDim();
                              closeMenu();
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold text-[#D70015] hover:bg-[#FFF0F0]"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete Dimension
                            </span>
                            <span className="font-mono-num text-[10px] text-[#86868B]">Del</span>
                          </button>
                        </>
                      ) : (
                        <>
                          {activeLabel && (
                            <button
                              type="button"
                              onClick={() => {
                                closeMenu();
                                handleStartDraw(false);
                              }}
                              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold text-[#0071E3] hover:bg-[#EEF5FF]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Draw ({activeLabel.name})
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={!activeScale}
                            onClick={() => {
                              closeMenu();
                              setMode('dim');
                              setDraftPts([]);
                              setSelectedShape(null);
                              setSelectedDimId(null);
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#1D1D1F] hover:bg-[#F2F2F7] disabled:opacity-40"
                          >
                            <Ruler className="h-3.5 w-3.5 text-[#005CC5]" />
                            Measure Reference Distance
                          </button>
                        </>
                      )}

                      <div className="my-1 border-t border-black/[0.06]" />
                      <button
                        type="button"
                        onClick={() => {
                          closeMenu();
                          setAnnotMenuOpen(true);
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-[#515154] hover:bg-[#F2F2F7] hover:text-[#1D1D1F]"
                      >
                        <Type className="h-3.5 w-3.5 text-[#0071E3]" />
                        Measurements &amp; Annotations…
                      </button>
                    </>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Right Apple Inspector Sidebar */}
          <div
            className={`w-full shrink-0 space-y-4 lg:w-[295px] xl:w-[320px] ${
              isFullscreen ? 'lg:max-h-full lg:overflow-y-auto lg:pr-0.5' : ''
            }`}
          >
            {/* Takeoff Labels List */}
            <section className="apple-card rounded-2xl p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="apple-caption text-[11px] font-semibold uppercase text-[#6E6E73]">
                  Takeoff Labels ({state.labels.length})
                </h3>
              </div>

              {state.labels.length === 0 ? (
                <p className="rounded-xl bg-[#F5F5F7] px-3.5 py-3 text-xs text-[#6E6E73]">
                  No labels yet. Add an Area (tiles, slabs, ceilings), Length (CHB walls, painting), or Count (columns, footings) below.
                </p>
              ) : (
                <div className="max-h-[240px] space-y-1.5 overflow-y-auto pr-0.5">
                  {evaluatedLabels.map((ev) => {
                    const isSelected = activeLabel?.id === ev.label.id;
                    return (
                      <div key={ev.label.id} className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateLabel(ev.label.id, { hidden: !ev.label.hidden }, true)
                          }
                          className={`btn-press flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[#6E6E73] transition-colors ${
                            ev.label.hidden
                              ? 'bg-[#F2F2F7] text-[#AEAEB2]'
                              : 'bg-white ring-1 ring-black/[0.08] hover:text-[#1D1D1F]'
                          }`}
                          title={ev.label.hidden ? 'Show on plan' : 'Hide on plan'}
                        >
                          {ev.label.hidden ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            commitState(
                              (prev) => ({
                                ...prev,
                                ui: { ...prev.ui, activeLabelId: ev.label.id },
                              }),
                              false
                            );
                            stopTool();
                            setSelectedShape(null);
                          }}
                          className={`btn-press flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition-all ${
                            isSelected
                              ? 'bg-[#EEF5FF] ring-1.5 ring-[#0071E3]'
                              : 'bg-[#F7F7FA] ring-1 ring-black/[0.05] hover:bg-white'
                          } ${ev.label.hidden ? 'opacity-60' : ''}`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="h-3 w-3 shrink-0 rounded-sm"
                              style={{ backgroundColor: ev.label.color }}
                            />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-[#1D1D1F]">
                                {ev.label.name}
                              </div>
                              <div className="truncate text-[10.5px] text-[#6E6E73]">
                                {ev.work.label} · {ev.label.floor}
                              </div>
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="font-mono-num text-xs font-bold text-[#1D1D1F]">
                              {ev.estimateUnit === 'pcs'
                                ? Math.round(ev.estimateQty)
                                : ev.estimateQty.toFixed(2)}{' '}
                              <span className="font-normal text-[#6E6E73]">{ev.estimateUnit}</span>
                            </div>
                            <span
                              className={`text-[9px] font-bold uppercase ${
                                ev.unscaledCount > 0
                                  ? 'text-[#D70015]'
                                  : ev.label.linked
                                    ? 'text-[#1D8348]'
                                    : 'text-[#B85000]'
                              }`}
                            >
                              {ev.unscaledCount > 0
                                ? 'NO SCALE'
                                : ev.label.linked
                                  ? 'LINKED'
                                  : 'MANUAL'}
                            </span>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mt-3 grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleAddLabel('area')}
                  className="btn-press inline-flex items-center justify-center gap-1 rounded-full bg-[#EEF5FF] px-2.5 py-1.5 text-xs font-semibold text-[#0071E3] hover:bg-[#DCEBFF]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Area
                </button>
                <button
                  type="button"
                  onClick={() => handleAddLabel('linear')}
                  className="btn-press inline-flex items-center justify-center gap-1 rounded-full bg-[#FFF4EB] px-2.5 py-1.5 text-xs font-semibold text-[#D95D08] hover:bg-[#FFE8D6]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Length
                </button>
                <button
                  type="button"
                  onClick={() => handleAddLabel('count')}
                  className="btn-press inline-flex items-center justify-center gap-1 rounded-full bg-[#EDF9F1] px-2.5 py-1.5 text-xs font-semibold text-[#1D8348] hover:bg-[#D6F3DF]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Count
                </button>
              </div>
            </section>

            {/* Right Bottom Panel: Active Label Inspector (stays stationary during scale calibration) */}
            {activeLabel && activeEval && activeWork ? (
              <section className="apple-card space-y-3.5 rounded-2xl p-4">
                <div className="flex items-center justify-between">
                  <h3 className="apple-caption text-[11px] font-semibold uppercase text-[#6E6E73]">
                    Label Details
                  </h3>
                  <span className="rounded-full bg-[#F2F2F7] px-2.5 py-0.5 font-mono-num text-[10.5px] font-semibold text-[#515154]">
                    {activeLabel.shapes.length} shape{activeLabel.shapes.length === 1 ? '' : 's'}
                  </span>
                </div>

                {/* Primary Drawing CTA Buttons */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleStartDraw(false)}
                    className={`btn-press inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition-colors ${
                      mode === 'draw' && !isCutout
                        ? 'bg-[#D70015] text-white shadow-xs'
                        : 'bg-[#0071E3] text-white shadow-[0_2px_8px_rgba(0,113,227,0.28)] hover:bg-[#0062C4]'
                    }`}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {mode === 'draw' && !isCutout
                      ? 'Stop Drawing'
                      : activeWork.tool === 'count'
                        ? 'Drop Count Pins'
                        : 'Draw on Plan'}
                  </button>

                  {activeWork.tool === 'area' && !(mode === 'draw' && !isCutout) && (
                    <button
                      type="button"
                      onClick={() => handleStartDraw(true)}
                      className={`btn-press inline-flex items-center gap-1 rounded-full px-3 py-2 text-xs font-semibold ${
                        mode === 'draw' && isCutout
                          ? 'bg-[#D95D08] text-white'
                          : 'bg-[#F2F2F7] text-[#1D1D1F] hover:bg-black/[0.08]'
                      }`}
                      title="Subtract an opening or void inside a traced area"
                    >
                      <Scissors className="h-3.5 w-3.5" />
                      {mode === 'draw' && isCutout ? 'Stop Cut-out' : 'Cut-out'}
                    </button>
                  )}

                  {mode === 'draw' && activeWork.tool !== 'count' && draftPts.length > 0 && (
                    <button
                      type="button"
                      onClick={finishShape}
                      className="btn-press inline-flex items-center gap-1 rounded-full bg-[#1D8348] px-3 py-2 text-xs font-semibold text-white"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Finish
                    </button>
                  )}
                </div>

                {/* Label Name, Mark & Floor */}
                <div className="grid grid-cols-12 gap-2">
                  <label className="col-span-8 flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E6E73]">Label Name</span>
                    <input
                      type="text"
                      value={activeLabel.name}
                      onChange={(e) => updateLabel(activeLabel.id, { name: e.target.value })}
                      className="apple-input rounded-xl px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </label>
                  <label className="col-span-4 flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E6E73]">Mark</span>
                    <input
                      type="text"
                      value={activeLabel.mark ?? ''}
                      onChange={(e) => updateLabel(activeLabel.id, { mark: e.target.value })}
                      placeholder="T1"
                      className="apple-input rounded-xl px-2.5 py-1.5 font-mono-num text-xs font-bold text-[#0071E3]"
                    />
                  </label>
                </div>

                {/* Floor & Color Swatches */}
                <div className="grid grid-cols-12 items-end gap-2">
                  <label className="col-span-5 flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E6E73]">Floor / Level</span>
                    <select
                      value={activeLabel.floor}
                      onChange={(e) => updateLabel(activeLabel.id, { floor: e.target.value })}
                      className="apple-input rounded-xl px-2 py-1.5 text-xs font-medium"
                    >
                      {PLAN_FLOORS.map((fl) => (
                        <option key={fl} value={fl}>
                          {fl}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="col-span-7 flex flex-wrap items-center justify-end gap-1 pb-0.5">
                    {PLAN_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => updateLabel(activeLabel.id, { color: c }, true)}
                        className="btn-press h-5 w-5 rounded-full transition-transform"
                        style={{
                          backgroundColor: c,
                          boxShadow:
                            activeLabel.color === c
                              ? `0 0 0 2px #fff, 0 0 0 3.5px ${c}`
                              : undefined,
                        }}
                        aria-label={`Color ${c}`}
                      />
                    ))}
                  </div>
                </div>

                {/* Feeds Trade Selector */}
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E6E73]">
                    Feeds This Work in Estimator
                  </span>
                  <select
                    value={activeLabel.workKey}
                    onChange={(e) =>
                      updateLabel(
                        activeLabel.id,
                        { workKey: e.target.value as PlanWorkKey },
                        true
                      )
                    }
                    className="apple-input rounded-xl px-2.5 py-1.5 text-xs font-medium"
                  >
                    {PLAN_WORKS.filter(
                      (w) =>
                        w.tool === activeWork.tool &&
                        (allowBoqSync || !w.syncsMemberCount || w.key === activeLabel.workKey)
                    ).map((w) => (
                      <option key={w.key} value={w.key}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                </label>

                {/* Context-Specific Inputs: Wall Height / Plaster / Slab Thickness / Sync Mark */}
                {activeWork.usesHeight && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-[#6E6E73]">
                        Wall Height (mm)
                      </span>
                      <input
                        type="number"
                        min={300}
                        step={50}
                        value={activeLabel.heightMm ?? 2700}
                        onChange={(e) =>
                          updateLabel(activeLabel.id, {
                            heightMm: Math.max(100, parseInt(e.target.value, 10) || 2700),
                          })
                        }
                        className="apple-input rounded-xl px-2.5 py-1.5 font-mono-num text-xs font-semibold"
                      />
                    </label>
                    {activeWork.isChb && (
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium text-[#6E6E73]">
                          Plastered Faces
                        </span>
                        <select
                          value={String(activeLabel.plasterSides ?? 2)}
                          onChange={(e) =>
                            updateLabel(activeLabel.id, {
                              plasterSides: Number(e.target.value) as 0 | 1 | 2,
                            })
                          }
                          className="apple-input rounded-xl px-2.5 py-1.5 text-xs font-medium"
                        >
                          <option value="2">2 Sides (Both)</option>
                          <option value="1">1 Side</option>
                          <option value="0">0 (Unplastered)</option>
                        </select>
                      </label>
                    )}
                  </div>
                )}

                {activeWork.isSlab && (
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E6E73]">
                      Slab Thickness (mm) — Est.{' '}
                      <strong className="font-mono-num text-[#0071E3]">
                        {((activeEval.estimateQty * (activeLabel.slabThicknessMm ?? 125)) / 1000).toFixed(2)} m³
                      </strong>
                    </span>
                    <input
                      type="number"
                      min={50}
                      step={5}
                      value={activeLabel.slabThicknessMm ?? 125}
                      onChange={(e) =>
                        updateLabel(activeLabel.id, {
                          slabThicknessMm: Math.max(50, parseInt(e.target.value, 10) || 125),
                        })
                      }
                      className="apple-input rounded-xl px-2.5 py-1.5 font-mono-num text-xs font-semibold"
                    />
                  </label>
                )}

                {allowBoqSync && activeWork.syncsMemberCount && (
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E6E73]">
                      Target BOQ Mark (syncs count across Concrete/Rebar/Formworks)
                    </span>
                    {syncableBoqMarks.length > 0 ? (
                      <select
                        value={activeLabel.syncMarkTarget ?? ''}
                        onChange={(e) =>
                          updateLabel(activeLabel.id, { syncMarkTarget: e.target.value })
                        }
                        className="apple-input rounded-xl px-2.5 py-1.5 font-mono-num text-xs font-semibold"
                      >
                        <option value="">Choose a BOQ mark…</option>
                        {syncableBoqMarks.map((m) => (
                          <option key={m.mark} value={m.mark}>
                            {m.mark} ({m.trades.join(', ')})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="rounded-xl bg-[#F5F5F7] px-3 py-2 text-[11px] text-[#6E6E73]">
                        No BOQ marks yet — add a Concrete, Rebar, or Formworks item to your BOQ first, or switch to Manual Count.
                      </div>
                    )}
                  </label>
                )}

                {/* Linked vs Manual Override */}
                <div className="apple-inset-group space-y-2 rounded-xl p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#1D1D1F]">
                        Follow Drawing Measurement
                      </div>
                      <div className="text-[10.5px] text-[#6E6E73]">
                        Drawing gives{' '}
                        <span className="font-mono-num font-semibold text-[#1D1D1F]">
                          {activeEval.measuredUnit === 'pcs'
                            ? Math.round(activeEval.measuredValue)
                            : activeEval.measuredValue.toFixed(2)}{' '}
                          {activeEval.measuredUnit}
                        </span>
                      </div>
                    </div>
                    <AppleSwitch
                      checked={activeLabel.linked}
                      onChange={(linked) => updateLabel(activeLabel.id, { linked }, true)}
                      ariaLabel="Follow drawing measurement"
                    />
                  </div>
                  {!activeLabel.linked && (
                    <label className="flex flex-col gap-1 pt-1">
                      <span className="text-[11px] font-medium text-[#6E6E73]">
                        Manual Override ({activeEval.estimateUnit})
                      </span>
                      <input
                        type="number"
                        min={0}
                        step={activeEval.estimateUnit === 'pcs' ? 1 : 0.01}
                        value={activeLabel.manualQty}
                        onChange={(e) =>
                          updateLabel(activeLabel.id, {
                            manualQty: Math.max(0, parseFloat(e.target.value) || 0),
                          })
                        }
                        className="apple-input rounded-xl px-2.5 py-1.5 font-mono-num text-xs font-semibold"
                      />
                    </label>
                  )}
                </div>

                {/* Live Result + Push to Project BOQ */}
                <div className="rounded-2xl bg-[#EEF5FF]/85 p-3.5 ring-1 ring-[#0071E3]/15">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[11px] font-semibold text-[#005CC5]">
                      Computed Takeoff
                    </span>
                    <span className="apple-display text-lg font-bold text-[#0071E3]">
                      {activeEval.estimateUnit === 'pcs'
                        ? Math.round(activeEval.estimateQty)
                        : activeEval.estimateQty.toFixed(2)}{' '}
                      <span className="text-xs font-semibold">{activeEval.estimateUnit}</span>
                    </span>
                  </div>

                  {allowBoqSync && (activeWork.tradeId || activeWork.syncsMemberCount) && (
                    <button
                      type="button"
                      disabled={activeEval.estimateQty <= 0}
                      onClick={() => handleSendLabelToBoq(activeEval)}
                      className="btn-press mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#0071E3] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_2px_8px_rgba(0,113,227,0.28)] hover:bg-[#0062C4] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {activeWork.syncsMemberCount ? (
                        <>
                          <RefreshCw className="h-3.5 w-3.5" />
                          Sync Count ({Math.round(activeEval.estimateQty)}) to Mark{' '}
                          {activeLabel.syncMarkTarget || '…'}
                        </>
                      ) : activeLabel.linkedBoqItemId &&
                        project.items.some((i) => i.id === activeLabel.linkedBoqItemId) ? (
                        <>
                          <RefreshCw className="h-3.5 w-3.5" />
                          Update Linked Project BOQ Item
                        </>
                      ) : (
                        <>
                          <ArrowUpRight className="h-3.5 w-3.5" />
                          Send to Project BOQ
                        </>
                      )}
                    </button>
                  )}
                </div>

                {/* Shape & Label Deletion */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-2.5">
                  {selectedShape?.labelId === activeLabel.id ? (
                    <button
                      type="button"
                      onClick={handleDeleteSelectedShape}
                      className="btn-press inline-flex items-center gap-1 rounded-full bg-[#FFF0F0] px-3 py-1 text-[11px] font-semibold text-[#D70015] hover:bg-[#FFE0E0]"
                    >
                      <Minus className="h-3 w-3" />
                      Delete Selected Shape
                    </button>
                  ) : (
                    <span className="text-[10.5px] text-[#86868B]">
                      Click any shape on plan to edit corners
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteLabel(activeLabel.id)}
                    className="btn-press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-[#D70015] hover:bg-[#FFF0F0]"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete Label
                  </button>
                </div>
              </section>
            ) : (
              <section className="apple-card rounded-2xl p-4 text-xs text-[#6E6E73]">
                Add a takeoff label above to inspect settings and start tracing.
              </section>
            )}
          </div>
          </div>
        </div>
      )}

      {/* Multi-Page PDF Visual Page Picker Modal */}
      {(() => {
        const pickerDoc = pagePickerDocId
          ? state.documents.find((d) => d.id === pagePickerDocId) ?? null
          : null;
        const pickerAsset = pickerDoc
          ? assetCacheRef.current.get(planStorageKey(pickerDoc))
          : undefined;
        const pickerExistingPages = pickerDoc
          ? sheets.filter((s) => s.planId === pickerDoc.id).map((s) => s.page)
          : [];
        return (
          <PdfPagePickerModal
            open={Boolean(pickerDoc)}
            doc={pickerDoc}
            asset={pickerAsset}
            existingPages={pickerExistingPages}
            folders={state.folders ?? []}
            onCancel={() => setPagePickerDocId(null)}
            onConfirm={handleConfirmPagePicker}
          />
        );
      })()}
    </div>
  );
};
