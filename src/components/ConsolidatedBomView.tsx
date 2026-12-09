import React, { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Download, Package, Printer, Scissors, Search } from 'lucide-react';
import { PRICE_CATEGORY_LABELS } from '../data/phPriceBook';
import type {
  ConsolidatedBomRow,
  PriceCategory,
  ProjectEstimate,
} from '../types/estimator';
import { APPLE_REDUCED_TRANSITION, APPLE_SPRING_SNAPPY } from '../utils/applePhysics';
import { exportBomCsv } from '../utils/exporters';
import { formatPHP, formatQty } from '../utils/formatters';

interface ConsolidatedBomViewProps {
  project: ProjectEstimate;
  bom: ConsolidatedBomRow[];
  onQuickUpdatePrice?: (priceId: string, unitPrice: number) => void;
  onJumpToCuttingList?: () => void;
  onNotify: (msg: string) => void;
}

export const ConsolidatedBomView: React.FC<ConsolidatedBomViewProps> = ({
  project,
  bom,
  onQuickUpdatePrice,
  onJumpToCuttingList,
  onNotify,
}) => {
  const prefersReduced = useReducedMotion();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<PriceCategory | 'all'>('all');

  const presentCategories = useMemo(() => {
    const set = new Set(bom.map((b) => b.category));
    return Array.from(set);
  }, [bom]);

  const effectiveCategory: PriceCategory | 'all' =
    category === 'all' || presentCategories.includes(category) ? category : 'all';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bom.filter((row) => {
      if (effectiveCategory !== 'all' && row.category !== effectiveCategory) return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.usedInItems.some((u) => u.toLowerCase().includes(q))
      );
    });
  }, [bom, search, effectiveCategory]);

  const totalBomCost = useMemo(
    () => filtered.reduce((s, r) => s + r.totalCost, 0),
    [filtered]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        <div>
          <h2 className="apple-title text-[20px] font-semibold text-[#1D1D1F]">
            Consolidated Material Order List (BOM)
          </h2>
          <p className="mt-0.5 text-xs text-[#6E6E73]">
            Rolls up identical materials across all BOQ items so you round once instead of over-ordering. Rebar orders sync directly with the 1D Cutting List in whole commercial bars (pcs).
          </p>
        </div>
        <div className="no-print flex items-center gap-2">
          <button
            type="button"
            disabled={bom.length === 0}
            onClick={() => {
              exportBomCsv(project, bom);
              onNotify('Exported Consolidated Material Order List (.csv)');
            }}
            className="btn-press inline-flex items-center gap-1.5 rounded-full border border-black/[0.09] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1D1D1F] shadow-2xs hover:bg-[#FAFAFC] disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5 text-[#6E6E73]" />
            Export BOM (.csv)
          </button>
          <button
            type="button"
            disabled={bom.length === 0}
            onClick={() => window.print()}
            className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_2px_8px_rgba(0,113,227,0.28)] hover:bg-[#0062C4] disabled:opacity-45"
          >
            <Printer className="h-3.5 w-3.5" />
            Print List
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="no-print apple-card flex flex-wrap items-center gap-3 rounded-2xl p-3.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-2.5 h-3.5 w-3.5 text-[#86868B]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search materials or BOQ scope..."
            className="apple-input w-full rounded-full bg-[#F5F5F7] py-1.5 pl-9 pr-3.5 text-xs focus:bg-white"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => setCategory('all')}
            className={`btn-press relative z-10 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${effectiveCategory === 'all' ? 'text-white' : 'bg-[#F2F2F7] text-[#515154] hover:text-[#1D1D1F]'
              }`}
          >
            {effectiveCategory === 'all' && (
              <motion.span
                layoutId="bom-category-pill"
                transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
                className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-[#1D1D1F]"
              />
            )}
            All ({bom.length})
          </button>
          {presentCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`btn-press relative z-10 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${effectiveCategory === cat ? 'text-white' : 'bg-[#F2F2F7] text-[#515154] hover:text-[#1D1D1F]'
                }`}
            >
              {effectiveCategory === cat && (
                <motion.span
                  layoutId="bom-category-pill"
                  transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
                  className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-[#1D1D1F]"
                />
              )}
              {PRICE_CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>
      </div>

      {bom.length === 0 ? (
        <div className="apple-card rounded-2xl px-6 py-14 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F5F5F7]">
            <Package className="h-6 w-6 text-[#86868B]" />
          </div>
          <div className="apple-headline mt-3 text-base font-semibold text-[#1D1D1F]">
            Material Order List is Empty
          </div>
          <p className="mt-1 text-xs text-[#6E6E73]">
            Add takeoff items to your Project BOQ to generate a consolidated Philippine hardware order list.
          </p>
        </div>
      ) : (
        <div className="print-flat apple-card overflow-hidden rounded-2xl">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-black/[0.06] bg-[#FAFAFC] text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                  <th className="px-5 py-3">Material Description</th>
                  <th className="px-3 py-3 text-right">Raw Qty</th>
                  <th className="px-3 py-3 text-right">Order Qty</th>
                  <th className="px-3 py-3 text-right">Unit Price (₱)</th>
                  <th className="px-5 py-3 text-right">Estimated Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {filtered.map((row) => {
                  const isRebarBars = row.orderPieces != null && row.stockLengthM != null;

                  return (
                    <tr key={row.priceId} className="transition-colors hover:bg-[#F7F7FA]">
                      <td className="px-5 py-3">
                        <div className="font-semibold text-[#1D1D1F]">{row.name}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#6E6E73]">
                          <span className="rounded-full bg-[#F2F2F7] px-2 py-0.5 text-[10px] font-medium text-[#515154]">
                            {PRICE_CATEGORY_LABELS[row.category]}
                          </span>
                          {isRebarBars &&
                            (onJumpToCuttingList ? (
                              <button
                                type="button"
                                onClick={onJumpToCuttingList}
                                className="inline-flex items-center gap-1 rounded-full bg-[#EDF9F1] px-2 py-0.5 font-mono-num text-[10px] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20 transition-colors hover:bg-[#DEF5E6]"
                                title="Synced with 1D Cutting List — click to inspect bar cutting patterns"
                              >
                                <Scissors className="h-2.5 w-2.5" />
                                Cutting List · {row.stockLengthM}m bar
                                {row.cuttingWastePct != null ? ` (${row.cuttingWastePct}% offcut)` : ''}
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#EDF9F1] px-2 py-0.5 font-mono-num text-[10px] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20">
                                <Scissors className="h-2.5 w-2.5" />
                                {row.stockLengthM}m bar
                                {row.cuttingWastePct != null ? ` (${row.cuttingWastePct}% offcut)` : ''}
                              </span>
                            ))}
                          <span className="max-w-md truncate" title={row.usedInItems.join(', ')}>
                            Used in: {row.usedInItems.slice(0, 3).join(', ')}
                            {row.usedInItems.length > 3 ? ` +${row.usedInItems.length - 3} more` : ''}
                          </span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono-num text-[#6E6E73]">
                        <div>
                          {formatQty(row.totalRawQty)} {isRebarBars ? 'kg' : row.unit}
                        </div>
                        {isRebarBars && (
                          <div className="text-[10px] text-[#86868B]">net cut steel</div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono-num text-[#1D1D1F]">
                        <div className="text-sm font-bold">
                          {formatQty(row.totalOrderQty)}{' '}
                          <span className="text-xs font-normal text-[#86868B]">
                            {isRebarBars ? (row.totalOrderQty === 1 ? 'pc' : 'pcs') : row.unit}
                          </span>
                        </div>
                        {isRebarBars && (
                          <div className="text-[10px] font-medium text-[#6E6E73]">
                            @ {row.stockLengthM}m · {formatQty(row.orderWeightKg ?? 0)} kg
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {onQuickUpdatePrice ? (
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={row.unitPrice}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                if (Number.isFinite(val) && val >= 0) {
                                  onQuickUpdatePrice(row.priceId, val);
                                }
                              }}
                              className="apple-input w-24 rounded-lg border-transparent bg-transparent px-2.5 py-1 text-right font-mono-num text-xs font-medium hover:border-black/[0.15] hover:bg-white focus:bg-white"
                              title={isRebarBars ? 'Edit rebar price per kg (₱/kg)' : 'Edit hardware unit price directly'}
                            />
                          ) : (
                            <span className="font-mono-num text-xs font-medium text-[#1D1D1F]">
                              {formatPHP(row.unitPrice)}
                            </span>
                          )}
                          {isRebarBars && (
                            <span className="text-[10px] text-[#86868B]">/kg</span>
                          )}
                        </div>
                        {isRebarBars && row.pricePerPiece != null && (
                          <div className="font-mono-num text-[10px] text-[#6E6E73]">
                            ≈ {formatPHP(row.pricePerPiece)}/pc
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right font-mono-num font-semibold text-[#0071E3]">
                        {formatPHP(row.totalCost)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-black/[0.1] bg-[#EEF5FF]/70 font-bold text-[#1D1D1F]">
                  <td colSpan={4} className="apple-caption px-5 py-3.5 text-right text-[11px] uppercase text-[#515154]">
                    Consolidated Material Subtotal ({filtered.length} items)
                  </td>
                  <td className="apple-display whitespace-nowrap px-5 py-3.5 text-right text-lg text-[#0071E3]">
                    {formatPHP(totalBomCost)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
