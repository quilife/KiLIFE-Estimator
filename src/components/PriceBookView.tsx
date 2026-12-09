import React, { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Edit3, Link2, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import {
  DEFAULT_PH_PRICE_BOOK,
  formatRebarPriceName,
  formatSteelGradeFull,
  PRICE_CATEGORY_LABELS,
  resolvePriceCostKind,
} from '../data/phPriceBook';
import { resolveCuttingSettings } from '../engine/cuttingList';
import { countPriceBookBoqLinks } from '../engine/projectSummary';
import type {
  PriceCategory,
  PriceCostKind,
  PriceItem,
  ProjectEstimate,
} from '../types/estimator';
import { APPLE_REDUCED_TRANSITION, APPLE_SPRING_SNAPPY } from '../utils/applePhysics';
import { formatPHP } from '../utils/formatters';

interface PriceBookViewProps {
  priceBook: PriceItem[];
  project: ProjectEstimate;
  onUpdatePrice: (priceId: string, unitPrice: number) => void;
  onAddCustomItem: (item: Omit<PriceItem, 'id' | 'isCustom'>) => PriceItem;
  onUpdateCustomItem: (
    priceId: string,
    patch: Partial<Omit<PriceItem, 'id' | 'isCustom'>>
  ) => void;
  onDeleteCustomItem: (priceId: string) => void;
  onLinkItemToBoq?: (item: PriceItem) => void;
  onResetAllPrices: () => void;
}

const DEFAULT_MAP = Object.fromEntries(DEFAULT_PH_PRICE_BOOK.map((p) => [p.id, p.unitPrice]));

const COMMON_UNITS = ['pc', 'set', 'lot', 'm²', 'l.m.', 'm³', 'kg', 'bag', 'sheet', 'gal', 'roll', 'day', 'hr'];

const COST_KIND_BADGE: Record<PriceCostKind, { label: string; cls: string }> = {
  material: { label: 'Material', cls: 'bg-[#EEF5FF] text-[#005CC5]' },
  labor: { label: 'Labor', cls: 'bg-[#FFF4EB] text-[#B85000]' },
  equipment: { label: 'Equipment', cls: 'bg-[#EDF9F1] text-[#1D8348]' },
};

export const PriceBookView: React.FC<PriceBookViewProps> = ({
  priceBook,
  project,
  onUpdatePrice,
  onAddCustomItem,
  onUpdateCustomItem,
  onDeleteCustomItem,
  onLinkItemToBoq,
  onResetAllPrices,
}) => {
  const prefersReduced = useReducedMotion();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<PriceCategory | 'all'>('all');
  const activeSteelGrade = resolveCuttingSettings(project).steelGrade;

  // Inline custom item composer / editor state
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingCustomId, setEditingCustomId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftSpec, setDraftSpec] = useState('');
  const [draftCategory, setDraftCategory] = useState<PriceCategory>('custom');
  const [draftCostKind, setDraftCostKind] = useState<PriceCostKind>('material');
  const [draftUnit, setDraftUnit] = useState('set');
  const [draftPrice, setDraftPrice] = useState('0');
  const [formError, setFormError] = useState('');

  const boqLinkCounts = useMemo(() => countPriceBookBoqLinks(project), [project]);

  const getDisplayName = (item: PriceItem) =>
    String(item.id ?? '').startsWith('rebar_')
      ? formatRebarPriceName(item.name, activeSteelGrade)
      : item.name;

  const categories = Object.keys(PRICE_CATEGORY_LABELS) as PriceCategory[];

  const customCount = useMemo(
    () => priceBook.filter((p) => p.isCustom || !(p.id in DEFAULT_MAP)).length,
    [priceBook]
  );

  const modifiedCount = useMemo(
    () =>
      priceBook.filter((p) => p.id in DEFAULT_MAP && p.unitPrice !== DEFAULT_MAP[p.id]).length,
    [priceBook]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = priceBook.filter((p) => {
      if (category !== 'all' && p.category !== category) return false;
      if (!q) return true;
      const displayName = String(p.id ?? '').startsWith('rebar_')
        ? formatRebarPriceName(p.name, activeSteelGrade)
        : p.name;
      return (
        displayName.toLowerCase().includes(q) ||
        p.spec.toLowerCase().includes(q) ||
        p.unit.toLowerCase().includes(q) ||
        PRICE_CATEGORY_LABELS[p.category].toLowerCase().includes(q)
      );
    });
    // Put custom items first when viewing All or Custom so manual additions are immediately visible
    return [...list].sort((a, b) => {
      const aCust = a.isCustom || !(a.id in DEFAULT_MAP) ? 1 : 0;
      const bCust = b.isCustom || !(b.id in DEFAULT_MAP) ? 1 : 0;
      return bCust - aCust;
    });
  }, [priceBook, search, category, activeSteelGrade]);

  const openNewComposer = () => {
    setEditingCustomId(null);
    setDraftName('');
    setDraftSpec('');
    setDraftCategory(category === 'all' ? 'custom' : category);
    setDraftCostKind(
      category === 'labor' ? 'labor' : category === 'equipment' ? 'equipment' : 'material'
    );
    setDraftUnit('set');
    setDraftPrice('');
    setFormError('');
    setComposerOpen(true);
  };

  const openEditComposer = (item: PriceItem) => {
    setEditingCustomId(item.id);
    setDraftName(item.name);
    setDraftSpec(item.spec);
    setDraftCategory(item.category);
    setDraftCostKind(resolvePriceCostKind(item));
    setDraftUnit(item.unit);
    setDraftPrice(String(item.unitPrice));
    setFormError('');
    setComposerOpen(true);
  };

  const closeComposer = () => {
    setComposerOpen(false);
    setEditingCustomId(null);
    setFormError('');
  };

  const handleCategoryPick = (nextCat: PriceCategory) => {
    setDraftCategory(nextCat);
    if (nextCat === 'labor') setDraftCostKind('labor');
    else if (nextCat === 'equipment') setDraftCostKind('equipment');
    else if (nextCat !== 'custom') setDraftCostKind('material');
  };

  const submitCustomItem = (linkImmediately: boolean) => {
    const cleanName = draftName.trim();
    const cleanUnit = draftUnit.trim() || 'pc';
    const parsedPrice = parseFloat(draftPrice);
    if (cleanName.length < 2) {
      setFormError('Enter an item name (at least 2 characters).');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setFormError('Enter a valid non-negative PHP unit price.');
      return;
    }

    const payload: Omit<PriceItem, 'id' | 'isCustom'> = {
      name: cleanName,
      spec: draftSpec.trim() || 'Custom manual Price Book entry',
      category: draftCategory,
      costKind: draftCostKind,
      unit: cleanUnit,
      unitPrice: parsedPrice,
    };

    if (editingCustomId) {
      onUpdateCustomItem(editingCustomId, payload);
      const updated: PriceItem = { id: editingCustomId, isCustom: true, ...payload };
      closeComposer();
      if (linkImmediately) onLinkItemToBoq?.(updated);
      return;
    }

    const created = onAddCustomItem(payload);
    closeComposer();
    if (linkImmediately) {
      onLinkItemToBoq?.(created);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        <div>
          <h2 className="apple-title text-[20px] font-semibold text-[#1D1D1F]">
            Philippine Unit Price &amp; Labor Rate Book (PHP)
          </h2>
          <p className="mt-0.5 text-xs text-[#6E6E73]">
            Edit PH baseline rates or add your own custom materials, labor, and equipment — link any row directly to the BOQ and changes recalculate live.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => (composerOpen && !editingCustomId ? closeComposer() : openNewComposer())}
            className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_2px_8px_rgba(0,113,227,0.28)] hover:bg-[#0062C4]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Custom Item
          </button>
          <button
            type="button"
            disabled={modifiedCount === 0}
            onClick={onResetAllPrices}
            className="btn-press inline-flex items-center gap-1.5 rounded-full border border-black/[0.09] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1D1D1F] shadow-2xs hover:bg-[#FFF4EB] hover:text-[#D95D08] disabled:opacity-45"
            title="Resets built-in PH baseline prices only (keeps your custom items)"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset PH Baseline ({modifiedCount} edited)
          </button>
        </div>
      </div>

      {/* Inline Add / Edit Custom Price Book Item Card */}
      {composerOpen && (
        <div className="apple-card space-y-3.5 rounded-2xl border border-[#0071E3]/25 bg-[#F8FBFF] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#1D1D1F]">
                {editingCustomId ? 'Edit Custom Price Book Item' : 'Add Manual Item to Price Book'}
              </h3>
              <p className="text-[11px] text-[#6E6E73]">
                Saved locally and bundled inside `.kilife.json` work files. Link it to any BOQ division with live price sync.
              </p>
            </div>
            <button
              type="button"
              onClick={closeComposer}
              className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
              title="Close form"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <label className="flex flex-col gap-1 sm:col-span-5">
              <span className="text-[11px] leading-4 font-medium text-[#1D1D1F]">
                Item Name *
              </span>
              <input
                type="text"
                value={draftName}
                onChange={(e) => {
                  setDraftName(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="e.g. Flush Door 0.80×2.10m w/ Jamb & Lockset"
                className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 text-xs leading-4 font-medium"
              />
            </label>

            <label className="flex flex-col gap-1 sm:col-span-3">
              <span className="text-[11px] leading-4 font-medium text-[#1D1D1F]">Category</span>
              <select
                value={draftCategory}
                onChange={(e) => handleCategoryPick(e.target.value as PriceCategory)}
                className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 text-xs leading-4 font-medium"
              >
                <option value="custom">{PRICE_CATEGORY_LABELS.custom}</option>
                {categories
                  .filter((c) => c !== 'custom')
                  .map((cat) => (
                    <option key={cat} value={cat}>
                      {PRICE_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-[11px] leading-4 font-medium text-[#1D1D1F]">Cost Bucket</span>
              <select
                value={draftCostKind}
                onChange={(e) => setDraftCostKind(e.target.value as PriceCostKind)}
                className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 text-xs leading-4 font-medium"
              >
                <option value="material">Material</option>
                <option value="labor">Labor</option>
                <option value="equipment">Equipment</option>
              </select>
            </label>

            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-[11px] leading-4 font-medium text-[#1D1D1F]">Unit *</span>
              <input
                type="text"
                list="kilife-unit-presets"
                value={draftUnit}
                onChange={(e) => setDraftUnit(e.target.value)}
                placeholder="set, pc, m²..."
                className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 font-mono-num text-xs leading-4 font-medium"
              />
              <datalist id="kilife-unit-presets">
                {COMMON_UNITS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </label>

            <label className="flex flex-col gap-1 sm:col-span-4">
              <span className="text-[11px] leading-4 font-medium text-[#1D1D1F]">
                Unit Price (PHP) *
              </span>
              <div className="relative flex items-center">
                <span className="pointer-events-none absolute left-2.5 text-xs text-[#86868B]">
                  ₱
                </span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={draftPrice}
                  onChange={(e) => {
                    setDraftPrice(e.target.value);
                    if (formError) setFormError('');
                  }}
                  placeholder="0.00"
                  className="apple-input h-[34px] w-full rounded-xl bg-white pl-6 pr-2.5 font-mono-num text-xs leading-4 font-semibold"
                />
              </div>
            </label>

            <label className="flex flex-col gap-1 sm:col-span-8">
              <span className="text-[11px] leading-4 font-medium text-[#1D1D1F]">
                Specification / Supplier Note
              </span>
              <input
                type="text"
                value={draftSpec}
                onChange={(e) => setDraftSpec(e.target.value)}
                placeholder="e.g. Kiln-dried marine flush door, Wilcon / supplier quote"
                className="apple-input h-[34px] w-full rounded-xl bg-white px-2.5 text-xs leading-4 font-medium"
              />
            </label>
          </div>

          {formError && (
            <div className="text-xs font-medium text-[#D70015]">{formError}</div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeComposer}
              className="btn-press rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-[#515154] ring-1 ring-black/[0.08] hover:bg-black/[0.04]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => submitCustomItem(false)}
              className="btn-press rounded-full bg-[#1D1D1F] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#3A3A3C]"
            >
              {editingCustomId ? 'Save Changes' : 'Save to Price Book'}
            </button>
            {onLinkItemToBoq && (
              <button
                type="button"
                onClick={() => submitCustomItem(true)}
                className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-4 py-1.5 text-xs font-semibold text-white shadow-[0_2px_8px_rgba(0,113,227,0.28)] hover:bg-[#0062C4]"
              >
                <Link2 className="h-3.5 w-3.5" />
                Save &amp; Link to BOQ
              </button>
            )}
          </div>
        </div>
      )}

      {/* Regional Labor & Steel Grade Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#EEF5FF] px-4 py-3 text-xs text-[#515154] ring-1 ring-[#0071E3]/15">
        <div>
          Active Project Region:{' '}
          <strong className="text-[#005CC5]">{project.region}</strong> — Labor rates below are{' '}
          <strong className="text-[#1D1D1F]">NCR Baseline</strong> and scale automatically by{' '}
          <span className="font-mono-num font-semibold text-[#D95D08]">
            {project.laborRegionMultiplier.toFixed(2)}×
          </span>{' '}
          for this project.
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {customCount > 0 && (
            <span className="rounded-full bg-[#EDF9F1] px-2.5 py-0.5 text-[11px] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20">
              {customCount} Custom Item{customCount === 1 ? '' : 's'}
            </span>
          )}
          <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#005CC5] ring-1 ring-[#0071E3]/20">
            Rebar Grade: {formatSteelGradeFull(activeSteelGrade)}
          </span>
        </div>
      </div>

      {/* Search + Sliding Category Pills */}
      <div className="apple-card flex flex-wrap items-center gap-3 rounded-2xl p-3.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-2.5 h-3.5 w-3.5 text-[#86868B]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search cement, rebar, CHB, custom items, PCCP, labor..."
            className="apple-input w-full rounded-full bg-[#F5F5F7] py-1.5 pl-9 pr-3.5 text-xs focus:bg-white"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => setCategory('all')}
            className={`btn-press relative z-10 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
              category === 'all'
                ? 'text-white'
                : 'bg-[#F2F2F7] text-[#515154] hover:text-[#1D1D1F]'
            }`}
          >
            {category === 'all' && (
              <motion.span
                layoutId="pricebook-category-pill"
                transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
                className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-[#1D1D1F]"
              />
            )}
            All ({priceBook.length})
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`btn-press relative z-10 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                category === cat
                  ? 'text-white'
                  : 'bg-[#F2F2F7] text-[#515154] hover:text-[#1D1D1F]'
              }`}
            >
              {category === cat && (
                <motion.span
                  layoutId="pricebook-category-pill"
                  transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
                  className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-[#1D1D1F]"
                />
              )}
              {PRICE_CATEGORY_LABELS[cat]}
              {cat === 'custom' && customCount > 0 ? ` (${customCount})` : ''}
            </button>
          ))}
        </div>
      </div>

      {/* Price Table */}
      <div className="apple-card overflow-hidden rounded-2xl">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-black/[0.06] bg-[#FAFAFC] text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                <th className="px-5 py-3">Item &amp; Specification</th>
                <th className="px-3 py-3">Category</th>
                <th className="px-3 py-3">Unit</th>
                <th className="px-3 py-3 text-right">PH Baseline</th>
                <th className="px-3 py-3 text-right">Your Unit Price (PHP)</th>
                <th className="px-4 py-3 text-right">BOQ Link</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-[#86868B]">
                    No items match this filter. Click{' '}
                    <button
                      type="button"
                      onClick={openNewComposer}
                      className="font-semibold text-[#0071E3] hover:underline"
                    >
                      + Add Custom Item
                    </button>{' '}
                    to create one.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const isCustom = Boolean(item.isCustom || !(item.id in DEFAULT_MAP));
                  const defPrice = DEFAULT_MAP[item.id];
                  const isModified = !isCustom && item.unitPrice !== defPrice;
                  const costKind = resolvePriceCostKind(item);
                  const linkedCount = boqLinkCounts[item.id] ?? 0;
                  const effectiveLabor =
                    costKind === 'labor' && project.laborRegionMultiplier !== 1
                      ? item.unitPrice * project.laborRegionMultiplier
                      : null;

                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors ${
                        isCustom
                          ? 'bg-[#F8FBFF]/65 hover:bg-[#EEF5FF]/55'
                          : isModified
                            ? 'bg-[#FFFBF2]'
                            : 'hover:bg-[#F7F7FA]'
                      }`}
                    >
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#1D1D1F]">
                          <span>{getDisplayName(item)}</span>
                          {isCustom && (
                            <span className="rounded-full bg-[#1D1D1F] px-2 py-0.5 text-[9.5px] font-semibold text-white">
                              Custom
                            </span>
                          )}
                          {isCustom && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[9.5px] font-semibold ${COST_KIND_BADGE[costKind].cls}`}
                            >
                              {COST_KIND_BADGE[costKind].label}
                            </span>
                          )}
                          {isModified && (
                            <span className="rounded-full bg-[#FFF0D1] px-2 py-0.5 text-[10px] font-semibold text-[#9A5B00]">
                              Edited
                            </span>
                          )}
                          {linkedCount > 0 && (
                            <span className="rounded-full bg-[#EDF9F1] px-2 py-0.5 text-[10px] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20">
                              Linked ({linkedCount})
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#6E6E73]">{item.spec}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-[11px] text-[#6E6E73]">
                        {PRICE_CATEGORY_LABELS[item.category]}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono-num text-[#515154]">
                        {item.unit}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono-num text-[#86868B]">
                        {isCustom ? 'Manual' : formatPHP(defPrice)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <div className="relative">
                            <span className="pointer-events-none absolute left-2.5 top-1.5 text-xs text-[#86868B]">
                              ₱
                            </span>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={item.unitPrice}
                              onChange={(e) => {
                                const parsed = parseFloat(e.target.value);
                                if (Number.isFinite(parsed) && parsed >= 0) {
                                  onUpdatePrice(item.id, parsed);
                                }
                              }}
                              className="apple-input h-[32px] w-28 rounded-xl pl-6 pr-2.5 text-right font-mono-num text-xs font-semibold"
                            />
                          </div>
                          {isModified && (
                            <button
                              type="button"
                              onClick={() => onUpdatePrice(item.id, defPrice)}
                              className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
                              title="Revert to PH baseline"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        {effectiveLabor != null && (
                          <div className="mt-0.5 font-mono-num text-[10px] text-[#D95D08]">
                            Regional eff.: {formatPHP(effectiveLabor)}/{item.unit}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {onLinkItemToBoq && (
                            <button
                              type="button"
                              onClick={() => onLinkItemToBoq(item)}
                              className="btn-press inline-flex items-center gap-1 rounded-full bg-[#EEF5FF] px-2.5 py-1 text-[11px] font-semibold text-[#0071E3] ring-1 ring-[#0071E3]/20 hover:bg-[#DCEBFF]"
                              title="Link this Price Book item to a BOQ line item"
                            >
                              <Link2 className="h-3 w-3" />
                              + BOQ
                            </button>
                          )}
                          {isCustom && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditComposer(item)}
                                className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-black/[0.06] hover:text-[#0071E3]"
                                title="Edit custom item details"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteCustomItem(item.id)}
                                className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-[#FF3B30]/10 hover:text-[#D70015]"
                                title={
                                  linkedCount > 0
                                    ? `Delete custom item (${linkedCount} BOQ link(s) will keep snapshot rate)`
                                    : 'Delete custom item'
                                }
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
