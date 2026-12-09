import type {
  ConsolidatedBomRow,
  CustomBoqInputs,
  EstimateLineItem,
  MaterialLine,
  PriceItem,
  ProjectCostSummary,
  ProjectEstimate,
  TakeoffResult,
} from '../types/estimator';
import {
  formatRebarPriceName,
  formatSteelGradeFull,
  formatSteelGradeShort,
} from '../data/phPriceBook';
import { calculateTrade, type CalcContext } from './csaCalculators';
import {
  buildProjectCuttingPlan,
  REBAR_PRICE_ID_BY_MM,
  REBAR_UNIT_WEIGHT_KG_M,
  resolveCuttingSettings,
  type ProjectCuttingPlan,
} from './cuttingList';

const WHOLE_UNITS = new Set(['bag', 'pc', 'sheet', 'pack', 'gal', 'roll', 'tube']);

export const MANUAL_CUTS_BOQ_ITEM_ID = '__manual_bar_cuts__';

/**
 * Counts how many Custom BOQ rows in a project currently reference each `priceId`.
 * Used by Price Book to display live linkage badges and warn before deleting a linked custom item.
 */
export function countPriceBookBoqLinks(project: ProjectEstimate): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of project.items ?? []) {
    if (item.tradeId !== 'custom_boq') continue;
    const inp = item.inputs as CustomBoqInputs;
    for (const entry of inp.entries ?? []) {
      if (entry.priceId) {
        counts[entry.priceId] = (counts[entry.priceId] ?? 0) + 1;
      }
    }
  }
  return counts;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function ceilClean(n: number): number {
  return Math.ceil(Math.round(n * 1e6) / 1e6);
}

function parseRebarMmFromPriceId(priceId: string): number | null {
  const m = /^rebar_(\d+)mm_kg$/.exec(String(priceId ?? ''));
  return m ? Number(m[1]) : null;
}

export interface EvaluatedEstimateItem {
  item: EstimateLineItem;
  takeoff: TakeoffResult;
  /** Marked-up total allocated proportionally in the active Private / DPWH mode */
  markedUpTotal: number;
  markedUpUnitCost: number;
}

/**
 * DPWH D.O. 197 (2016) standard OCM & Contractor's Profit brackets based on Total Estimated Direct Cost (EDC).
 *  - Up to ₱5M: OCM 15% (12% typical conservative), Profit 10%
 *  - Above ₱5M up to ₱50M: OCM 12% (10% conservative), Profit 8%
 *  - Above ₱50M up to ₱150M: OCM 10% (8% conservative), Profit 8%
 *  - Above ₱150M: OCM 8%, Profit 8%
 */
export function getDpwhAutoBrackets(totalEdc: number): { ocmPct: number; profitPct: number } {
  if (totalEdc <= 5_000_000) return { ocmPct: 15, profitPct: 10 };
  if (totalEdc <= 50_000_000) return { ocmPct: 12, profitPct: 8 };
  if (totalEdc <= 150_000_000) return { ocmPct: 10, profitPct: 8 };
  return { ocmPct: 8, profitPct: 8 };
}

export function buildCalcContext(
  project: ProjectEstimate,
  priceMap: Record<string, PriceItem>
): CalcContext {
  const cuttingSettings = resolveCuttingSettings(project);
  const laborPctOverride =
    project.mode === 'private' && project.privateConfig?.laborMode === 'pct_of_material'
      ? project.privateConfig.laborPctOfMaterial
      : null;

  return {
    priceMap,
    laborRegionMultiplier:
      Number.isFinite(project.laborRegionMultiplier) && project.laborRegionMultiplier > 0
        ? project.laborRegionMultiplier
        : 1.0,
    laborPctOverride,
    steelGrade: cuttingSettings.steelGrade,
  };
}

/**
 * Recomputes materialCost, optional % of material labor, directCost, and unitDirectCost
 * after reconciling Cutting List commercial bar weights & costs into a takeoff.
 */
function recomputeTakeoffCosts(
  item: EstimateLineItem,
  takeoff: TakeoffResult,
  ctx: CalcContext,
  cuttingPlan: ProjectCuttingPlan
): TakeoffResult {
  const materialCost = r2(takeoff.materials.reduce((sum, m) => sum + m.total, 0));
  let labor = takeoff.labor;

  if (ctx.laborPctOverride != null && ctx.laborPctOverride > 0 && materialCost > 0) {
    const pctLabor = r2(materialCost * (ctx.laborPctOverride / 100));
    labor = [
      {
        priceId: 'labor_pakyaw_pct',
        role: `Labor Allowance (${ctx.laborPctOverride}% of Material Cost)`,
        unit: 'lot',
        qty: 1,
        rate: pctLabor,
        total: pctLabor,
        note: 'Private Contractor % of material cost basis',
      },
    ];
  }

  const laborCost = r2(labor.reduce((sum, l) => sum + l.total, 0));
  const equipmentCost = r2(takeoff.equipment.reduce((sum, e) => sum + e.total, 0));
  const directCost = r2(materialCost + laborCost + equipmentCost);

  let primaryQty = takeoff.primaryQty;
  let summaryBadge = takeoff.summaryBadge;
  const formulaNotes = [...takeoff.formulaNotes];

  if (item.tradeId === 'rebar') {
    const orderedRebarKg = r2(
      takeoff.materials
        .filter((m) => String(m.priceId ?? '').startsWith('rebar_'))
        .reduce((sum, m) => sum + m.orderQty, 0)
    );
    if (orderedRebarKg > 0) {
      primaryQty = orderedRebarKg;
      const markCount = takeoff.markBreakdown?.length ?? 0;
      const markPrefix =
        markCount > 1 && takeoff.marksSummary
          ? `${markCount} marks (${takeoff.marksSummary}) • `
          : '';
      summaryBadge = `${markPrefix}${orderedRebarKg} kg ordered • Cutting List synced`;
    }
    formulaNotes.unshift(
      `Synced with 1D Cutting List (${formatSteelGradeFull(cuttingPlan.settings.steelGrade)}): ordered rebar reflects NSCP end hooks, 135° seismic ties, lap splices & commercial bar offcuts.`
    );
  } else if (item.tradeId === 'masonry') {
    formulaNotes.push(
      `CHB 10mm reinforcing bars synced with 1D Cutting List (${formatSteelGradeShort(cuttingPlan.settings.steelGrade)}) commercial bar purchase.`
    );
  }

  const unitDirectCost = primaryQty > 0 ? r2(directCost / primaryQty) : 0;

  return {
    ...takeoff,
    primaryQty,
    summaryBadge,
    formulaNotes,
    labor,
    materialCost,
    laborCost,
    equipmentCost,
    directCost,
    unitDirectCost,
  };
}

export function evaluateProject(
  project: ProjectEstimate,
  priceMap: Record<string, PriceItem>
): {
  evaluatedItems: EvaluatedEstimateItem[];
  summary: ProjectCostSummary;
  bom: ConsolidatedBomRow[];
  cuttingPlan: ProjectCuttingPlan;
} {
  const ctx = buildCalcContext(project, priceMap);

  const safeItems = Array.isArray(project.items) ? project.items : [];
  const rawEvaluated = safeItems.map((item) => ({
    item,
    takeoff: calculateTrade(item.tradeId, item.inputs, ctx),
  }));

  // Build exact 1D commercial bar Cutting Plan & reconcile purchased bars back into BOQ + BOM
  const cuttingPlan = buildProjectCuttingPlan(project, priceMap);
  const evalById = new Map(rawEvaluated.map((entry) => [entry.item.id, entry]));
  const touchedItemIds = new Set<string>();
  const manualMaterials: MaterialLine[] = [];
  let manualNetTotalKg = 0;

  for (const d of cuttingPlan.byDiameter) {
    const priceId = REBAR_PRICE_ID_BY_MM[d.barSizeMm];
    if (!priceId) continue;

    const itemNetKgMap = new Map<string, number>();
    let manualNetKg = 0;

    for (const row of d.bbsRows) {
      if (row.sourceItemId && evalById.has(row.sourceItemId)) {
        itemNetKgMap.set(
          row.sourceItemId,
          (itemNetKgMap.get(row.sourceItemId) ?? 0) + row.totalWeightKg
        );
      } else {
        manualNetKg += row.totalWeightKg;
      }
    }

    const buckets: Array<{ kind: 'item' | 'manual'; itemId?: string; netKg: number }> = [];
    for (const [itemId, netKg] of itemNetKgMap.entries()) {
      if (netKg > 0) buckets.push({ kind: 'item', itemId, netKg });
    }
    if (manualNetKg > 0) {
      buckets.push({ kind: 'manual', netKg: manualNetKg });
    }

    const totalBbsKg = buckets.reduce((s, b) => s + b.netKg, 0);
    if (totalBbsKg <= 0) continue;

    // Allocate ordered kg & cost proportionally across sources, absorbing ±0.01 rounding into largest bucket
    let largestIdx = 0;
    for (let i = 1; i < buckets.length; i++) {
      if (buckets[i].netKg > buckets[largestIdx].netKg) largestIdx = i;
    }

    const allocKg = buckets.map((b) => r2(d.totalOrderedWeightKg * (b.netKg / totalBbsKg)));
    const allocCost = buckets.map((b) => r2(d.estimatedMaterialCost * (b.netKg / totalBbsKg)));
    const sumKg = r2(allocKg.reduce((s, v) => s + v, 0));
    const sumCost = r2(allocCost.reduce((s, v) => s + v, 0));
    allocKg[largestIdx] = r2(allocKg[largestIdx] + (d.totalOrderedWeightKg - sumKg));
    allocCost[largestIdx] = r2(allocCost[largestIdx] + (d.estimatedMaterialCost - sumCost));

    const priceEntry = priceMap[priceId];
    const unitPrice = priceEntry?.unitPrice ?? 51;
    const formattedName = formatRebarPriceName(
      priceEntry?.name ?? `Deformed Steel Bar ${d.barSizeMm}mm`,
      cuttingPlan.settings.steelGrade
    );
    const syncNote = `Cutting List synced: ${d.stockLengthM}m stock (${d.wastePct}% offcut · ${d.barsToOrder} pcs total)`;

    for (let i = 0; i < buckets.length; i++) {
      const b = buckets[i];
      const line: MaterialLine = {
        priceId,
        name: formattedName,
        unit: 'kg',
        rawQty: r2(b.netKg),
        orderQty: allocKg[i],
        unitPrice,
        total: allocCost[i],
        note: syncNote,
      };

      if (b.kind === 'item' && b.itemId) {
        const entry = evalById.get(b.itemId)!;
        const materials = [...entry.takeoff.materials];
        const matIdx = materials.findIndex((m) => m.priceId === priceId);
        if (matIdx >= 0) {
          materials[matIdx] = line;
        } else {
          materials.push(line);
        }
        entry.takeoff = { ...entry.takeoff, materials };
        touchedItemIds.add(b.itemId);
      } else {
        manualMaterials.push(line);
        manualNetTotalKg += b.netKg;
      }
    }
  }

  for (const itemId of touchedItemIds) {
    const entry = evalById.get(itemId);
    if (!entry) continue;
    entry.takeoff = recomputeTakeoffCosts(entry.item, entry.takeoff, ctx, cuttingPlan);
  }

  // If the user entered custom Manual Bar Cuts in Cutting List, reflect them in BOQ totals cleanly
  if (manualMaterials.length > 0) {
    const orderedManualKg = r2(manualMaterials.reduce((s, m) => s + m.orderQty, 0));
    const manualMaterialCost = r2(manualMaterials.reduce((s, m) => s + m.total, 0));
    const laborRate = r2((priceMap['labor_rebar_kg']?.unitPrice ?? 18) * ctx.laborRegionMultiplier);
    const manualLaborQty = r2(manualNetTotalKg);
    const manualLabor =
      ctx.laborPctOverride != null && ctx.laborPctOverride > 0 && manualMaterialCost > 0
        ? [
            {
              priceId: 'labor_pakyaw_pct',
              role: `Labor Allowance (${ctx.laborPctOverride}% of Material Cost)`,
              unit: 'lot',
              qty: 1,
              rate: r2(manualMaterialCost * (ctx.laborPctOverride / 100)),
              total: r2(manualMaterialCost * (ctx.laborPctOverride / 100)),
              note: 'Private Contractor % of material cost basis',
            },
          ]
        : [
            {
              priceId: 'labor_rebar_kg',
              role: priceMap['labor_rebar_kg']?.name ?? 'Rebar Cutting, Bending & Tying Labor',
              unit: priceMap['labor_rebar_kg']?.unit ?? 'kg',
              qty: manualLaborQty,
              rate: laborRate,
              total: r2(manualLaborQty * laborRate),
              note: 'Cutting, bending & installation of custom bars',
            },
          ];
    const manualLaborCost = r2(manualLabor.reduce((s, l) => s + l.total, 0));
    const manualDirectCost = r2(manualMaterialCost + manualLaborCost);

    const syntheticItem: EstimateLineItem = {
      id: MANUAL_CUTS_BOQ_ITEM_ID,
      tradeId: 'rebar',
      title: 'Custom Cutting List Bars (Manual Entries)',
      structureMark: 'CUSTOM',
      notes: 'Auto-synced from Cutting List manual bar cuts',
      inputs: {
        mode: 'direct_bar',
        length: 0,
        width: 0,
        spacingX: 0.15,
        spacingY: 0.15,
        layers: 1,
        memberLength: 0,
        memberCount: 1,
        mainBarCount: 4,
        coreWidth: 0.22,
        coreDepth: 0.22,
        stirrupSpacing: 0.15,
        stirrupSizeMm: 10,
        cutLength: 6,
        cutCount: 0,
        barSizeMm: 16,
        commercialLength: cuttingPlan.settings.stockLengthM,
        spliceWastePct: 0,
        tieWireFactor: 0,
      },
      createdAt: project.updatedAt,
    };

    rawEvaluated.push({
      item: syntheticItem,
      takeoff: {
        tradeId: 'rebar',
        division: 'structural',
        dpwhItemCode: 'Item 902',
        dpwhItemTitle: `Reinforcing Steel — Custom Cuts (${formatSteelGradeShort(cuttingPlan.settings.steelGrade)})`,
        primaryQty: orderedManualKg,
        primaryUnit: 'kg',
        summaryBadge: `${orderedManualKg} kg ordered • Cutting List manual entries`,
        marksSummary: 'CUSTOM',
        markBreakdown: [],
        formulaNotes: [
          `Auto-synced from ${project.manualBarCuts?.length ?? 0} manual bar cut entry(ies) in the Cutting List tab.`,
        ],
        materials: manualMaterials,
        labor: manualLabor,
        equipment: [],
        materialCost: manualMaterialCost,
        laborCost: manualLaborCost,
        equipmentCost: 0,
        directCost: manualDirectCost,
        unitDirectCost: orderedManualKg > 0 ? r2(manualDirectCost / orderedManualKg) : 0,
      },
    });
  }

  const totalMaterial = r2(rawEvaluated.reduce((s, e) => s + e.takeoff.materialCost, 0));
  const totalLabor = r2(rawEvaluated.reduce((s, e) => s + e.takeoff.laborCost, 0));
  const totalEquipment = r2(rawEvaluated.reduce((s, e) => s + e.takeoff.equipmentCost, 0));
  const totalDirectCost = r2(totalMaterial + totalLabor + totalEquipment);

  const indirectBreakdown: ProjectCostSummary['indirectBreakdown'] = [];
  let vatLabel = 'VAT (12%)';
  let vatPct = 0;
  let vatAmount = 0;
  let effectiveOcmPct: number | undefined;
  let effectiveProfitPct: number | undefined;

  if (project.mode === 'private') {
    const cfg = project.privateConfig;
    if (cfg.mobilizationPct > 0) {
      indirectBreakdown.push({
        label: 'General Requirements / Mobilization',
        pct: cfg.mobilizationPct,
        amount: r2(totalDirectCost * (cfg.mobilizationPct / 100)),
      });
    }
    if (cfg.overheadPct > 0) {
      indirectBreakdown.push({
        label: 'Overhead & Supervision',
        pct: cfg.overheadPct,
        amount: r2(totalDirectCost * (cfg.overheadPct / 100)),
      });
    }
    if (cfg.profitPct > 0) {
      indirectBreakdown.push({
        label: "Contractor's Profit",
        pct: cfg.profitPct,
        amount: r2(totalDirectCost * (cfg.profitPct / 100)),
      });
    }
    if (cfg.contingencyPct > 0) {
      indirectBreakdown.push({
        label: 'Contingency Reserve',
        pct: cfg.contingencyPct,
        amount: r2(totalDirectCost * (cfg.contingencyPct / 100)),
      });
    }
    const subtotalBeforeVat = r2(
      totalDirectCost + indirectBreakdown.reduce((s, x) => s + x.amount, 0)
    );
    vatPct = cfg.vatEnabled ? cfg.vatPct : 0;
    vatLabel = cfg.vatEnabled ? `Value Added Tax (${cfg.vatPct}% VAT)` : 'VAT (Excluded)';
    vatAmount = cfg.vatEnabled ? r2(subtotalBeforeVat * (cfg.vatPct / 100)) : 0;
  } else {
    // DPWH DUPA Mode
    const cfg = project.dpwhConfig;
    const auto = getDpwhAutoBrackets(totalDirectCost);
    effectiveOcmPct = cfg.autoBracket ? auto.ocmPct : cfg.ocmPct;
    effectiveProfitPct = cfg.autoBracket ? auto.profitPct : cfg.profitPct;

    const ocmAmt = r2(totalDirectCost * (effectiveOcmPct / 100));
    const cpAmt = r2(totalDirectCost * (effectiveProfitPct / 100));

    indirectBreakdown.push(
      {
        label: 'OCM (Overhead, Contingencies & Misc.)',
        pct: effectiveOcmPct,
        amount: ocmAmt,
      },
      {
        label: "CP (Contractor's Profit)",
        pct: effectiveProfitPct,
        amount: cpAmt,
      }
    );

    const baseForVat = r2(totalDirectCost + ocmAmt + cpAmt);
    vatPct = cfg.vatPct;
    vatLabel = `VAT (${cfg.vatPct}% on EDC + OCM + CP)`;
    vatAmount = r2(baseForVat * (cfg.vatPct / 100));
  }

  const totalIndirectBeforeVat = r2(indirectBreakdown.reduce((s, x) => s + x.amount, 0));
  const grandTotal = r2(totalDirectCost + totalIndirectBeforeVat + vatAmount);
  const markupMultiplier = totalDirectCost > 0 ? grandTotal / totalDirectCost : 1;

  const evaluatedItems: EvaluatedEstimateItem[] = rawEvaluated.map(({ item, takeoff }) => {
    const markedUpTotal = r2(takeoff.directCost * markupMultiplier);
    const markedUpUnitCost =
      takeoff.primaryQty > 0 ? r2(markedUpTotal / takeoff.primaryQty) : 0;
    return {
      item,
      takeoff,
      markedUpTotal,
      markedUpUnitCost,
    };
  });

  // Consolidated BOM: sum rawQty across all estimate items, then round orderQty once.
  // For rebar, drive exact whole commercial bar orders directly from the 1D Cutting List!
  const bomAcc = new Map<
    string,
    {
      priceId: string;
      name: string;
      unit: string;
      category: ConsolidatedBomRow['category'];
      totalRawQty: number;
      unitPrice: number;
      usedInItems: Set<string>;
    }
  >();

  for (const { item, takeoff } of rawEvaluated) {
    for (const mat of takeoff.materials) {
      if (mat.rawQty <= 0 && mat.orderQty <= 0) continue;
      const existing = bomAcc.get(mat.priceId);
      const priceEntry = priceMap[mat.priceId];
      if (existing) {
        existing.totalRawQty += mat.rawQty;
        existing.usedInItems.add(item.title);
      } else {
        bomAcc.set(mat.priceId, {
          priceId: mat.priceId,
          name: mat.name,
          unit: mat.unit,
          category: priceEntry?.category ?? 'custom',
          totalRawQty: mat.rawQty,
          unitPrice: mat.unitPrice,
          usedInItems: new Set([item.title]),
        });
      }
    }
  }

  const cuttingByPriceId = new Map(
    cuttingPlan.byDiameter
      .map((d) => [REBAR_PRICE_ID_BY_MM[d.barSizeMm], d] as const)
      .filter((pair): pair is [string, (typeof cuttingPlan.byDiameter)[number]] => Boolean(pair[0]))
  );

  const bom: ConsolidatedBomRow[] = [];

  for (const row of bomAcc.values()) {
    const cutDiag = cuttingByPriceId.get(row.priceId);
    if (cutDiag) {
      const priceEntry = priceMap[row.priceId];
      const unitPrice = priceEntry?.unitPrice ?? row.unitPrice;
      const pricePerPiece = r2(cutDiag.stockLengthM * cutDiag.unitWeightKgM * unitPrice);
      bom.push({
        priceId: row.priceId,
        name: formatRebarPriceName(
          priceEntry?.name ?? row.name,
          cuttingPlan.settings.steelGrade
        ),
        unit: 'pc',
        category: 'steel_rebar',
        totalRawQty: cutDiag.totalNetWeightKg,
        totalOrderQty: cutDiag.barsToOrder,
        unitPrice,
        totalCost: cutDiag.estimatedMaterialCost,
        usedInItems: Array.from(row.usedInItems),
        orderPieces: cutDiag.barsToOrder,
        stockLengthM: cutDiag.stockLengthM,
        orderWeightKg: cutDiag.totalOrderedWeightKg,
        pricePerPiece,
        cuttingWastePct: cutDiag.wastePct,
      });
      continue;
    }

    // Fallback for rebar excluded from Cutting List (e.g. CHB 10mm when includeChbRebar === false):
    // still order in whole commercial bars (pcs), never decimal kg!
    const fallbackRebarMm = parseRebarMmFromPriceId(row.priceId);
    if (fallbackRebarMm != null) {
      const unitW = REBAR_UNIT_WEIGHT_KG_M[fallbackRebarMm] ?? 0.617;
      const stockLen = cuttingPlan.settings.stockLengthM || 6;
      const kgPerBar = stockLen * unitW;
      const pcs = row.totalRawQty > 0 ? ceilClean(row.totalRawQty / kgPerBar) : 0;
      const orderWeightKg = r2(pcs * kgPerBar);
      const pricePerPiece = r2(kgPerBar * row.unitPrice);
      const wastePct =
        orderWeightKg > 0 ? r2(((orderWeightKg - row.totalRawQty) / orderWeightKg) * 100) : 0;
      bom.push({
        priceId: row.priceId,
        name: formatRebarPriceName(row.name, cuttingPlan.settings.steelGrade),
        unit: 'pc',
        category: 'steel_rebar',
        totalRawQty: r2(row.totalRawQty),
        totalOrderQty: pcs,
        unitPrice: row.unitPrice,
        totalCost: r2(orderWeightKg * row.unitPrice),
        usedInItems: Array.from(row.usedInItems),
        orderPieces: pcs,
        stockLengthM: stockLen,
        orderWeightKg,
        pricePerPiece,
        cuttingWastePct: Math.max(0, wastePct),
      });
      continue;
    }

    const totalOrderQty = WHOLE_UNITS.has(row.unit)
      ? ceilClean(row.totalRawQty)
      : r2(row.totalRawQty);
    bom.push({
      priceId: row.priceId,
      name: row.name,
      unit: row.unit,
      category: row.category,
      totalRawQty: r2(row.totalRawQty),
      totalOrderQty,
      unitPrice: row.unitPrice,
      totalCost: r2(totalOrderQty * row.unitPrice),
      usedInItems: Array.from(row.usedInItems),
    });
  }

  bom.sort((a, b) => b.totalCost - a.totalCost);

  const summary: ProjectCostSummary = {
    totalMaterial,
    totalLabor,
    totalEquipment,
    totalDirectCost,
    indirectBreakdown,
    totalIndirectBeforeVat,
    vatLabel,
    vatPct,
    vatAmount,
    grandTotal,
    costPerSqm: project.floorAreaSqm > 0 ? r2(grandTotal / project.floorAreaSqm) : null,
    effectiveOcmPct,
    effectiveProfitPct,
  };

  return { evaluatedItems, summary, bom, cuttingPlan };
}
