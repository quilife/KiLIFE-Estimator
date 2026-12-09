import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from 'motion/react';
import {
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Compass,
  Lock,
  Map as MapIcon,
  Package,
  RotateCcw,
  Route,
  Scissors,
  Settings2,
  Shield,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  createPriceMap,
  DEFAULT_PH_PRICE_BOOK,
  makeCustomPriceId,
  resolvePriceCostKind,
  suggestDivisionForPriceCategory,
} from './data/phPriceBook';
import {
  createBlankProject,
  createSampleDpwhRoadProject,
  createSamplePhResidenceProject,
  makeEntryId,
  TRADES_BY_ID,
} from './data/tradesMeta';
import { evaluateProject } from './engine/projectSummary';
import { splitScheduleByMark } from './engine/csaCalculators';
import { resolveCuttingSettings } from './engine/cuttingList';
import { syncConcreteToFormworks, syncConcreteToRebar } from './engine/memberSync';
import { auditProjectNscp, type NscpSeismicCategory } from './engine/nscpChecker';
import { syncPlanCountToBoqItems } from './engine/planGeometry';
import type {
  AnyTradeInputs,
  CommercialStockLength,
  ConcreteInputs,
  CustomBoqInputs,
  CuttingListSettings,
  DpwhMarkupConfig,
  EstimateLineItem,
  EstimationMode,
  FormworksInputs,
  ManualBarCut,
  PlanTakeoffState,
  PriceItem,
  PrivateMarkupConfig,
  ProjectEstimate,
  RebarInputs,
  TradeId,
} from './types/estimator';
import {
  APPLE_REDUCED_TRANSITION,
  APPLE_SPRING_SNAPPY,
} from './utils/applePhysics';
import { formatDateManila, formatPHP, formatPHPCompact } from './utils/formatters';
import {
  loadPriceBook,
  loadProjects,
  mergePriceBookWithDefaults,
  sanitizeLoadedProject,
  savePriceBook,
  saveProjects,
} from './utils/storage';
import {
  exportProjectWorkFile,
  formatBytesReadable,
  parseAndRestoreBundleText,
  type ImportedBundleResult,
} from './utils/projectBundle';
import {
  APP_MODULE_META,
  clearStoredCredentials,
  getGasBootPayload,
  isFullModuleAccess,
  isGasRuntime,
  loadStoredCredentials,
  normalizeAllowedModules,
  pingGuestSession,
  saveStoredCredentials,
  verifyAccess,
  type AccessConfig,
  type AccessSession,
  type AppModuleId,
} from './utils/accessService';
import { AccessGate } from './components/AccessGate';
import { AdminAccessModal } from './components/AdminAccessModal';
import { AppleSegmentedControl } from './components/ApplePrimitives';
import { CalculatorWorkspace } from './components/CalculatorWorkspace';
import { ConsolidatedBomView } from './components/ConsolidatedBomView';
import { CuttingListView } from './components/CuttingListView';
import { EstimateBoqView } from './components/EstimateBoqView';
import { NscpCheckerView } from './components/NscpCheckerView';
import { PlansTakeoffView } from './components/PlansTakeoffView';
import { PriceBookView } from './components/PriceBookView';
import { ProjectSettingsModal } from './components/ProjectSettingsModal';

type NavTab = AppModuleId;

interface ToastMessage {
  id: number;
  text: string;
  undoLabel?: string;
  onUndo?: () => void;
}

interface AppShellProps {
  session: AccessSession;
  adminConfig: AccessConfig | null;
  webAppUrl?: string;
  onLock: (reason?: string) => void;
  onAdminCredentialsUpdated: (newUser: string, newCode: string) => void;
  onAdminConfigSynced: (cfg: AccessConfig) => void;
}

function AppShell({
  session,
  adminConfig,
  webAppUrl,
  onLock,
  onAdminCredentialsUpdated,
  onAdminConfigSynced,
}: AppShellProps) {
  const prefersReduced = useReducedMotion();
  const allowedModules = useMemo(
    () => normalizeAllowedModules(session.allowedModules, session.role),
    [session.allowedModules, session.role]
  );
  const allowedSet = useMemo(() => new Set<NavTab>(allowedModules), [allowedModules]);
  const isPlansOnly = allowedModules.length === 1 && allowedModules[0] === 'plans';
  const [priceBook, setPriceBook] = useState<PriceItem[]>(() => loadPriceBook());
  const [projectState, setProjectState] = useState(() => loadProjects());
  const [activeTab, setActiveTab] = useState<NavTab>(
    () => allowedModules[0] ?? 'calculators'
  );
  const [nscpSeismicCategory, setNscpSeismicCategory] = useState<NscpSeismicCategory>('smf');
  const [bundleReloadTick, setBundleReloadTick] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [quickStartDismissed, setQuickStartDismissed] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);

  const navigateTab = (tab: NavTab) => {
    if (allowedSet.has(tab)) setActiveTab(tab);
  };

  useEffect(() => {
    if (!allowedSet.has(activeTab)) {
      setActiveTab(allowedModules[0] ?? 'calculators');
    }
  }, [activeTab, allowedModules, allowedSet]);

  // Silent guest session heartbeat: tracks live devices, flags simultaneous sharing,
  // and immediately locks out blocked guests or single-session kicks.
  useEffect(() => {
    if (session.role !== 'guest' || !session.username || !session.code) return;
    let cancelled = false;
    let lastPingAt = 0;

    const runPing = async () => {
      if (cancelled || document.visibilityState === 'hidden') return;
      lastPingAt = Date.now();
      const res = await pingGuestSession(session.username, session.code);
      if (cancelled) return;
      if (!res.ok && (res.revoked || res.kicked)) {
        onLock(res.error || 'Your session has ended.');
      }
    };

    const initialTimer = window.setTimeout(() => void runPing(), 4000);
    const interval = window.setInterval(() => void runPing(), 75_000);
    const onVisChange = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastPingAt >= 45_000) {
        void runPing();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [session.role, session.username, session.code, onLock]);

  // Calculator workspace state
  const [activeTrade, setActiveTrade] = useState<TradeId>('concrete');
  const [draftInputsByTrade, setDraftInputsByTrade] = useState<Record<TradeId, AnyTradeInputs>>(
    () =>
      Object.fromEntries(
        Object.entries(TRADES_BY_ID).map(([id, meta]) => [id, structuredClone(meta.defaultInputs)])
      ) as Record<TradeId, AnyTradeInputs>
  );
  const [itemTitle, setItemTitle] = useState('');
  const [itemMark, setItemMark] = useState('');
  const [itemNotes, setItemNotes] = useState('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);

  // Toast feedback with Apple Forgiveness (Undo support)
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const notify = (text: string, undo?: { label?: string; onUndo: () => void }) => {
    setToast({
      id: Date.now() + Math.random(),
      text,
      undoLabel: undo?.label ?? 'Undo',
      onUndo: undo?.onUndo,
    });
  };

  useEffect(() => {
    if (!toast) return;
    const duration = toast.onUndo ? 5200 : 3200;
    const t = window.setTimeout(() => setToast(null), duration);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Passive scroll observer for translucent chrome scroll-edge depth
  useEffect(() => {
    const onScroll = () => {
      const scrolled = window.scrollY > 6;
      setIsScrolled((prev) => (prev === scrolled ? prev : scrolled));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Persist locally on change
  useEffect(() => {
    savePriceBook(priceBook);
  }, [priceBook]);

  useEffect(() => {
    saveProjects(projectState.projects, projectState.activeId);
  }, [projectState]);

  const activeProject = useMemo(
    () =>
      projectState.projects.find((p) => p.id === projectState.activeId) ??
      projectState.projects[0],
    [projectState]
  );

  const priceMap = useMemo(() => createPriceMap(priceBook), [priceBook]);

  const { evaluatedItems, summary, bom, cuttingPlan } = useMemo(
    () => evaluateProject(activeProject, priceMap),
    [activeProject, priceMap]
  );

  const nscpAudit = useMemo(
    () => auditProjectNscp(activeProject, nscpSeismicCategory),
    [activeProject, nscpSeismicCategory]
  );

  const updateActiveProject = (updater: (prev: ProjectEstimate) => ProjectEstimate) => {
    setProjectState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === activeProject.id
          ? { ...updater(p), updatedAt: new Date().toISOString() }
          : p
      ),
    }));
  };

  const handleUpdatePrice = (priceId: string, unitPrice: number) => {
    setPriceBook((prev) =>
      prev.map((p) => (p.id === priceId ? { ...p, unitPrice } : p))
    );
  };

  const handleAddCustomPriceItem = (
    item: Omit<PriceItem, 'id' | 'isCustom'>
  ): PriceItem => {
    const created: PriceItem = {
      ...item,
      id: makeCustomPriceId(item.name),
      isCustom: true,
    };
    setPriceBook((prev) => [...prev, created]);
    notify(`Added "${created.name}" to Price Book`);
    return created;
  };

  const handleUpdateCustomPriceItem = (
    priceId: string,
    patch: Partial<Omit<PriceItem, 'id' | 'isCustom'>>
  ) => {
    setPriceBook((prev) =>
      prev.map((p) => (p.id === priceId ? { ...p, ...patch, isCustom: true } : p))
    );
    notify('Updated custom Price Book item (linked BOQ rows recalculated)');
  };

  const handleDeleteCustomPriceItem = (priceId: string) => {
    const target = priceBook.find((p) => p.id === priceId);
    if (!target) return;
    const prevBook = structuredClone(priceBook);
    setPriceBook((prev) => prev.filter((p) => p.id !== priceId));
    notify(
      `Removed "${target.name}" from Price Book (any linked BOQ items keep its last rate)`,
      {
        onUndo: () => {
          setPriceBook(prevBook);
          notify(`Restored "${target.name}" to Price Book`);
        },
      }
    );
  };

  const handleLinkPriceItemToBoq = (item: PriceItem) => {
    if (!allowedSet.has('calculators')) return;
    const linkedDraft: CustomBoqInputs = {
      division: suggestDivisionForPriceCategory(item.category),
      dpwhItemCode: 'Custom',
      primaryUnit: item.unit || 'lot',
      primaryQtyOverride: 0,
      entries: [
        {
          id: makeEntryId('pb'),
          mark: 'PB1',
          priceId: item.id,
          qty: 1,
          wastePct: 0,
          fallbackName: item.name,
          fallbackUnit: item.unit,
          fallbackUnitPrice: item.unitPrice,
          fallbackCostKind: resolvePriceCostKind(item),
          note: '',
        },
      ],
    };
    setDraftInputsByTrade((prev) => ({
      ...prev,
      custom_boq: linkedDraft,
    }));
    setActiveTrade('custom_boq');
    setEditingItemId(null);
    setItemTitle(item.name);
    setItemMark('PB1');
    setItemNotes('');
    navigateTab('calculators');
    notify(`Linked "${item.name}" — set quantity or add more lines, then click Add to Project BOQ`);
  };

  const handleOpenCustomBoqBuilder = () => {
    if (!allowedSet.has('calculators')) return;
    const newestCustom = [...priceBook].reverse().find((p) => p.isCustom);
    if (newestCustom) {
      handleLinkPriceItemToBoq(newestCustom);
      return;
    }
    setActiveTrade('custom_boq');
    setEditingItemId(null);
    setItemTitle('');
    setItemMark('');
    setItemNotes('');
    navigateTab('calculators');
  };

  const handleResetAllPrices = () => {
    const previousPrices = structuredClone(priceBook);
    const defaultIdSet = new Set(DEFAULT_PH_PRICE_BOOK.map((d) => d.id));
    const preservedCustom = priceBook.filter((p) => p.isCustom || !defaultIdSet.has(p.id));
    setPriceBook([...DEFAULT_PH_PRICE_BOOK, ...preservedCustom]);
    notify(
      preservedCustom.length > 0
        ? `Reset PH baseline rates (kept ${preservedCustom.length} custom item${preservedCustom.length === 1 ? '' : 's'})`
        : 'Reset all rates to PH 2025/2026 NCR baseline',
      {
        onUndo: () => {
          setPriceBook(previousPrices);
          notify('Restored your edited price book');
        },
      }
    );
  };

  const handleSelectTrade = (trade: TradeId) => {
    setActiveTrade(trade);
    setEditingItemId(null);
    setItemTitle('');
    setItemMark('');
    setItemNotes('');
  };

  const handleChangeCurrentInputs = (next: AnyTradeInputs) => {
    setDraftInputsByTrade((prev) => ({
      ...prev,
      [activeTrade]: next,
    }));
  };

  const handleResetTradeDefaults = () => {
    const tradeIdSnapshot = activeTrade;
    const prevDraft = structuredClone(draftInputsByTrade[tradeIdSnapshot]);
    setDraftInputsByTrade((prev) => ({
      ...prev,
      [tradeIdSnapshot]: structuredClone(TRADES_BY_ID[tradeIdSnapshot].defaultInputs),
    }));
    notify(`Reset ${TRADES_BY_ID[tradeIdSnapshot].shortName} schedule to defaults`, {
      onUndo: () => {
        setDraftInputsByTrade((prev) => ({ ...prev, [tradeIdSnapshot]: prevDraft }));
        notify(`Restored ${TRADES_BY_ID[tradeIdSnapshot].shortName} inputs`);
      },
    });
  };

  const handleSyncFromConcrete = () => {
    const concreteDraft = draftInputsByTrade.concrete as ConcreteInputs;
    if (activeTrade === 'rebar') {
      const prevRebar = structuredClone(draftInputsByTrade.rebar);
      const synced = syncConcreteToRebar(concreteDraft);
      if (synced.length === 0) {
        notify('No structural marks (Column, Beam, Footing, Slab, Wall) in Concrete schedule to sync');
        return;
      }
      setDraftInputsByTrade((prev) => ({
        ...prev,
        rebar: {
          ...(prev.rebar as RebarInputs),
          entries: synced,
        },
      }));
      notify(`Synced ${synced.length} mark(s) from Concrete to Rebar`, {
        onUndo: () => {
          setDraftInputsByTrade((prev) => ({ ...prev, rebar: prevRebar }));
          notify('Reverted Rebar schedule');
        },
      });
    } else if (activeTrade === 'formworks') {
      const prevForm = structuredClone(draftInputsByTrade.formworks);
      const synced = syncConcreteToFormworks(concreteDraft);
      if (synced.length === 0) {
        notify('No dimensioned Concrete marks (excl. direct volume) available to sync to Formworks');
        return;
      }
      setDraftInputsByTrade((prev) => ({
        ...prev,
        formworks: {
          ...(prev.formworks as FormworksInputs),
          entries: synced,
        },
      }));
      notify(`Synced ${synced.length} mark(s) from Concrete to Formworks`, {
        onUndo: () => {
          setDraftInputsByTrade((prev) => ({ ...prev, formworks: prevForm }));
          notify('Reverted Formworks schedule');
        },
      });
    }
  };

  const handleCommitItem = (autoMark: string) => {
    const currentInputs = structuredClone(draftInputsByTrade[activeTrade]);
    const finalMark = itemMark.trim() || autoMark || undefined;
    const finalTitle =
      itemTitle.trim() ||
      (finalMark
        ? `${TRADES_BY_ID[activeTrade].shortName} (${finalMark})`
        : `${TRADES_BY_ID[activeTrade].name} (#${activeProject.items.length + 1})`);
    const cleanNotes = itemNotes.trim() || undefined;

    if (editingItemId) {
      updateActiveProject((prev) => ({
        ...prev,
        items: prev.items.map((it) =>
          it.id === editingItemId
            ? {
              ...it,
              title: finalTitle,
              structureMark: finalMark,
              tradeId: activeTrade,
              inputs: currentInputs,
              notes: cleanNotes,
            }
            : it
        ),
      }));
      setEditingItemId(null);
      setItemTitle('');
      setItemMark('');
      setItemNotes('');
      notify(`Updated "${finalTitle}" in Project BOQ`);
      navigateTab('boq');
    } else {
      const newItem: EstimateLineItem = {
        id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        title: finalTitle,
        structureMark: finalMark,
        tradeId: activeTrade,
        inputs: currentInputs,
        notes: cleanNotes,
      };
      updateActiveProject((prev) => ({
        ...prev,
        items: [...prev.items, newItem],
      }));
      setItemTitle('');
      setItemMark('');
      setItemNotes('');
      notify(`Added "${finalTitle}" to Project BOQ`);
    }
  };

  const handleCommitSplitItems = () => {
    const currentInputs = structuredClone(draftInputsByTrade[activeTrade]);
    const split = splitScheduleByMark(activeTrade, currentInputs, itemTitle);
    const cleanNotes = itemNotes.trim() || undefined;
    const now = new Date().toISOString();

    const newItems: EstimateLineItem[] = split.map((s, idx) => ({
      id: `item_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
      createdAt: now,
      title: s.title,
      structureMark: s.mark,
      tradeId: activeTrade,
      inputs: s.inputs,
      notes: cleanNotes,
    }));

    updateActiveProject((prev) => ({
      ...prev,
      items: [...prev.items, ...newItems],
    }));
    setItemTitle('');
    setItemMark('');
    setItemNotes('');
    notify(`Added ${newItems.length} BOQ items (${split.map((s) => s.mark).join(', ')})`);
  };

  const handleEditBoqItem = (itemId: string) => {
    if (!allowedSet.has('calculators')) return;
    const found = activeProject.items.find((i) => i.id === itemId);
    if (!found) return;
    setActiveTrade(found.tradeId);
    setDraftInputsByTrade((prev) => ({
      ...prev,
      [found.tradeId]: structuredClone(found.inputs),
    }));
    setItemTitle(found.title);
    setItemMark(found.structureMark ?? '');
    setItemNotes(found.notes ?? '');
    setEditingItemId(found.id);
    navigateTab('calculators');
  };

  const handleDuplicateBoqItem = (itemId: string) => {
    const found = activeProject.items.find((i) => i.id === itemId);
    if (!found) return;
    const copy: EstimateLineItem = {
      ...structuredClone(found),
      id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
      title: `${found.title} (Copy)`,
    };
    updateActiveProject((prev) => ({
      ...prev,
      items: [...prev.items, copy],
    }));
    notify(`Duplicated "${found.title}"`);
  };

  const handleDeleteBoqItem = (itemId: string) => {
    const idx = activeProject.items.findIndex((i) => i.id === itemId);
    const found = idx >= 0 ? structuredClone(activeProject.items[idx]) : null;
    const projectIdSnapshot = activeProject.id;

    updateActiveProject((prev) => ({
      ...prev,
      items: prev.items.filter((i) => i.id !== itemId),
    }));
    if (editingItemId === itemId) {
      setEditingItemId(null);
      setItemTitle('');
      setItemMark('');
      setItemNotes('');
    }
    if (found) {
      notify(`Removed "${found.title}"`, {
        onUndo: () => {
          setProjectState((prev) => ({
            ...prev,
            projects: prev.projects.map((p) => {
              if (p.id !== projectIdSnapshot) return p;
              if (p.items.some((i) => i.id === found.id)) return p;
              const nextItems = [...p.items];
              nextItems.splice(Math.min(idx, nextItems.length), 0, found);
              return { ...p, items: nextItems, updatedAt: new Date().toISOString() };
            }),
          }));
          notify(`Restored "${found.title}"`);
        },
      });
    }
  };

  // Blank calculator forms (keeps each trade's settings but removes every sample/previous mark)
  const resetCalculatorDrafts = () => {
    setDraftInputsByTrade(
      Object.fromEntries(
        Object.entries(TRADES_BY_ID).map(([id, meta]) => {
          const blank = structuredClone(meta.defaultInputs) as unknown as Record<string, unknown>;
          if (Array.isArray(blank.entries)) blank.entries = [];
          return [id, blank];
        })
      ) as unknown as Record<TradeId, AnyTradeInputs>
    );
  };

  const clearCalculatorMeta = () => {
    setEditingItemId(null);
    setItemTitle('');
    setItemMark('');
    setItemNotes('');
  };

  const handleCreateProject = () => {
    const next = createBlankProject(`KiLIFE V2 Estimate ${projectState.projects.length + 1}`);
    setProjectState((prev) => ({
      projects: [next, ...prev.projects],
      activeId: next.id,
    }));
    clearCalculatorMeta();
    resetCalculatorDrafts();
    notify(`Created "${next.name}"`);
  };

  const handleLoadSampleProject = () => {
    const sample = createSamplePhResidenceProject();
    setProjectState((prev) => ({
      projects: [sample, ...prev.projects],
      activeId: sample.id,
    }));
    clearCalculatorMeta();
    setActiveTrade('concrete');
    navigateTab('boq');
    notify('Loaded Sample 2-Storey PH Residence (120 m², 13 items)');
  };

  const handleLoadSampleRoadProject = () => {
    const sample = createSampleDpwhRoadProject();
    setProjectState((prev) => ({
      projects: [sample, ...prev.projects],
      activeId: sample.id,
    }));
    clearCalculatorMeta();
    setActiveTrade('road_pavement');
    navigateTab('boq');
    notify('Loaded Sample DPWH PCCP Road (500m · 2-Lane · 11 items · DUPA)');
  };

  const handleSaveActiveWorkFile = async () => {
    try {
      const res = await exportProjectWorkFile(activeProject, priceBook, true);
      const pdfNote =
        res.embeddedFiles > 0
          ? ` with ${res.embeddedFiles} embedded plan file${res.embeddedFiles === 1 ? '' : 's'} (${formatBytesReadable(res.totalAssetBytes)})`
          : '';
      const missingNote =
        res.missingFiles.length > 0
          ? ` — ${res.missingFiles.length} uncached plan file(s) not on this browser`
          : '';
      notify(`Saved "${res.filename}"${pdfNote}${missingNote}`);
    } catch {
      notify('Could not export project work file');
    }
  };

  const handleImportBundle = (imported: ImportedBundleResult) => {
    const cleanProjects = imported.projects
      .map((p) => sanitizeLoadedProject(p))
      .filter((p): p is ProjectEstimate => p !== null);
    if (cleanProjects.length === 0) {
      notify('No valid KiLIFE project found in file');
      return;
    }

    const prevStateSnapshot = structuredClone(projectState);
    const prevPriceSnapshot = structuredClone(priceBook);

    if (imported.bundleKind === 'project' && cleanProjects.length === 1) {
      const incoming = cleanProjects[0];
      setProjectState((prev) => {
        const exists = prev.projects.some((p) => p.id === incoming.id);
        const nextList = exists
          ? prev.projects.map((p) => (p.id === incoming.id ? incoming : p))
          : [incoming, ...prev.projects];
        return { projects: nextList, activeId: incoming.id };
      });
    } else {
      setProjectState({ projects: cleanProjects, activeId: cleanProjects[0].id });
    }

    if (imported.priceBook) {
      setPriceBook(mergePriceBookWithDefaults(imported.priceBook));
    }
    clearCalculatorMeta();
    setBundleReloadTick((t) => t + 1);

    const pdfNote =
      imported.restoredAssets > 0
        ? ` + ${imported.restoredAssets} plan file${imported.restoredAssets === 1 ? '' : 's'} (${formatBytesReadable(imported.totalAssetBytes)})`
        : '';
    const label =
      imported.bundleKind === 'project' && cleanProjects.length === 1
        ? `Opened "${cleanProjects[0].name}"${pdfNote}`
        : `Restored ${cleanProjects.length} project(s)${pdfNote}`;

    notify(label, {
      onUndo: () => {
        setProjectState(prevStateSnapshot);
        setPriceBook(prevPriceSnapshot);
        setBundleReloadTick((t) => t + 1);
        notify('Reverted imported project file');
      },
    });
  };

  const handleOpenWorkFileFromPlans = async (file: File) => {
    try {
      const text = await file.text();
      const restored = await parseAndRestoreBundleText(text);
      if (!restored) {
        notify('Invalid .kilife.json or backup JSON file');
        return;
      }
      handleImportBundle(restored);
    } catch {
      notify('Could not open work file');
    }
  };

  const handleDeleteProject = (id: string) => {
    if (projectState.projects.length <= 1) return;
    const prevSnapshot = structuredClone(projectState);
    const target = projectState.projects.find((p) => p.id === id);

    setProjectState((prev) => {
      if (prev.projects.length <= 1) return prev;
      const remaining = prev.projects.filter((p) => p.id !== id);
      const nextActive = prev.activeId === id ? remaining[0].id : prev.activeId;
      return { projects: remaining, activeId: nextActive };
    });

    notify(`Deleted "${target?.name ?? 'project'}"`, {
      onUndo: () => {
        setProjectState(prevSnapshot);
        notify(`Restored "${target?.name ?? 'project'}"`);
      },
    });
  };

  const handleChangeMode = (mode: EstimationMode) => {
    if (mode === activeProject.mode) return;
    updateActiveProject((prev) => ({ ...prev, mode }));
    notify(`Switched to ${mode === 'dpwh' ? 'DPWH DUPA' : 'Private Contractor'} mode`);
  };

  const handleUpdatePrivateConfig = (patch: Partial<PrivateMarkupConfig>) => {
    updateActiveProject((prev) => ({
      ...prev,
      privateConfig: { ...prev.privateConfig, ...patch },
    }));
  };

  const handleUpdateDpwhConfig = (patch: Partial<DpwhMarkupConfig>) => {
    updateActiveProject((prev) => ({
      ...prev,
      dpwhConfig: { ...prev.dpwhConfig, ...patch },
    }));
  };

  const handleUpdateCuttingConfig = (patch: Partial<CuttingListSettings>) => {
    updateActiveProject((prev) => ({
      ...prev,
      cuttingConfig: {
        ...resolveCuttingSettings(prev),
        ...patch,
      },
    }));
  };

  const handleSetDiameterStockLength = (
    barSizeMm: number,
    stockLen: CommercialStockLength
  ) => {
    updateActiveProject((prev) => {
      const curr = resolveCuttingSettings(prev);
      return {
        ...prev,
        cuttingConfig: {
          ...curr,
          perDiameterStockLength: {
            ...curr.perDiameterStockLength,
            [barSizeMm]: stockLen,
          },
        },
      };
    });
    notify(`Set Ø${barSizeMm}mm stock to ${stockLen}m`);
  };

  const handleAddManualCut = (cut: ManualBarCut) => {
    updateActiveProject((prev) => ({
      ...prev,
      manualBarCuts: [...(prev.manualBarCuts ?? []), cut],
    }));
  };

  const handleDeleteManualCut = (id: string) => {
    const cuts = activeProject.manualBarCuts ?? [];
    const idx = cuts.findIndex((c) => c.id === id);
    const removed = idx >= 0 ? structuredClone(cuts[idx]) : null;
    const projectIdSnapshot = activeProject.id;

    updateActiveProject((prev) => ({
      ...prev,
      manualBarCuts: (prev.manualBarCuts ?? []).filter((c) => c.id !== id),
    }));

    if (removed) {
      notify(`Removed cut ${removed.mark} (${removed.barSizeMm}mm)`, {
        onUndo: () => {
          setProjectState((prev) => ({
            ...prev,
            projects: prev.projects.map((p) => {
              if (p.id !== projectIdSnapshot) return p;
              const nextCuts = [...(p.manualBarCuts ?? [])];
              nextCuts.splice(Math.min(idx, nextCuts.length), 0, removed);
              return { ...p, manualBarCuts: nextCuts, updatedAt: new Date().toISOString() };
            }),
          }));
          notify(`Restored cut ${removed.mark}`);
        },
      });
    }
  };

  const handleUpdatePlanState = (nextPlanState: PlanTakeoffState) => {
    updateActiveProject((prev) => ({
      ...prev,
      planTakeoff: nextPlanState,
    }));
  };

  const handlePushPlanLabelToBoq = (
    _labelId: string,
    payload: {
      tradeId: TradeId;
      title: string;
      mark: string;
      inputs: AnyTradeInputs;
      notes: string;
    },
    existingBoqItemId?: string
  ): string => {
    const existing = existingBoqItemId
      ? activeProject.items.find((i) => i.id === existingBoqItemId)
      : undefined;

    if (existing) {
      const prevSnapshot = structuredClone(existing);
      const projectIdSnapshot = activeProject.id;
      updateActiveProject((prev) => ({
        ...prev,
        items: prev.items.map((it) =>
          it.id === existing.id
            ? {
              ...it,
              title: payload.title,
              structureMark: payload.mark,
              tradeId: payload.tradeId,
              inputs: payload.inputs,
              notes: payload.notes,
            }
            : it
        ),
      }));
      notify(`Updated "${payload.title}" in Project BOQ`, {
        onUndo: () => {
          setProjectState((prev) => ({
            ...prev,
            projects: prev.projects.map((p) =>
              p.id !== projectIdSnapshot
                ? p
                : {
                  ...p,
                  items: p.items.map((it) => (it.id === prevSnapshot.id ? prevSnapshot : it)),
                  updatedAt: new Date().toISOString(),
                }
            ),
          }));
          notify(`Reverted "${prevSnapshot.title}"`);
        },
      });
      return existing.id;
    }

    const newItemId = `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newItem: EstimateLineItem = {
      id: newItemId,
      createdAt: new Date().toISOString(),
      title: payload.title,
      structureMark: payload.mark,
      tradeId: payload.tradeId,
      inputs: payload.inputs,
      notes: payload.notes,
    };
    const projectIdSnapshot = activeProject.id;
    updateActiveProject((prev) => ({
      ...prev,
      items: [...prev.items, newItem],
    }));
    notify(`Sent "${payload.title}" to Project BOQ`, {
      onUndo: () => {
        setProjectState((prev) => ({
          ...prev,
          projects: prev.projects.map((p) =>
            p.id !== projectIdSnapshot
              ? p
              : {
                ...p,
                items: p.items.filter((it) => it.id !== newItemId),
                updatedAt: new Date().toISOString(),
              }
          ),
        }));
        notify(`Removed "${payload.title}" from BOQ`);
      },
    });
    return newItemId;
  };

  const handleSyncCountToBoqMark = (targetMark: string, count: number): number => {
    const prevItems = structuredClone(activeProject.items);
    const projectIdSnapshot = activeProject.id;
    const { items: nextItems, updatedEntries } = syncPlanCountToBoqItems(
      activeProject.items,
      targetMark,
      count
    );
    if (updatedEntries > 0) {
      updateActiveProject((prev) => ({
        ...prev,
        items: nextItems,
      }));
      notify(`Synced mark ${targetMark} → ${Math.round(count)} pcs (${updatedEntries} schedule rows)`, {
        onUndo: () => {
          setProjectState((prev) => ({
            ...prev,
            projects: prev.projects.map((p) =>
              p.id !== projectIdSnapshot
                ? p
                : { ...p, items: prevItems, updatedAt: new Date().toISOString() }
            ),
          }));
          notify(`Reverted mark ${targetMark} counts`);
        },
      });
    }
    return updatedEntries;
  };

  const navItems: {
    id: NavTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = (
    [
      { id: 'calculators', label: 'Calculators', icon: <Calculator className="h-3.5 w-3.5" /> },
      {
        id: 'plans',
        label: 'Plans',
        icon: <MapIcon className="h-3.5 w-3.5" />,
        badge: activeProject.planTakeoff?.labels?.length ?? 0,
      },
      {
        id: 'boq',
        label: 'Project BOQ',
        icon: <ClipboardList className="h-3.5 w-3.5" />,
        badge: activeProject.items?.length ?? 0,
      },
      {
        id: 'bom',
        label: 'Material BOM',
        icon: <Package className="h-3.5 w-3.5" />,
        badge: bom.length,
      },
      {
        id: 'cutting',
        label: 'Cutting List',
        icon: <Scissors className="h-3.5 w-3.5" />,
        badge: cuttingPlan.totals.totalBarsToOrder,
      },
      {
        id: 'nscp',
        label: 'NSCP Check',
        icon: <ShieldCheck className="h-3.5 w-3.5" />,
        badge: nscpAudit.counts.fail + nscpAudit.counts.warn,
      },
      { id: 'prices', label: 'Price Book', icon: <BookOpen className="h-3.5 w-3.5" /> },
    ] as {
      id: NavTab;
      label: string;
      icon: React.ReactNode;
      badge?: number;
    }[]
  ).filter((item) => allowedSet.has(item.id));

  const recedeStyle: React.CSSProperties | undefined =
    (settingsOpen || adminOpen) && !prefersReduced
      ? {
        transform: 'scale(0.988)',
        transition: 'transform 340ms cubic-bezier(0.22, 1, 0.36, 1)',
      }
      : {
        transition: 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1)',
      };

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-[#1D1D1F]">
      {/* Print-Only Formal Philippine Estimate Header */}
      <div className="hidden print-only mb-4 border-b-2 border-slate-900 pb-3">
        <div className="flex items-start justify-between">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-slate-600">
              KiLIFE V2 Construction Cost Estimate ({activeProject.mode === 'dpwh' ? 'DPWH DUPA Format' : 'Private Contractor Format'})
            </div>
            <h1 className="mt-0.5 text-lg font-bold text-black">{activeProject.name}</h1>
            <div className="text-xs text-slate-700">
              Location: {activeProject.location} ({activeProject.region})
              {activeProject.client ? ` • Client: ${activeProject.client}` : ''}
              {activeProject.floorAreaSqm > 0 ? ` • Floor Area: ${activeProject.floorAreaSqm} m²` : ''}
            </div>
          </div>
          <div className="text-right text-xs text-slate-700">
            <div className="font-mono-num font-bold text-black">
              Total: {formatPHP(summary.grandTotal)}
            </div>
            <div>Generated: {formatDateManila(new Date().toISOString())} (PHT)</div>
          </div>
        </div>
      </div>

      {/* Main Workspace Shell (subtly recedes when modal sheet opens) */}
      <div style={recedeStyle} className="origin-top">
        {/* Translucent Floating Navigation Chrome (§12 Materials & Scroll Edge) */}
        <header
          data-scrolled={isScrolled}
          className="no-print apple-glass-chrome sticky top-0 z-30"
        >
          <div className="mx-auto max-w-7xl px-4 pt-3 pb-2.5 sm:px-6">
            {/* Row 1: Identity + Project Switcher + Live Estimate Pill + Mode Control */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Brand + Active Project */}
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-gradient-to-b from-[#0077ED] to-[#005CC5] text-white shadow-[0_2px_8px_rgba(0,113,227,0.32),inset_0_1px_0_rgba(255,255,255,0.28)]">
                  <Compass className="h-[18px] w-[18px]" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="apple-caption text-[11px] font-bold tracking-wide text-[#0071E3]">
                      {isPlansOnly ? 'KiLIFE Plans' : 'KiLIFE V2'}
                    </span>
                    <ChevronRight className="hidden h-3 w-3 text-[#86868B] sm:inline" />
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      className="btn-press truncate rounded-md px-1 -mx-1 text-[14px] font-semibold tracking-[-0.015em] text-[#1D1D1F] hover:bg-black/[0.04]"
                      title="Open project settings or switch project"
                    >
                      {activeProject.name}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#6E6E73]">
                    {isPlansOnly ? (
                      <>
                        <span>Blueprint Takeoff Studio</span>
                        <span className="text-black/20">·</span>
                        <span>
                          {activeProject.planTakeoff?.labels?.length ?? 0} takeoff label
                          {(activeProject.planTakeoff?.labels?.length ?? 0) === 1 ? '' : 's'}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>{activeProject.region}</span>
                        <span className="text-black/20">·</span>
                        <span>
                          {activeProject.floorAreaSqm > 0
                            ? `${activeProject.floorAreaSqm} m²`
                            : 'Area unset'}
                        </span>
                        <span className="text-black/20">·</span>
                        <span
                          className={`font-medium ${activeProject.mode === 'dpwh' ? 'text-[#D95D08]' : 'text-[#1D1D1F]'
                            }`}
                        >
                          {activeProject.mode === 'dpwh' ? 'DPWH DUPA' : 'Private'}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Right Controls: Live Total + Sliding Mode Control + Projects Sheet */}
              <div className="flex items-center gap-2.5">
                {!isPlansOnly &&
                  (allowedSet.has('boq') ? (
                    <button
                      type="button"
                      onClick={() => navigateTab('boq')}
                      className="btn-press hidden rounded-xl bg-black/[0.04] px-3 py-1.5 text-right transition-colors hover:bg-black/[0.065] md:block"
                      title="Jump to Project BOQ summary"
                    >
                      <div className="apple-caption text-[9.5px] font-semibold uppercase text-[#6E6E73]">
                        {activeProject.mode === 'dpwh' ? 'Total ABC' : 'Est. Contract'}
                      </div>
                      <div className="font-mono-num text-[13px] font-bold tracking-[-0.01em] text-[#1D1D1F]">
                        {formatPHPCompact(summary.grandTotal)}
                        {summary.costPerSqm != null && (
                          <span className="ml-1.5 text-[11px] font-medium text-[#6E6E73]">
                            {formatPHPCompact(summary.costPerSqm)}/m²
                          </span>
                        )}
                      </div>
                    </button>
                  ) : (
                    <div
                      className="hidden rounded-xl bg-black/[0.04] px-3 py-1.5 text-right md:block"
                      title="Current project total"
                    >
                      <div className="apple-caption text-[9.5px] font-semibold uppercase text-[#6E6E73]">
                        {activeProject.mode === 'dpwh' ? 'Total ABC' : 'Est. Contract'}
                      </div>
                      <div className="font-mono-num text-[13px] font-bold tracking-[-0.01em] text-[#1D1D1F]">
                        {formatPHPCompact(summary.grandTotal)}
                        {summary.costPerSqm != null && (
                          <span className="ml-1.5 text-[11px] font-medium text-[#6E6E73]">
                            {formatPHPCompact(summary.costPerSqm)}/m²
                          </span>
                        )}
                      </div>
                    </div>
                  ))}

                {!isPlansOnly && (
                  <AppleSegmentedControl<EstimationMode>
                    size="xs"
                    ariaLabel="Estimation basis mode"
                    value={activeProject.mode}
                    onChange={handleChangeMode}
                    options={[
                      {
                        value: 'private',
                        label: 'Private',
                        activeTextClass: 'text-[#1D1D1F]',
                      },
                      {
                        value: 'dpwh',
                        label: 'DPWH',
                        activeThumbClass:
                          'bg-[#D95D08] shadow-[0_1px_4px_rgba(217,93,8,0.35)]',
                        activeTextClass: 'text-white',
                      },
                    ]}
                  />
                )}

                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="btn-press inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white/90 px-3 py-1.5 text-xs font-semibold text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-white"
                >
                  <Settings2 className="h-3.5 w-3.5 text-[#6E6E73]" />
                  <span className="hidden sm:inline">Projects</span>
                </button>

                {/* Signed-In User Pill + Owner Admin Access + Lock */}
                <div className="flex items-center gap-1.5">
                  {session.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => setAdminOpen(true)}
                      className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#EEF5FF] px-3 py-1.5 text-xs font-semibold text-[#0071E3] ring-1 ring-[#0071E3]/20 hover:bg-[#DCEBFF]"
                      title="Manage user access & passwords (Admin only)"
                    >
                      <Shield className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Access</span>
                    </button>
                  )}

                  <span
                    className="hidden items-center rounded-full bg-black/[0.045] px-2.5 py-1 text-[11px] font-semibold text-[#515154] lg:inline-flex"
                    title={
                      isFullModuleAccess(allowedModules)
                        ? `Signed in as ${session.name}`
                        : `Signed in as ${session.name} · Allowed: ${allowedModules.map((m) => APP_MODULE_META[m].shortLabel).join(', ')}`
                    }
                  >
                    {session.name}
                  </span>

                  {!__OPEN_BUILD__ && (<button
                    type="button"
                    onClick={() => onLock()}
                    className="btn-press inline-flex h-8 w-8 items-center justify-center rounded-full border border-black/[0.08] bg-white/90 text-[#6E6E73] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-[#FFF0F0] hover:text-[#D70015]"
                    title="Lock / Sign out"
                    aria-label="Lock estimator"
                  >
                    <Lock className="h-3.5 w-3.5" />
                  </button>)}
                </div>
              </div>
            </div>

            {/* Row 2: Fluid Spring Segmented Navigation (hidden when Plans-only for max canvas height) */}
            {!isPlansOnly && (
              <nav
                aria-label="Primary sections"
                className="mt-2.5 flex items-center gap-1 overflow-x-auto pb-0.5"
              >
                <div className="inline-flex items-center gap-0.5 rounded-[12px] bg-black/[0.048] p-[3px]">
                  {navItems.map((tab) => {
                    const isActive = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => navigateTab(tab.id)}
                        className={`relative z-10 inline-flex items-center gap-1.5 whitespace-nowrap rounded-[9px] px-3 py-1.5 text-xs font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/50 ${isActive
                          ? 'text-[#1D1D1F]'
                          : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                          }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="app-main-nav-pill"
                            transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
                            className="pointer-events-none absolute inset-0 -z-10 rounded-[9px] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.1),0_0.5px_1px_rgba(0,0,0,0.05)] ring-1 ring-black/[0.04]"
                          />
                        )}
                        <span className={isActive ? 'text-[#0071E3]' : 'text-[#86868B]'}>
                          {tab.icon}
                        </span>
                        <span>{tab.label}</span>
                        {tab.badge !== undefined && tab.badge > 0 && (
                          <span
                            className={`rounded-full px-1.5 py-[1px] font-mono-num text-[10px] font-semibold transition-colors ${isActive
                              ? 'bg-[#0071E3]/12 text-[#0071E3]'
                              : 'bg-black/[0.06] text-[#6E6E73]'
                              }`}
                          >
                            {tab.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </nav>
            )}
          </div>
          {/* Soft scroll edge fade (visible only when content scrolls underneath) */}
          <div className="apple-scroll-edge -mb-[14px]" />
        </header>

        {/* Main Content */}
        <main
          className={`mx-auto px-4 py-6 sm:px-6 ${activeTab === 'plans' ? 'max-w-[1680px]' : 'max-w-7xl'
            }`}
        >
          {/* Dismissible Quick Start Strip on empty projects */}
          <AnimatePresence>
            {activeProject.items.length === 0 &&
              !quickStartDismissed &&
              (allowedSet.has('calculators') || allowedSet.has('boq')) && (
              <motion.div
                initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0, marginBottom: 0 }}
                transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
                className="no-print mb-5 overflow-hidden"
              >
                <div className="apple-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-[#6E6E73]">
                    <span className="rounded-full bg-[#0071E3] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                      Quick Start
                    </span>
                    <span>
                      <strong className="text-[#1D1D1F]">1.</strong> Edit marks (
                      <span className="font-mono-num font-medium text-[#1D1D1F]">C1, B1, F1, W1</span>)
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-black/20" />
                    <span>
                      <strong className="text-[#1D1D1F]">2.</strong> Add to{' '}
                      <strong className="text-[#1D1D1F]">Project BOQ</strong>
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-black/20" />
                    <span>
                      <strong className="text-[#1D1D1F]">3.</strong> Review{' '}
                      <strong className="text-[#1D1D1F]">BOQ, BOM &amp; Cutting List</strong>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleLoadSampleProject}
                      className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#D95D08] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_2px_8px_rgba(217,93,8,0.28)] hover:bg-[#BE4F04]"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Sample 2-Storey House
                    </button>
                    <button
                      type="button"
                      onClick={handleLoadSampleRoadProject}
                      className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_2px_8px_rgba(0,113,227,0.28)] hover:bg-[#0062C4]"
                    >
                      <Route className="h-3.5 w-3.5" />
                      Sample DPWH Road
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickStartDismissed(true)}
                      className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-black/[0.05] hover:text-[#1D1D1F]"
                      title="Dismiss quick start"
                      aria-label="Dismiss quick start"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {activeTab === 'calculators' && allowedSet.has('calculators') && (
            <CalculatorWorkspace
              project={activeProject}
              priceBook={priceBook}
              priceMap={priceMap}
              activeTrade={activeTrade}
              onSelectTrade={handleSelectTrade}
              inputs={draftInputsByTrade[activeTrade]}
              onChangeInputs={handleChangeCurrentInputs}
              itemTitle={itemTitle}
              onChangeItemTitle={setItemTitle}
              itemMark={itemMark}
              onChangeItemMark={setItemMark}
              itemNotes={itemNotes}
              onChangeItemNotes={setItemNotes}
              editingItemId={editingItemId}
              onCancelEdit={() => {
                setEditingItemId(null);
                setItemTitle('');
                setItemMark('');
                setItemNotes('');
              }}
              onCommitItem={handleCommitItem}
              onCommitSplitItems={handleCommitSplitItems}
              onResetTradeDefaults={handleResetTradeDefaults}
              concreteDraft={draftInputsByTrade.concrete as ConcreteInputs}
              onSyncFromConcrete={handleSyncFromConcrete}
              onAddCustomPriceItem={
                allowedSet.has('prices') ? handleAddCustomPriceItem : undefined
              }
            />
          )}

          {activeTab === 'plans' && allowedSet.has('plans') && (
            <PlansTakeoffView
              project={activeProject}
              bundleReloadTick={bundleReloadTick}
              allowBoqSync={allowedSet.has('boq')}
              onUpdatePlanState={handleUpdatePlanState}
              onPushLabelToBoq={handlePushPlanLabelToBoq}
              onSyncCountToBoqMark={handleSyncCountToBoqMark}
              onSaveWorkFile={handleSaveActiveWorkFile}
              onOpenWorkFile={handleOpenWorkFileFromPlans}
              onNotify={(msg) => notify(msg)}
            />
          )}

          {activeTab === 'boq' && allowedSet.has('boq') && (
            <EstimateBoqView
              project={activeProject}
              evaluatedItems={evaluatedItems}
              summary={summary}
              onChangeMode={handleChangeMode}
              onUpdatePrivateConfig={handleUpdatePrivateConfig}
              onUpdateDpwhConfig={handleUpdateDpwhConfig}
              onEditItem={allowedSet.has('calculators') ? handleEditBoqItem : undefined}
              onDuplicateItem={handleDuplicateBoqItem}
              onDeleteItem={handleDeleteBoqItem}
              onLoadSampleProject={handleLoadSampleProject}
              onLoadSampleRoadProject={handleLoadSampleRoadProject}
              onJumpToCalculators={
                allowedSet.has('calculators') ? () => navigateTab('calculators') : undefined
              }
              onAddFromPriceBook={
                allowedSet.has('calculators') ? handleOpenCustomBoqBuilder : undefined
              }
              onJumpToCuttingList={
                allowedSet.has('cutting') ? () => navigateTab('cutting') : undefined
              }
              onNotify={(msg) => notify(msg)}
            />
          )}

          {activeTab === 'bom' && allowedSet.has('bom') && (
            <ConsolidatedBomView
              project={activeProject}
              bom={bom}
              onQuickUpdatePrice={allowedSet.has('prices') ? handleUpdatePrice : undefined}
              onJumpToCuttingList={
                allowedSet.has('cutting') ? () => navigateTab('cutting') : undefined
              }
              onNotify={(msg) => notify(msg)}
            />
          )}

          {activeTab === 'cutting' && allowedSet.has('cutting') && (
            <CuttingListView
              project={activeProject}
              plan={cuttingPlan}
              onUpdateCuttingConfig={handleUpdateCuttingConfig}
              onSetDiameterStockLength={handleSetDiameterStockLength}
              onAddManualCut={handleAddManualCut}
              onDeleteManualCut={handleDeleteManualCut}
              onLoadSampleProject={handleLoadSampleProject}
              onJumpToRebarCalc={
                allowedSet.has('calculators')
                  ? () => {
                      setActiveTrade('rebar');
                      navigateTab('calculators');
                    }
                  : undefined
              }
              onNotify={(msg) => notify(msg)}
            />
          )}

          {activeTab === 'nscp' && allowedSet.has('nscp') && (
            <NscpCheckerView
              project={activeProject}
              audit={nscpAudit}
              seismicCategory={nscpSeismicCategory}
              onChangeSeismicCategory={setNscpSeismicCategory}
              onEditBoqItem={allowedSet.has('calculators') ? handleEditBoqItem : undefined}
              onJumpToCalculators={
                allowedSet.has('calculators') ? () => navigateTab('calculators') : undefined
              }
              onLoadSampleProject={handleLoadSampleProject}
            />
          )}

          {activeTab === 'prices' && allowedSet.has('prices') && (
            <PriceBookView
              priceBook={priceBook}
              project={activeProject}
              onUpdatePrice={handleUpdatePrice}
              onAddCustomItem={handleAddCustomPriceItem}
              onUpdateCustomItem={handleUpdateCustomPriceItem}
              onDeleteCustomItem={handleDeleteCustomPriceItem}
              onLinkItemToBoq={
                allowedSet.has('calculators') ? handleLinkPriceItemToBoq : undefined
              }
              onResetAllPrices={handleResetAllPrices}
            />
          )}

          <footer className="no-print mt-10 pb-4 text-center text-[11px] text-[#86868B]">
            KiLIFE V2 Estimator · Created by Nikko Quilay.
          </footer>
        </main>
      </div>

      {/* Owner Admin Access Control Modal */}
      {session.role === 'admin' && (
        <AdminAccessModal
          open={adminOpen}
          onClose={() => setAdminOpen(false)}
          session={session}
          initialConfig={adminConfig}
          webAppUrl={webAppUrl}
          onAdminCredentialsUpdated={onAdminCredentialsUpdated}
          onConfigSynced={onAdminConfigSynced}
          onNotify={(msg) => notify(msg)}
        />
      )}

      {/* Fluid Draggable Project Settings Sheet */}
      <ProjectSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        projects={projectState.projects}
        activeProject={activeProject}
        priceBook={priceBook}
        onSelectProject={(id) => {
          if (id !== projectState.activeId) resetCalculatorDrafts();
          setProjectState((prev) => ({ ...prev, activeId: id }));
          clearCalculatorMeta();
        }}
        onCreateProject={handleCreateProject}
        onLoadSampleProject={handleLoadSampleProject}
        onLoadSampleRoadProject={handleLoadSampleRoadProject}
        onDeleteProject={handleDeleteProject}
        onUpdateProject={(patch) => updateActiveProject((prev) => ({ ...prev, ...patch }))}
        onSaveActiveWorkFile={handleSaveActiveWorkFile}
        onImportBundle={handleImportBundle}
        onNotify={(msg) => notify(msg)}
      />

      {/* Frosted Dark Glass Floating Pill Toast with Agency / Undo (§12 Materialize & §16 Forgiveness) */}
      <div className="no-print pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center px-4">
        <AnimatePresence mode="wait">
          {toast && (
            <motion.div
              key={toast.id}
              initial={
                prefersReduced
                  ? { opacity: 0 }
                  : { opacity: 0, y: 14, scale: 0.94, filter: 'blur(6px)' }
              }
              animate={
                prefersReduced
                  ? { opacity: 1 }
                  : { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }
              }
              exit={
                prefersReduced
                  ? { opacity: 0 }
                  : { opacity: 0, y: 10, scale: 0.96, filter: 'blur(4px)' }
              }
              transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
              className="apple-glass-dark pointer-events-auto flex items-center gap-2.5 rounded-full py-2 pl-3.5 pr-3 text-xs font-medium text-white"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34C759]" />
              <span className="max-w-[70vw] truncate sm:max-w-md">{toast.text}</span>
              {toast.onUndo && (
                <button
                  type="button"
                  onClick={() => {
                    const fn = toast.onUndo;
                    setToast(null);
                    fn?.();
                  }}
                  className="btn-press ml-1 inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-[#64D2FF] hover:bg-white/25"
                >
                  <RotateCcw className="h-3 w-3" />
                  {toast.undoLabel ?? 'Undo'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Dismiss notification"
                className="btn-press rounded-full p-0.5 text-white/50 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

// Cloudflare (open) build: no login. Each visitor works on projects saved in their own browser only.
const OPEN_SESSION: AccessSession = {
  username: '',
  code: '',
  name: 'Local workspace',
  role: 'guest',
  runtime: 'local',
  allowedModules: normalizeAllowedModules(undefined, 'guest'),
};

function OpenRoot() {
  return (
    <AppShell
      session={OPEN_SESSION}
      adminConfig={null}
      onLock={() => {}}
      onAdminCredentialsUpdated={() => {}}
      onAdminConfigSynced={() => {}}
    />
  );
}

function AccessProtectedRoot() {
  const boot = useMemo(() => getGasBootPayload(), []);
  const gasMode = isGasRuntime() || Boolean(boot);
  const isAdminOnlyRoute = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    const a = (params.get('admin') || '').toLowerCase();
    const p = (params.get('panel') || '').toLowerCase();
    return a === '1' || a === 'true' || a === 'yes' || p === 'admin';
  }, []);
  const estimatorUrl = useMemo(() => {
    if (boot?.webAppUrl) return boot.webAppUrl;
    if (typeof window === 'undefined') return '';
    return `${window.location.origin}${window.location.pathname}`;
  }, [boot?.webAppUrl]);

  const [session, setSession] = useState<AccessSession | null>(() => {
    if (boot) {
      if (isAdminOnlyRoute && boot.session.role !== 'admin') return null;
      return {
        username: boot.session.username,
        code: boot.session.code,
        name: boot.session.name,
        role: boot.session.role,
        runtime: 'gas',
        allowedModules: normalizeAllowedModules(boot.session.allowedModules, boot.session.role),
      };
    }
    return null;
  });
  const [adminConfig, setAdminConfig] = useState<AccessConfig | null>(
    () => boot?.adminData ?? null
  );
  const [checking, setChecking] = useState<boolean>(() => !boot);
  const [gateError, setGateError] = useState<string>('');
  const [standaloneToast, setStandaloneToast] = useState<string | null>(null);
  const [initialCreds] = useState(() => loadStoredCredentials());

  useEffect(() => {
    if (!standaloneToast) return;
    const t = window.setTimeout(() => setStandaloneToast(null), 2800);
    return () => window.clearTimeout(t);
  }, [standaloneToast]);

  useEffect(() => {
    if (boot) return;
    let cancelled = false;
    (async () => {
      setChecking(true);
      const res = await verifyAccess(initialCreds.username, initialCreds.code);
      if (cancelled) return;
      setChecking(false);
      if (res.ok && res.role) {
        if (isAdminOnlyRoute && res.role !== 'admin') {
          setGateError(
            initialCreds.username || initialCreds.code
              ? 'Owner Admin credentials are required for the Admin Console.'
              : ''
          );
          return;
        }
        if (initialCreds.username && initialCreds.code) {
          saveStoredCredentials(initialCreds.username, initialCreds.code);
        }
        setSession({
          username: res.username ?? initialCreds.username,
          code: initialCreds.code,
          name: res.name ?? (res.username || 'Visitor'),
          role: res.role,
          runtime: isGasRuntime() ? 'gas' : 'local',
          allowedModules: normalizeAllowedModules(res.allowedModules, res.role),
        });
        if (res.adminData) setAdminConfig(res.adminData);
        setGateError('');
      } else {
        setGateError(
          !initialCreds.username && !initialCreds.code ? '' : (res.error ?? 'Access denied.')
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [boot, initialCreds, isAdminOnlyRoute]);

  const handleUnlock = async (username: string, code: string) => {
    setChecking(true);
    setGateError('');
    const res = await verifyAccess(username, code);
    setChecking(false);
    if (!res.ok || !res.role) {
      setGateError(res.error ?? 'Invalid User or Access Code.');
      return;
    }
    if (isAdminOnlyRoute && res.role !== 'admin') {
      setGateError('Owner Admin credentials are required for the Admin Console.');
      return;
    }
    if (username && code) {
      saveStoredCredentials(username, code);
    }
    setSession({
      username: res.username ?? username,
      code,
      name: res.name ?? (res.username || 'Visitor'),
      role: res.role,
      runtime: isGasRuntime() ? 'gas' : 'local',
      allowedModules: normalizeAllowedModules(res.allowedModules, res.role),
    });
    setAdminConfig(res.adminData ?? null);
  };

  const handleLock = (reason?: string) => {
    clearStoredCredentials();
    setSession(null);
    setAdminConfig(null);
    setGateError(reason || 'Locked. Enter your User and Access Code to continue.');
  };

  const handleAdminCredentialsUpdated = (newUser: string, newCode: string) => {
    saveStoredCredentials(newUser, newCode);
    setSession((prev) =>
      prev
        ? {
            ...prev,
            username: newUser,
            code: newCode,
            name: `${newUser} (Admin)`,
          }
        : prev
    );
  };

  if (!session) {
    return (
      <AccessGate
        initialUser={initialCreds.username}
        initialCode={initialCreds.code}
        checking={checking}
        error={gateError}
        isGas={gasMode}
        adminOnly={isAdminOnlyRoute}
        estimatorUrl={estimatorUrl}
        onSubmit={(u, c) => void handleUnlock(u, c)}
      />
    );
  }

  if (isAdminOnlyRoute && session.role === 'admin') {
    return (
      <>
        <AdminAccessModal
          open
          standalone
          session={session}
          initialConfig={adminConfig}
          webAppUrl={estimatorUrl}
          onClose={() => {}}
          onLock={() => handleLock()}
          onAdminCredentialsUpdated={handleAdminCredentialsUpdated}
          onConfigSynced={setAdminConfig}
          onNotify={(msg) => setStandaloneToast(msg)}
        />
        {standaloneToast && (
          <div className="fixed bottom-5 right-5 z-50 rounded-full bg-[#1D1D1F] px-4 py-2 text-xs font-semibold text-white shadow-lg">
            {standaloneToast}
          </div>
        )}
      </>
    );
  }

  return (
    <AppShell
      session={session}
      adminConfig={adminConfig}
      webAppUrl={boot?.webAppUrl}
      onLock={handleLock}
      onAdminCredentialsUpdated={handleAdminCredentialsUpdated}
      onAdminConfigSynced={setAdminConfig}
    />
  );
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    const msg = this.state.error.message || String(this.state.error);
    const stack = this.state.error.stack || '';
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F5F7] p-6 text-[#1D1D1F]">
        <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-xl ring-1 ring-black/[0.08]">
          <h2 className="text-base font-bold text-[#D70015]">
            KiLIFE V2 hit a display error
          </h2>
          <p className="mt-1.5 text-xs text-[#515154]">
            A saved project or browser state caused a render error instead of loading normally.
          </p>
          <pre className="mt-3 max-h-40 overflow-auto rounded-xl bg-[#F5F5F7] p-3 font-mono text-[11px] text-[#1D1D1F]">
            {msg}
            {stack ? `\n\n${stack}` : ''}
          </pre>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-full bg-[#0071E3] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0062C4]"
            >
              Reload App
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.removeItem('ph_csa_estimator_projects_v1');
                  localStorage.removeItem('ph_csa_estimator_active_project_v1');
                  localStorage.removeItem('ph_csa_estimator_price_book_v1');
                } catch {
                  // ignore
                }
                window.location.reload();
              }}
              className="rounded-full bg-[#FFF0F0] px-4 py-2 text-xs font-semibold text-[#D70015] hover:bg-[#FFE0E0]"
            >
              Reset Saved Local Data &amp; Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <MotionConfig reducedMotion="user">
        {__OPEN_BUILD__ ? <OpenRoot /> : <AccessProtectedRoot />}
      </MotionConfig>
    </AppErrorBoundary>
  );
}
