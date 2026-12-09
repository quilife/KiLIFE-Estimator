import { DEFAULT_PH_PRICE_BOOK, PRICE_CATEGORY_LABELS } from '../data/phPriceBook';
import { createBlankProject, TRADES_BY_ID } from '../data/tradesMeta';
import { resolvePlanTakeoffState } from '../engine/planGeometry';
import type {
  AnyTradeInputs,
  EstimateLineItem,
  PriceCategory,
  PriceCostKind,
  PriceItem,
  ProjectEstimate,
  TradeId,
} from '../types/estimator';

const PROJECTS_KEY = 'ph_csa_estimator_projects_v1';
const ACTIVE_PROJECT_KEY = 'ph_csa_estimator_active_project_v1';
const PRICE_BOOK_KEY = 'ph_csa_estimator_price_book_v1';

export function mergePriceBookWithDefaults(saved: PriceItem[]): PriceItem[] {
  const validSaved = Array.isArray(saved)
    ? saved.filter((p): p is PriceItem => Boolean(p && typeof p === 'object' && typeof p.id === 'string'))
    : [];
  const savedMap = new Map(validSaved.map((p) => [p.id, p]));
  const defaultIds = new Set(DEFAULT_PH_PRICE_BOOK.map((d) => d.id));

  // Merge with defaults so newly added built-in items always exist while preserving valid user overrides
  const mergedDefaults = DEFAULT_PH_PRICE_BOOK.map((def) => {
    const override = savedMap.get(def.id);
    if (
      override &&
      typeof override.unitPrice === 'number' &&
      Number.isFinite(override.unitPrice) &&
      override.unitPrice >= 0
    ) {
      return { ...def, unitPrice: override.unitPrice };
    }
    return def;
  });

  // Preserve any user-created custom Price Book items across reloads & .kilife.json bundles
  const validCategories = new Set(Object.keys(PRICE_CATEGORY_LABELS) as PriceCategory[]);
  const customItems: PriceItem[] = [];
  const seenCustom = new Set<string>();
  for (const p of validSaved) {
    if (defaultIds.has(p.id) || seenCustom.has(p.id)) continue;
    const cleanName = typeof p.name === 'string' ? p.name.trim() : '';
    const cleanUnit = typeof p.unit === 'string' && p.unit.trim() ? p.unit.trim() : 'pc';
    const price =
      typeof p.unitPrice === 'number' && Number.isFinite(p.unitPrice) && p.unitPrice >= 0
        ? p.unitPrice
        : 0;
    if (!cleanName) continue;
    seenCustom.add(p.id);
    const cat: PriceCategory = validCategories.has(p.category) ? p.category : 'custom';
    const costKind: PriceCostKind | undefined =
      p.costKind === 'material' || p.costKind === 'labor' || p.costKind === 'equipment'
        ? p.costKind
        : undefined;
    customItems.push({
      id: p.id,
      name: cleanName,
      unit: cleanUnit,
      unitPrice: price,
      category: cat,
      spec: typeof p.spec === 'string' ? p.spec : '',
      ...(costKind ? { costKind } : {}),
      isCustom: true,
    });
  }

  return [...mergedDefaults, ...customItems];
}

export function sanitizeLoadedProject(raw: unknown): ProjectEstimate | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<ProjectEstimate>;
  const base = createBlankProject(
    typeof p.name === 'string' && p.name.trim() ? p.name : 'KiLIFE V2 Estimate'
  );

  const safeItems: EstimateLineItem[] = Array.isArray(p.items)
    ? p.items
        .filter((it): it is EstimateLineItem => {
          if (!it || typeof it !== 'object') return false;
          const tid = (it as Partial<EstimateLineItem>).tradeId as TradeId | undefined;
          return Boolean(tid && tid in TRADES_BY_ID);
        })
        .map((it, idx) => {
          const tradeMeta = TRADES_BY_ID[it.tradeId];
          const safeInputs =
            it.inputs && typeof it.inputs === 'object'
              ? ({ ...structuredClone(tradeMeta.defaultInputs), ...it.inputs } as AnyTradeInputs)
              : structuredClone(tradeMeta.defaultInputs);
          return {
            id: typeof it.id === 'string' && it.id ? it.id : `item_${Date.now()}_${idx}`,
            createdAt: typeof it.createdAt === 'string' ? it.createdAt : base.updatedAt,
            title: typeof it.title === 'string' && it.title ? it.title : tradeMeta.name,
            structureMark: typeof it.structureMark === 'string' ? it.structureMark : undefined,
            tradeId: it.tradeId,
            inputs: safeInputs,
            notes: typeof it.notes === 'string' ? it.notes : undefined,
          };
        })
    : [];

  return {
    ...base,
    id: typeof p.id === 'string' && p.id ? p.id : base.id,
    name: typeof p.name === 'string' && p.name.trim() ? p.name : base.name,
    client: typeof p.client === 'string' ? p.client : base.client,
    location: typeof p.location === 'string' ? p.location : base.location,
    region: typeof p.region === 'string' ? p.region : base.region,
    laborRegionMultiplier:
      typeof p.laborRegionMultiplier === 'number' &&
      Number.isFinite(p.laborRegionMultiplier) &&
      p.laborRegionMultiplier > 0
        ? p.laborRegionMultiplier
        : base.laborRegionMultiplier,
    floorAreaSqm:
      typeof p.floorAreaSqm === 'number' && Number.isFinite(p.floorAreaSqm) && p.floorAreaSqm >= 0
        ? p.floorAreaSqm
        : base.floorAreaSqm,
    mode: p.mode === 'dpwh' ? 'dpwh' : 'private',
    privateConfig: {
      ...base.privateConfig,
      ...(p.privateConfig && typeof p.privateConfig === 'object' ? p.privateConfig : {}),
    },
    dpwhConfig: {
      ...base.dpwhConfig,
      ...(p.dpwhConfig && typeof p.dpwhConfig === 'object' ? p.dpwhConfig : {}),
    },
    items: safeItems,
    cuttingConfig:
      p.cuttingConfig && typeof p.cuttingConfig === 'object' ? p.cuttingConfig : undefined,
    manualBarCuts: Array.isArray(p.manualBarCuts) ? p.manualBarCuts : undefined,
    planTakeoff:
      p.planTakeoff && typeof p.planTakeoff === 'object'
        ? resolvePlanTakeoffState({ ...base, planTakeoff: p.planTakeoff })
        : undefined,
    updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : base.updatedAt,
  };
}

export function loadPriceBook(): PriceItem[] {
  try {
    const raw = localStorage.getItem(PRICE_BOOK_KEY);
    if (!raw) return DEFAULT_PH_PRICE_BOOK;
    const saved = JSON.parse(raw) as PriceItem[];
    if (!Array.isArray(saved)) return DEFAULT_PH_PRICE_BOOK;
    return mergePriceBookWithDefaults(saved);
  } catch {
    return DEFAULT_PH_PRICE_BOOK;
  }
}

export function savePriceBook(items: PriceItem[]): void {
  try {
    localStorage.setItem(PRICE_BOOK_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export function loadProjects(): { projects: ProjectEstimate[]; activeId: string } {
  try {
    const raw = localStorage.getItem(PROJECTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const sanitized = parsed
          .map(sanitizeLoadedProject)
          .filter((p): p is ProjectEstimate => p !== null);
        if (sanitized.length > 0) {
          const storedActive = localStorage.getItem(ACTIVE_PROJECT_KEY);
          const activeId =
            storedActive && sanitized.some((p) => p.id === storedActive)
              ? storedActive
              : sanitized[0].id;
          return { projects: sanitized, activeId };
        }
      }
    }
  } catch {
    // fallback below
  }
  const initial = createBlankProject('My First KiLIFE V2 Estimate');
  return { projects: [initial], activeId: initial.id };
}

export function saveProjects(projects: ProjectEstimate[], activeId: string): void {
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects));
    localStorage.setItem(ACTIVE_PROJECT_KEY, activeId);
  } catch {
    // ignore storage quota errors
  }
}
