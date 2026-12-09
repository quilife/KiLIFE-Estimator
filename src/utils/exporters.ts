import { DIVISION_META } from '../data/tradesMeta';
import type {
  ConsolidatedBomRow,
  PriceItem,
  ProjectCostSummary,
  ProjectEstimate,
} from '../types/estimator';
import type { EvaluatedEstimateItem } from '../engine/projectSummary';
import type { ProjectCuttingPlan } from '../engine/cuttingList';

function csvEscape(val: string | number): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function downloadBlob(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'kilife-v2-estimate'
  );
}

export function exportBoqCsv(
  project: ProjectEstimate,
  evaluatedItems: EvaluatedEstimateItem[],
  summary: ProjectCostSummary
): void {
  const isDpwh = project.mode === 'dpwh';
  const rows: (string | number)[][] = [
    ['KILIFE V2 COST ESTIMATE — ' + (isDpwh ? 'DPWH DUPA FORMAT' : 'PRIVATE CONTRACTOR FORMAT')],
    ['Project', project.name],
    ['Client', project.client || '-'],
    ['Location / Region', `${project.location} (${project.region}, Labor Factor ${project.laborRegionMultiplier}x)`],
    ['Floor Area (m²)', project.floorAreaSqm || '-'],
    [],
    [
      'Item #',
      'CSA Division',
      ...(isDpwh ? ['DPWH Pay Item'] : []),
      'Mark / Structure Tag',
      'Scope Description',
      'Qty',
      'Unit',
      'Material (PHP)',
      'Labor (PHP)',
      'Equipment (PHP)',
      'Direct Cost (PHP)',
      'Marked-Up Unit Cost (PHP)',
      'Total Cost (PHP)',
      'Notes',
    ],
  ];

  evaluatedItems.forEach((ev, idx) => {
    rows.push([
      idx + 1,
      DIVISION_META[ev.takeoff.division]?.label ?? ev.takeoff.division.toUpperCase(),
      ...(isDpwh ? [ev.takeoff.dpwhItemCode] : []),
      ev.item.structureMark || ev.takeoff.marksSummary || '-',
      ev.item.title,
      ev.takeoff.primaryQty,
      ev.takeoff.primaryUnit,
      ev.takeoff.materialCost,
      ev.takeoff.laborCost,
      ev.takeoff.equipmentCost,
      ev.takeoff.directCost,
      ev.markedUpUnitCost,
      ev.markedUpTotal,
      ev.item.notes ?? '',
    ]);
  });

  rows.push([]);
  rows.push(['SUMMARY']);
  rows.push(['Total Material Cost (PHP)', summary.totalMaterial]);
  rows.push(['Total Labor Cost (PHP)', summary.totalLabor]);
  rows.push(['Total Equipment Cost (PHP)', summary.totalEquipment]);
  rows.push([isDpwh ? 'Estimated Direct Cost (EDC) (PHP)' : 'Total Direct Cost (PHP)', summary.totalDirectCost]);

  for (const ind of summary.indirectBreakdown) {
    rows.push([`${ind.label} (${ind.pct}%)`, ind.amount]);
  }
  rows.push([summary.vatLabel, summary.vatAmount]);
  rows.push([isDpwh ? 'TOTAL ABC / ESTIMATED PROJECT COST (PHP)' : 'GRAND TOTAL CONTRACT ESTIMATE (PHP)', summary.grandTotal]);
  if (summary.costPerSqm != null) {
    rows.push(['Cost per sq.m (PHP/m²)', summary.costPerSqm]);
  }

  const csv = '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  downloadBlob(csv, `${slug(project.name)}-boq-${project.mode}.csv`, 'text/csv;charset=utf-8;');
}

export function exportBomCsv(project: ProjectEstimate, bom: ConsolidatedBomRow[]): void {
  const rows: (string | number)[][] = [
    ['KILIFE V2 CONSOLIDATED MATERIAL ORDER LIST (BOM)'],
    ['Project', project.name],
    ['Location', project.location],
    [],
    [
      'Material Description',
      'Order Unit',
      'Computed Raw Qty',
      'Order Qty',
      'Commercial Bar / Weight Note',
      'Unit Price (PHP)',
      'Price Basis',
      'Estimated Amount (PHP)',
      'Used In Items',
    ],
  ];

  let total = 0;
  for (const row of bom) {
    total += row.totalCost;
    const isRebarBars = row.orderPieces != null && row.stockLengthM != null;
    rows.push([
      row.name,
      isRebarBars ? 'pc' : row.unit,
      row.totalRawQty,
      row.totalOrderQty,
      isRebarBars
        ? `${row.stockLengthM}m bar · ${row.orderWeightKg ?? 0} kg ordered (${row.cuttingWastePct ?? 0}% offcut)`
        : '',
      row.unitPrice,
      isRebarBars
        ? `PHP/kg (≈ PHP ${row.pricePerPiece ?? 0}/pc)`
        : `PHP/${row.unit}`,
      row.totalCost,
      row.usedInItems.join('; '),
    ]);
  }
  rows.push([]);
  rows.push([
    'CONSOLIDATED MATERIAL SUBTOTAL (PHP)',
    '',
    '',
    '',
    '',
    '',
    '',
    Math.round(total * 100) / 100,
    '',
  ]);

  const csv = '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  downloadBlob(csv, `${slug(project.name)}-material-bom.csv`, 'text/csv;charset=utf-8;');
}

export function exportCuttingListCsv(
  project: ProjectEstimate,
  plan: ProjectCuttingPlan
): void {
  const s = plan.settings;
  const rows: (string | number)[][] = [
    ['KILIFE V2 REBAR CUTTING LIST & BAR BENDING SCHEDULE (NSCP 2015)'],
    ['Project', project.name],
    ['Location', project.location],
    [
      'Detailing Basis',
      `${s.steelGrade === 'grade60' ? 'Grade 60 (415 MPa)' : 'Grade 40 (275 MPa)'} | fc' = ${s.concreteMpa} MPa | Splice: ${s.spliceClass} | Staggered 50/50: ${s.staggerSplices ? 'YES' : 'NO'} | 90° End Hooks: ${s.includeEndHooks ? 'YES' : 'NO'}`,
    ],
    [],
    ['1. STOCK ORDER SUMMARY BY BAR DIAMETER'],
    [
      'Bar Size (mm)',
      'Commercial Stock (m)',
      'NSCP Min Lap Splice (m)',
      'Bars to Order (pcs)',
      'Total Ordered Length (m)',
      'Ordered Weight (kg)',
      'Net Cut Weight (kg)',
      'Total Splices',
      'Reusable Offcut (m)',
      'True Scrap (m)',
      'Waste %',
      'Est. Steel Cost (PHP)',
    ],
  ];

  for (const d of plan.byDiameter) {
    rows.push([
      `${d.barSizeMm}mm`,
      d.stockLengthM,
      d.spliceSpec.lapLengthM,
      d.barsToOrder,
      d.totalOrderedLengthM,
      d.totalOrderedWeightKg,
      d.totalNetWeightKg,
      d.totalSplices,
      d.reusableOffcutM,
      d.scrapM,
      `${d.wastePct}%`,
      d.estimatedMaterialCost,
    ]);
  }

  rows.push([]);
  rows.push(['2. BAR BENDING & CUT SCHEDULE (BBS)']);
  rows.push([
    'Bar Size',
    'Mark',
    'Element / Role',
    'Exact Cut Length (m)',
    'Qty (pcs)',
    'Total Length (m)',
    'Weight (kg)',
    'Detailing & Splice Notes',
    'NSCP Splice Zone Rule',
  ]);

  for (const d of plan.byDiameter) {
    for (const r of d.bbsRows) {
      rows.push([
        `${r.barSizeMm}mm`,
        r.mark,
        r.elementLabel,
        r.cutLengthM,
        r.qty,
        r.totalLengthM,
        r.totalWeightKg,
        r.detailNote,
        r.spliceZoneNote,
      ]);
    }
  }

  rows.push([]);
  rows.push(['3. OPTIMIZED 1D CUTTING PATTERNS (FOR SITE STEELMAN)']);
  rows.push([
    'Bar Size',
    'Stock Length (m)',
    'Repeat Bars (pcs)',
    'Cutting Pattern (Mark: Length)',
    'Used Length (m)',
    'Remainder (m)',
    'Offcut Classification',
    'Efficiency %',
  ]);

  for (const d of plan.byDiameter) {
    for (const p of d.patterns) {
      const cutsStr = p.cuts.map((c) => `${c.mark} (${c.lengthM}m)`).join(' + ');
      rows.push([
        `${d.barSizeMm}mm`,
        p.stockLengthM,
        p.repeatCount,
        cutsStr,
        p.usedLengthM,
        p.remainderM,
        p.remainderM <= 0.005 ? 'Zero Scrap' : p.isReusableOffcut ? 'Reusable Offcut' : 'Scrap',
        `${p.utilizationPct}%`,
      ]);
    }
  }

  if (plan.purlinPlan) {
    rows.push([]);
    rows.push(['4. ROOFING STEEL C-PURLINS (6.0m) CUTTING PATTERNS']);
    rows.push(['Stock Length (m)', 'Repeat Bars', 'Cutting Pattern', 'Used (m)', 'Remainder (m)', 'Efficiency %']);
    for (const p of plan.purlinPlan.patterns) {
      rows.push([
        p.stockLengthM,
        p.repeatCount,
        p.cuts.map((c) => `${c.mark} (${c.lengthM}m)`).join(' + '),
        p.usedLengthM,
        p.remainderM,
        `${p.utilizationPct}%`,
      ]);
    }
  }

  const csv = '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  downloadBlob(csv, `${slug(project.name)}-rebar-cutting-list.csv`, 'text/csv;charset=utf-8;');
}

export function exportBackupJson(projects: ProjectEstimate[], priceBook: PriceItem[]): void {
  const payload = {
    schema: 'kilife-v2-estimator/v1',
    exportedAt: new Date().toISOString(),
    projects,
    priceBook,
  };
  downloadBlob(
    JSON.stringify(payload, null, 2),
    `kilife-v2-backup-${new Date().toISOString().slice(0, 10)}.json`,
    'application/json'
  );
}
