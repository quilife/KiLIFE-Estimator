import type {
  CSADivision,
  PriceCategory,
  PriceCostKind,
  PriceItem,
  RegionPreset,
  SteelGrade,
} from '../types/estimator';

export function formatSteelGradeShort(grade?: SteelGrade): string {
  return grade === 'grade60' ? 'Grade 60' : 'Grade 40';
}

export function formatSteelGradeFull(grade?: SteelGrade): string {
  return grade === 'grade60' ? 'Grade 60 (415 MPa)' : 'Grade 40 (275 MPa)';
}

export function formatRebarPriceName(baseName: string, grade?: SteelGrade): string {
  const clean = String(baseName ?? 'Deformed Steel Bar')
    .replace(/\s*\(Grade[^)]*\)\s*/i, '')
    .trim();
  return `${clean || 'Deformed Steel Bar'} (${formatSteelGradeShort(grade)})`;
}

export const PRICE_CATEGORY_LABELS: Record<PriceCategory, string> = {
  cement_aggregates: 'Cement & Aggregates',
  steel_rebar: 'Reinforcing Steel & Wire',
  masonry: 'Masonry (CHB)',
  formworks_lumber: 'Formworks, Plywood & Lumber',
  tiles_finishes: 'Tiles, Adhesive & Grout',
  paint: 'Paints & Surface Prep',
  ceiling_drywall: 'Ceiling & Drywall Framing',
  roofing: 'Roofing & Steel Framing',
  road_infra: 'Roadworks, Drainage & Markings',
  labor: 'Labor & Pakyaw Rates (PH)',
  equipment: 'Minor Tools & Heavy Equipment',
  custom: 'Custom / Specialty Items',
};

export function resolvePriceCostKind(
  item: Pick<PriceItem, 'category' | 'costKind'> | undefined | null
): PriceCostKind {
  if (!item) return 'material';
  if (item.costKind === 'material' || item.costKind === 'labor' || item.costKind === 'equipment') {
    return item.costKind;
  }
  if (item.category === 'labor') return 'labor';
  if (item.category === 'equipment') return 'equipment';
  return 'material';
}

export function suggestDivisionForPriceCategory(category: PriceCategory): CSADivision {
  switch (category) {
    case 'cement_aggregates':
    case 'steel_rebar':
    case 'formworks_lumber':
      return 'structural';
    case 'road_infra':
      return 'road_misc';
    case 'masonry':
    case 'tiles_finishes':
    case 'paint':
    case 'ceiling_drywall':
    case 'roofing':
    case 'custom':
    case 'labor':
    case 'equipment':
    default:
      return 'architectural';
  }
}

export function makeCustomPriceId(name: string): string {
  const slug = String(name || 'item')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/(^_|_$)/g, '')
    .slice(0, 28);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `custom_${slug || 'item'}_${Date.now().toString(36).slice(-4)}${suffix}`;
}

export const REGION_PRESETS: Record<
  RegionPreset,
  { label: string; multiplier: number; note: string }
> = {
  NCR: {
    label: 'NCR (Metro Manila)',
    multiplier: 1.0,
    note: 'Baseline Metro Manila skilled/helper rates',
  },
  'Region IV-A (CALABARZON)': {
    label: 'Region IV-A (CALABARZON)',
    multiplier: 0.92,
    note: 'Cavite, Laguna, Batangas, Rizal, Quezon (~92% of NCR)',
  },
  'Region III (Central Luzon)': {
    label: 'Region III (Central Luzon)',
    multiplier: 0.9,
    note: 'Bulacan, Pampanga, Tarlac, Bataan (~90% of NCR)',
  },
  'Region VII (Cebu)': {
    label: 'Region VII (Central Visayas / Cebu)',
    multiplier: 0.88,
    note: 'Metro Cebu baseline (~88% of NCR)',
  },
  'Region XI (Davao)': {
    label: 'Region XI (Davao Region)',
    multiplier: 0.85,
    note: 'Davao City baseline (~85% of NCR)',
  },
  Custom: {
    label: 'Custom Region Multiplier',
    multiplier: 1.0,
    note: 'Set your own regional labor factor',
  },
};

/**
 * Realistic Philippine 2025/2026 NCR retail hardware & construction baseline rates (PHP).
 * Every single item is editable in the Price Book UI and persists locally.
 */
export const DEFAULT_PH_PRICE_BOOK: PriceItem[] = [
  // Cement & Aggregates
  {
    id: 'cement_portland_40kg',
    name: 'Portland Cement (40 kg)',
    unit: 'bag',
    unitPrice: 245,
    category: 'cement_aggregates',
    spec: 'Type 1 / 1P Portland Cement, 40 kg bag',
  },
  {
    id: 'sand_washed_m3',
    name: 'Washed Sand (S1 / Vibro)',
    unit: 'm³',
    unitPrice: 1450,
    category: 'cement_aggregates',
    spec: 'Clean washed river/vibro sand for concrete & plaster',
  },
  {
    id: 'gravel_34_m3',
    name: 'Crushed Gravel (3/4" / G1)',
    unit: 'm³',
    unitPrice: 1650,
    category: 'cement_aggregates',
    spec: '3/4" crushed aggregates for structural concrete & bedding',
  },
  {
    id: 'selected_fill_m3',
    name: 'Selected Filling Material (Escombro / Panambak)',
    unit: 'm³',
    unitPrice: 850,
    category: 'cement_aggregates',
    spec: 'Compacted backfill material delivered on site',
  },
  {
    id: 'rmc_3000psi_m3',
    name: 'Ready-Mix Concrete (3000 psi / Class A)',
    unit: 'm³',
    unitPrice: 5400,
    category: 'cement_aggregates',
    spec: 'Batching plant delivered, 28-day 3000 psi',
  },
  {
    id: 'rmc_4000psi_m3',
    name: 'Ready-Mix Concrete (4000 psi / Class AA)',
    unit: 'm³',
    unitPrice: 6100,
    category: 'cement_aggregates',
    spec: 'Batching plant delivered, 28-day 4000 psi',
  },
  {
    id: 'rmc_2500psi_m3',
    name: 'Ready-Mix Concrete (2500 psi / Class B)',
    unit: 'm³',
    unitPrice: 4950,
    category: 'cement_aggregates',
    spec: 'Batching plant delivered, 28-day 2500 psi',
  },

  // Reinforcing Steel & Tie Wire (Base unit: kg, with 6m commercial reference in spec)
  {
    id: 'rebar_10mm_kg',
    name: 'Deformed Steel Bar 10mm',
    unit: 'kg',
    unitPrice: 52,
    category: 'steel_rebar',
    spec: '0.617 kg/m (~₱192 per 6m pc) · uses project Rebar Grade',
  },
  {
    id: 'rebar_12mm_kg',
    name: 'Deformed Steel Bar 12mm',
    unit: 'kg',
    unitPrice: 51,
    category: 'steel_rebar',
    spec: '0.888 kg/m (~₱272 per 6m pc) · uses project Rebar Grade',
  },
  {
    id: 'rebar_16mm_kg',
    name: 'Deformed Steel Bar 16mm',
    unit: 'kg',
    unitPrice: 50,
    category: 'steel_rebar',
    spec: '1.578 kg/m (~₱473 per 6m pc) · uses project Rebar Grade',
  },
  {
    id: 'rebar_20mm_kg',
    name: 'Deformed Steel Bar 20mm',
    unit: 'kg',
    unitPrice: 51,
    category: 'steel_rebar',
    spec: '2.466 kg/m (~₱755 per 6m pc) · uses project Rebar Grade',
  },
  {
    id: 'rebar_25mm_kg',
    name: 'Deformed Steel Bar 25mm',
    unit: 'kg',
    unitPrice: 52,
    category: 'steel_rebar',
    spec: '3.854 kg/m (~₱1,202 per 6m pc) · uses project Rebar Grade',
  },
  {
    id: 'rebar_28mm_kg',
    name: 'Deformed Steel Bar 28mm',
    unit: 'kg',
    unitPrice: 53,
    category: 'steel_rebar',
    spec: '4.834 kg/m (~₱1,537 per 6m pc) · uses project Rebar Grade',
  },
  {
    id: 'rebar_32mm_kg',
    name: 'Deformed Steel Bar 32mm',
    unit: 'kg',
    unitPrice: 54,
    category: 'steel_rebar',
    spec: '6.313 kg/m (~₱2,045 per 6m pc) · uses project Rebar Grade',
  },
  {
    id: 'tie_wire_16_kg',
    name: 'G.I. Tie Wire #16',
    unit: 'kg',
    unitPrice: 88,
    category: 'steel_rebar',
    spec: 'Galvanized iron tie wire #16 (~53m per kg)',
  },

  // Masonry (CHB)
  {
    id: 'chb_4_pc',
    name: 'Concrete Hollow Block 4" (100×200×400mm)',
    unit: 'pc',
    unitPrice: 16,
    category: 'masonry',
    spec: 'Non-load bearing interior partition CHB',
  },
  {
    id: 'chb_5_pc',
    name: 'Concrete Hollow Block 5" (125×200×400mm)',
    unit: 'pc',
    unitPrice: 19,
    category: 'masonry',
    spec: 'Medium-duty CHB',
  },
  {
    id: 'chb_6_pc',
    name: 'Concrete Hollow Block 6" (150×200×400mm)',
    unit: 'pc',
    unitPrice: 23,
    category: 'masonry',
    spec: 'Exterior / load-bearing 700 psi CHB',
  },

  // Formworks & Lumber
  {
    id: 'plywood_phenolic_12',
    name: 'Phenolic Board 1/2" (12mm, 4\'×8\')',
    unit: 'sheet',
    unitPrice: 1180,
    category: 'formworks_lumber',
    spec: '1.22m × 2.44m smooth form plywood (4–6 uses)',
  },
  {
    id: 'plywood_phenolic_18',
    name: 'Phenolic Board 3/4" (18mm, 4\'×8\')',
    unit: 'sheet',
    unitPrice: 1580,
    category: 'formworks_lumber',
    spec: '1.22m × 2.44m heavy-duty form plywood (6–8 uses)',
  },
  {
    id: 'plywood_ordinary_12',
    name: 'Ordinary Plywood 1/2" (12mm, 4\'×8\')',
    unit: 'sheet',
    unitPrice: 740,
    category: 'formworks_lumber',
    spec: '1.22m × 2.44m ordinary plywood (2–3 uses)',
  },
  {
    id: 'form_lumber_bdft',
    name: 'Form Lumber (Coco / Good Lumber 2"×2" & 2"×3")',
    unit: 'bd.ft',
    unitPrice: 42,
    category: 'formworks_lumber',
    spec: 'Form framing, joists, braces & scaffolding',
  },
  {
    id: 'cwn_nails_kg',
    name: 'Common Wire Nails (CWN #2, #3, #4)',
    unit: 'kg',
    unitPrice: 82,
    category: 'formworks_lumber',
    spec: 'Assorted formwork & carpentry nails',
  },
  {
    id: 'form_oil_ltr',
    name: 'Form Release Oil',
    unit: 'liter',
    unitPrice: 165,
    category: 'formworks_lumber',
    spec: 'Concrete form release agent',
  },

  // Tiles & Finishes
  {
    id: 'tile_30x30_pc',
    name: 'Ceramic Tile 30×30 cm',
    unit: 'pc',
    unitPrice: 38,
    category: 'tiles_finishes',
    spec: 'Standard bathroom/utility floor/wall tile',
  },
  {
    id: 'tile_40x40_pc',
    name: 'Ceramic Tile 40×40 cm',
    unit: 'pc',
    unitPrice: 68,
    category: 'tiles_finishes',
    spec: 'Standard residential floor tile',
  },
  {
    id: 'tile_30x60_pc',
    name: 'Porcelain / Ceramic Wall Tile 30×60 cm',
    unit: 'pc',
    unitPrice: 115,
    category: 'tiles_finishes',
    spec: 'T&B / kitchen wall tile',
  },
  {
    id: 'tile_60x60_pc',
    name: 'Porcelain / Granite Tile 60×60 cm',
    unit: 'pc',
    unitPrice: 235,
    category: 'tiles_finishes',
    spec: 'Homogeneous / glazed porcelain main floor tile',
  },
  {
    id: 'tile_60x120_pc',
    name: 'Large-Format Porcelain Tile 60×120 cm',
    unit: 'pc',
    unitPrice: 680,
    category: 'tiles_finishes',
    spec: 'Premium rectified porcelain slab tile',
  },
  {
    id: 'tile_20x100_pc',
    name: 'Wood-Look Porcelain Plank 20×100 cm',
    unit: 'pc',
    unitPrice: 245,
    category: 'tiles_finishes',
    spec: 'Bedroom/living wood-grain porcelain plank',
  },
  {
    id: 'tile_custom_pc',
    name: 'Custom Size Tile',
    unit: 'pc',
    unitPrice: 180,
    category: 'tiles_finishes',
    spec: 'User-defined custom tile piece price',
  },
  {
    id: 'tile_adhesive_25kg',
    name: 'Tile Adhesive (25 kg bag)',
    unit: 'bag',
    unitPrice: 365,
    category: 'tiles_finishes',
    spec: 'Standard C1/C2 cementitious tile adhesive',
  },
  {
    id: 'tile_grout_2kg',
    name: 'Tile Grout (2 kg pack)',
    unit: 'pack',
    unitPrice: 115,
    category: 'tiles_finishes',
    spec: 'Water-repellent tile grout (2 kg)',
  },

  // Painting
  {
    id: 'skimcoat_20kg',
    name: 'Concrete Skimcoat (20 kg bag)',
    unit: 'bag',
    unitPrice: 485,
    category: 'paint',
    spec: 'Fine cementitious wall smoothing compound',
  },
  {
    id: 'paint_primer_gal',
    name: 'Flat Latex Primer / Sealer (1 Gallon)',
    unit: 'gal',
    unitPrice: 740,
    category: 'paint',
    spec: 'Boysen / Davies / equivalent acrylic primer (4L)',
  },
  {
    id: 'paint_latex_top_gal',
    name: 'Semi-Gloss / Matte Latex Topcoat (1 Gallon)',
    unit: 'gal',
    unitPrice: 880,
    category: 'paint',
    spec: 'Interior acrylic latex finish (4L)',
  },
  {
    id: 'paint_elastomeric_gal',
    name: 'Exterior Elastomeric / Weather-Shield Paint (1 Gal)',
    unit: 'gal',
    unitPrice: 1080,
    category: 'paint',
    spec: 'UV & weather-resistant exterior waterproofing paint',
  },
  {
    id: 'paint_enamel_gal',
    name: 'Quick-Dry Enamel / Epoxy Finish (1 Gallon)',
    unit: 'gal',
    unitPrice: 920,
    category: 'paint',
    spec: 'Wood / steel trim enamel paint',
  },
  {
    id: 'paint_consumables_sqm',
    name: 'Painting Consumables (Rollers, Brushes, Sandpaper, Tape)',
    unit: 'm²',
    unitPrice: 18,
    category: 'paint',
    spec: 'Allowance per m² painted surface',
  },

  // Ceiling & Drywall
  {
    id: 'gypsum_9mm_sheet',
    name: 'Gypsum Board 9mm (4\'×8\')',
    unit: 'sheet',
    unitPrice: 410,
    category: 'ceiling_drywall',
    spec: '1.22m × 2.44m standard ceiling gypsum board',
  },
  {
    id: 'gypsum_12mm_sheet',
    name: 'Gypsum Board 12mm (4\'×8\')',
    unit: 'sheet',
    unitPrice: 495,
    category: 'ceiling_drywall',
    spec: '1.22m × 2.44m drywall partition gypsum board',
  },
  {
    id: 'ficem_4_5mm_sheet',
    name: 'Fiber Cement Board 4.5mm (4\'×8\')',
    unit: 'sheet',
    unitPrice: 485,
    category: 'ceiling_drywall',
    spec: '1.22m × 2.44m HardieFlex / SmartBoard ceiling',
  },
  {
    id: 'ficem_6mm_sheet',
    name: 'Fiber Cement Board 6mm (4\'×8\')',
    unit: 'sheet',
    unitPrice: 640,
    category: 'ceiling_drywall',
    spec: '1.22m × 2.44m moisture-resistant partition / eaves',
  },
  {
    id: 'metal_furring_5m',
    name: 'Double Metal Furring Channel (0.4mm × 5.0m)',
    unit: 'pc',
    unitPrice: 145,
    category: 'ceiling_drywall',
    spec: '19mm × 50mm × 5.0m galvanized ceiling furring',
  },
  {
    id: 'carrying_channel_5m',
    name: 'Carrying Channel (0.8mm × 5.0m)',
    unit: 'pc',
    unitPrice: 195,
    category: 'ceiling_drywall',
    spec: '12mm × 38mm × 5.0m main runner',
  },
  {
    id: 'wall_angle_3m',
    name: 'Wall Angle (0.4mm × 3.0m)',
    unit: 'pc',
    unitPrice: 72,
    category: 'ceiling_drywall',
    spec: '25mm × 25mm × 3.0m perimeter angle',
  },
  {
    id: 'metal_stud_3m',
    name: 'Metal Stud 76mm (0.5mm × 3.0m)',
    unit: 'pc',
    unitPrice: 165,
    category: 'ceiling_drywall',
    spec: 'Drywall vertical framing stud, 3.0m length',
  },
  {
    id: 'metal_track_3m',
    name: 'Metal Track 76mm (0.5mm × 3.0m)',
    unit: 'pc',
    unitPrice: 155,
    category: 'ceiling_drywall',
    spec: 'Drywall top & bottom runner track, 3.0m length',
  },
  {
    id: 'drywall_kit_sqm',
    name: 'Screws, Rivets, W-Clips, Mesh Tape & Joint Compound',
    unit: 'm²',
    unitPrice: 65,
    category: 'ceiling_drywall',
    spec: 'Complete fastening & joint finishing allowance per m²',
  },

  // Roofing
  {
    id: 'roof_rib_ga26_lnm',
    name: 'Pre-Painted Long-Span Rib-Type G.I. (0.40mm / Ga.26)',
    unit: 'ln.m',
    unitPrice: 365,
    category: 'roofing',
    spec: '1.00m effective width pre-painted rib-type roofing',
  },
  {
    id: 'roof_tilespan_ga26_lnm',
    name: 'Pre-Painted Tile-Span G.I. Roofing (0.40mm / Ga.26)',
    unit: 'ln.m',
    unitPrice: 410,
    category: 'roofing',
    spec: '0.95m effective width Spanish/Tile-Span profile',
  },
  {
    id: 'roof_bended_244m',
    name: 'Pre-Painted Ridge Roll / End Flashing / Gutter (2.44m)',
    unit: 'pc',
    unitPrice: 460,
    category: 'roofing',
    spec: 'Standard 8ft (2.44m) pre-painted bended accessory',
  },
  {
    id: 'tekscrew_pc',
    name: 'Tekscrew 2-1/2" w/ Neoprene Washer',
    unit: 'pc',
    unitPrice: 2.5,
    category: 'roofing',
    spec: 'Self-drilling roofing screw for steel purlins',
  },
  {
    id: 'pe_foam_roll',
    name: 'PE Foam Insulation 10mm Double-Sided Foil (1m×50m)',
    unit: 'roll',
    unitPrice: 3850,
    category: 'roofing',
    spec: '50 m² coverage per roll, thermal roof insulation',
  },
  {
    id: 'cpurlin_2x4_6m',
    name: 'C-Purlin 2"×4" × 1.5mm × 6.0m',
    unit: 'pc',
    unitPrice: 690,
    category: 'roofing',
    spec: 'Standard structural steel roof purlin (6m length)',
  },
  {
    id: 'roof_sealant_tube',
    name: 'Elastomeric Roof Sealant / Blind Rivets Pack',
    unit: 'tube',
    unitPrice: 245,
    category: 'roofing',
    spec: 'Waterproofing lap sealant & blind rivets',
  },

  // Labor Unit Rates (NCR Baseline — scaled by Project Region Multiplier)
  {
    id: 'labor_earthworks_m3',
    name: 'Earthworks Labor (Excavation / Backfill / Bedding)',
    unit: 'm³',
    unitPrice: 420,
    category: 'labor',
    spec: 'NCR baseline crew rate (Laborer ₱645/day, ~1.5–2.0 m³/day)',
  },
  {
    id: 'labor_concrete_m3',
    name: 'Concreting Labor (Site Mixing, Hauling, Pouring & Curing)',
    unit: 'm³',
    unitPrice: 1350,
    category: 'labor',
    spec: 'NCR mason/helper crew rate (use ~₱750/m³ for Ready-Mix)',
  },
  {
    id: 'labor_concrete_rmc_m3',
    name: 'Ready-Mix Pouring, Vibrating & Finishing Labor',
    unit: 'm³',
    unitPrice: 720,
    category: 'labor',
    spec: 'Placement, vibration, screeding & curing for RMC',
  },
  {
    id: 'labor_rebar_kg',
    name: 'Rebar Fabrication & Installation Labor (Steelman)',
    unit: 'kg',
    unitPrice: 15,
    category: 'labor',
    spec: 'Cutting, bending, tying & placing (NCR ~₱14–₱18/kg)',
  },
  {
    id: 'labor_formworks_sqm',
    name: 'Formworks Carpentry & Stripping Labor',
    unit: 'm²',
    unitPrice: 340,
    category: 'labor',
    spec: 'Fabrication, erection, bracing & stripping per contact m²',
  },
  {
    id: 'labor_chb_laying_sqm',
    name: 'CHB Laying & Mortar Filling Labor (Mason)',
    unit: 'm²',
    unitPrice: 290,
    category: 'labor',
    spec: 'NCR baseline CHB laying (~6–8 m²/day mason + helper)',
  },
  {
    id: 'labor_plastering_sqm',
    name: 'Wall Plastering Labor (Smooth Finish)',
    unit: 'm²',
    unitPrice: 210,
    category: 'labor',
    spec: 'Per plastered face (16mm smooth trowel finish)',
  },
  {
    id: 'labor_tiling_sqm',
    name: 'Tile Setting & Grouting Labor',
    unit: 'm²',
    unitPrice: 380,
    category: 'labor',
    spec: 'NCR baseline tile setter + helper (~₱350–₱450/m²)',
  },
  {
    id: 'skirting_tile_lm',
    name: 'Tile Skirting 10cm (cut from floor tile)',
    unit: 'l.m.',
    unitPrice: 95,
    category: 'tiles_finishes',
    spec: 'Estimate — edit to your supplier price. Floor tile strips incl. adhesive',
  },
  {
    id: 'skirting_wood_lm',
    name: 'Wood / PVC Skirting 3" (per l.m.)',
    unit: 'l.m.',
    unitPrice: 140,
    category: 'tiles_finishes',
    spec: 'Estimate — edit to your supplier price',
  },
  {
    id: 'cornice_lm',
    name: 'Gypsum / PVC Cornice (per l.m.)',
    unit: 'l.m.',
    unitPrice: 95,
    category: 'ceiling_drywall',
    spec: 'Estimate — edit to your supplier price',
  },
  {
    id: 'waterproofing_cementitious_20kg',
    name: 'Cementitious Waterproofing (20 kg pail)',
    unit: 'pail',
    unitPrice: 2100,
    category: 'paint',
    spec: 'Estimate — 2 coats ≈ 10 m² per pail',
  },
  {
    id: 'labor_skirting_lm',
    name: 'Skirting Installation Labor',
    unit: 'l.m.',
    unitPrice: 60,
    category: 'labor',
    spec: 'Estimate — cutting, setting & pointing',
  },
  {
    id: 'labor_cornice_lm',
    name: 'Cornice Installation Labor',
    unit: 'l.m.',
    unitPrice: 55,
    category: 'labor',
    spec: 'Estimate — fixing, jointing & finishing',
  },
  {
    id: 'labor_waterproofing_sqm',
    name: 'Waterproofing Application Labor',
    unit: 'm²',
    unitPrice: 120,
    category: 'labor',
    spec: 'Estimate — surface prep + 2 coats',
  },
  {
    id: 'labor_floor_topping_sqm',
    name: 'Plain Cement Floor Finish Labor',
    unit: 'm²',
    unitPrice: 180,
    category: 'labor',
    spec: 'Estimate — 25mm topping, screed & steel-trowel finish',
  },
  {
    id: 'labor_painting_sqm',
    name: 'Painting & Surface Prep Labor',
    unit: 'm²',
    unitPrice: 145,
    category: 'labor',
    spec: 'Sanding, priming & 2-coat finish (add skimcoat labor if enabled)',
  },
  {
    id: 'labor_skimcoat_sqm',
    name: 'Skimcoating & Putty Prep Labor',
    unit: 'm²',
    unitPrice: 85,
    category: 'labor',
    spec: '2-pass concrete wall skimcoat application & sanding',
  },
  {
    id: 'labor_ceiling_sqm',
    name: 'Ceiling / Drywall Framing & Boarding Labor',
    unit: 'm²',
    unitPrice: 310,
    category: 'labor',
    spec: 'Metal framing, board hanging & joint taping',
  },
  {
    id: 'labor_roofing_sqm',
    name: 'Roofing Sheet & Accessories Installation Labor',
    unit: 'm²',
    unitPrice: 245,
    category: 'labor',
    spec: 'Tinsmith crew for long-span sheets, flashing & gutter',
  },
  {
    id: 'labor_purlins_pc',
    name: 'Steel Purlin Welding & Erection Labor',
    unit: 'pc',
    unitPrice: 240,
    category: 'labor',
    spec: 'Cutting, priming, welding & hoisting per 6m C-purlin',
  },

  // Equipment (DPWH DUPA & Optional Site Equipment)
  {
    id: 'equip_concrete_mixer_m3',
    name: 'One-Bagger Mixer & Concrete Vibrator Allowance',
    unit: 'm³',
    unitPrice: 220,
    category: 'equipment',
    spec: 'Fuel + rental/depreciation allowance per m³ poured',
  },
  {
    id: 'equip_bar_cutter_kg',
    name: 'Bar Cutter / Bar Bender Allowance',
    unit: 'kg',
    unitPrice: 1.5,
    category: 'equipment',
    spec: 'Minor steel fabrication equipment allowance per kg',
  },
  {
    id: 'equip_compactor_m3',
    name: 'Plate Compactor / Backhoe Allowance',
    unit: 'm³',
    unitPrice: 185,
    category: 'equipment',
    spec: 'Mechanical compaction or mini-backhoe allowance per m³',
  },
  {
    id: 'equip_welding_pc',
    name: 'Welding Machine & Grinding Allowance',
    unit: 'pc',
    unitPrice: 75,
    category: 'equipment',
    spec: 'Welding rods, cutting disc & machine per 6m purlin',
  },

  // Roadworks, Drainage & Markings (DPWH Blue Book Vol. II)
  {
    id: 'road_subbase_agg_m3',
    name: 'Aggregate Subbase Course (Item 200, Loose Delivery)',
    unit: 'm³',
    unitPrice: 1180,
    category: 'road_infra',
    spec: 'DPWH Item 200 graded crushed/river aggregates delivered to site',
  },
  {
    id: 'road_base_agg_m3',
    name: 'Aggregate Base Course (Item 201, Crushed Aggregates)',
    unit: 'm³',
    unitPrice: 1380,
    category: 'road_infra',
    spec: 'DPWH Item 201 crushed base course aggregates delivered to site',
  },
  {
    id: 'road_borrow_fill_m3',
    name: 'Selected Borrow / Embankment Fill Material (Item 104)',
    unit: 'm³',
    unitPrice: 360,
    category: 'road_infra',
    spec: 'Suitable granular borrow fill delivered & dumped on roadway',
  },
  {
    id: 'road_rmc_3500psi_m3',
    name: 'Ready-Mix Concrete Class P (3,500 psi / 550 psi Flexural)',
    unit: 'm³',
    unitPrice: 6150,
    category: 'road_infra',
    spec: 'DPWH Item 311 PCCP Class P transit-mix concrete (14-day)',
  },
  {
    id: 'road_dowel_bar_kg',
    name: 'Plain Round Steel Dowel Bars (Ø25–32mm, PCCP Transverse)',
    unit: 'kg',
    unitPrice: 56,
    category: 'road_infra',
    spec: 'DPWH Item 311 smooth dowel bars w/ grease & expansion cap allowance',
  },
  {
    id: 'road_tie_bar_kg',
    name: 'Deformed Tie Bars (Ø16mm, PCCP Longitudinal Joint)',
    unit: 'kg',
    unitPrice: 55,
    category: 'road_infra',
    spec: 'DPWH Item 311 deformed tie bars across longitudinal center joint',
  },
  {
    id: 'road_curing_compound_l',
    name: 'Liquid Membrane Concrete Curing Compound (PCCP)',
    unit: 'L',
    unitPrice: 175,
    category: 'road_infra',
    spec: 'White-pigmented ASTM C309 curing compound (~0.25 L/m²)',
  },
  {
    id: 'road_asphalt_sealant_l',
    name: 'Hot-Poured Asphalt Joint Sealant (PCCP)',
    unit: 'L',
    unitPrice: 195,
    category: 'road_infra',
    spec: 'Bituminous joint filler for transverse & longitudinal saw-cut joints',
  },
  {
    id: 'road_steel_forms_lm',
    name: 'Steel Side Forms Rental & Accessories (PCCP / Curb)',
    unit: 'l.m.',
    unitPrice: 95,
    category: 'road_infra',
    spec: 'Amortized steel road forms, stakes & form oil per linear meter',
  },
  {
    id: 'road_hotmix_asphalt_mt',
    name: 'Bituminous Concrete Surface Course (Hot-Laid Asphalt, Item 310)',
    unit: 'm.t.',
    unitPrice: 7600,
    category: 'road_infra',
    spec: 'Plant-mixed hot-laid asphalt concrete delivered (2.35 m.t./m³)',
  },
  {
    id: 'road_emulsified_asphalt_l',
    name: 'Emulsified Asphalt (SS-1 / MC-70 Prime or Tack Coat)',
    unit: 'L',
    unitPrice: 98,
    category: 'road_infra',
    spec: 'DPWH Item 301 Prime Coat (1.2 L/m²) / Item 302 Tack Coat (0.5 L/m²)',
  },
  {
    id: 'rcpc_610mm_pc',
    name: 'RCPC 610mm Ø (24") Class IV Pipe (1.0m / pc)',
    unit: 'pc',
    unitPrice: 3100,
    category: 'road_infra',
    spec: 'DPWH Item 500(1)b1 reinforced concrete pipe culvert, 1.0m effective',
  },
  {
    id: 'rcpc_910mm_pc',
    name: 'RCPC 910mm Ø (36") Class IV Pipe (1.0m / pc)',
    unit: 'pc',
    unitPrice: 5850,
    category: 'road_infra',
    spec: 'DPWH Item 500(1)b3 reinforced concrete pipe culvert, 1.0m effective',
  },
  {
    id: 'rcpc_1070mm_pc',
    name: 'RCPC 1070mm Ø (42") Class IV Pipe (1.0m / pc)',
    unit: 'pc',
    unitPrice: 7900,
    category: 'road_infra',
    spec: 'DPWH Item 500(1)b4 reinforced concrete pipe culvert, 1.0m effective',
  },
  {
    id: 'rcpc_1220mm_pc',
    name: 'RCPC 1220mm Ø (48") Class IV Pipe (1.0m / pc)',
    unit: 'pc',
    unitPrice: 10200,
    category: 'road_infra',
    spec: 'DPWH Item 500(1)b5 reinforced concrete pipe culvert, 1.0m effective',
  },
  {
    id: 'road_boulders_m3',
    name: 'Boulders / Hand-Laid Rocks (Item 505/506 Riprap & Masonry)',
    unit: 'm³',
    unitPrice: 1350,
    category: 'road_infra',
    spec: 'Hard durable quarry boulders (15–25 kg) delivered to site',
  },
  {
    id: 'road_weephole_pvc_pc',
    name: 'PVC Weephole Pipe 50mm Ø (3.0m) w/ Filter Cloth',
    unit: 'pc',
    unitPrice: 310,
    category: 'road_infra',
    spec: 'Drainage weepholes for grouted riprap & stone masonry slope walls',
  },
  {
    id: 'road_guardrail_beam_pc',
    name: 'Galvanized W-Beam Metal Guardrail Panel (3.81m, 2.67mm)',
    unit: 'pc',
    unitPrice: 5400,
    category: 'road_infra',
    spec: 'DPWH Item 603(3)a1 corrugated W-beam guardrail w/ splice bolts',
  },
  {
    id: 'road_guardrail_post_pc',
    name: 'GI Guardrail Steel Post + Spacer Block & Hardware',
    unit: 'pc',
    unitPrice: 2950,
    category: 'road_infra',
    spec: 'Standard galvanized steel post @ 3.81m spacing incl. end piece share',
  },
  {
    id: 'road_thermo_white_kg',
    name: 'Reflectorized Thermoplastic Paint Powder — White (Item 612(1))',
    unit: 'kg',
    unitPrice: 145,
    category: 'road_infra',
    spec: 'AASHTO M249 white thermoplastic compound (~4.5 kg/m² @ 3.2mm)',
  },
  {
    id: 'road_thermo_yellow_kg',
    name: 'Reflectorized Thermoplastic Paint Powder — Yellow (Item 612(2))',
    unit: 'kg',
    unitPrice: 155,
    category: 'road_infra',
    spec: 'AASHTO M249 yellow thermoplastic compound (~4.5 kg/m² @ 3.2mm)',
  },
  {
    id: 'road_glass_beads_kg',
    name: 'Drop-On Glass Beads (Reflectorized Markings)',
    unit: 'kg',
    unitPrice: 138,
    category: 'road_infra',
    spec: 'AASHTO M247 moisture-proof glass beads (~0.40 kg/m²)',
  },
  {
    id: 'road_thermo_primer_l',
    name: 'Thermoplastic Concrete Sealer / Primer',
    unit: 'L',
    unitPrice: 265,
    category: 'road_infra',
    spec: 'Tack primer for PCCP concrete surfaces (~0.20 L/m²)',
  },
  {
    id: 'road_field_office_mo',
    name: "Engineer's Field Office Rental & Utilities (Item A.1.1(8))",
    unit: 'mo',
    unitPrice: 48000,
    category: 'road_infra',
    spec: 'DPWH Part A rented field office, furniture & monthly utilities',
  },
  {
    id: 'road_billboard_pc',
    name: "DPWH / COA Project Billboard 4'×8' & Frame (Item B.5)",
    unit: 'pc',
    unitPrice: 6800,
    category: 'road_infra',
    spec: 'Standard 1.2m × 2.4m tarpaulin signboard on coco/GI frame',
  },
  {
    id: 'road_osh_program_mo',
    name: 'Occupational Safety & Health Program Allowance (Item B.7)',
    unit: 'mo',
    unitPrice: 28500,
    category: 'road_infra',
    spec: 'PPE kits, safety officer, first aid & safety signage per month',
  },
  {
    id: 'road_traffic_mgmt_mo',
    name: 'Traffic Management Signage, Barricades & Flagmen (Item B.8)',
    unit: 'mo',
    unitPrice: 36000,
    category: 'road_infra',
    spec: 'DPWH roadwork traffic cones, warning signs, blinkers & flagmen/mo',
  },
  {
    id: 'road_mob_demob_lot',
    name: 'Heavy Equipment Mobilization & Demobilization (Item B.9)',
    unit: 'lot',
    unitPrice: 145000,
    category: 'road_infra',
    spec: 'Low-bed trailer hauling & mobilization of roadwork equipment fleet',
  },

  // Roadworks Civil Crew Labor Rates (NCR Baseline, scaled by Region)
  {
    id: 'labor_road_earthwork_m3',
    name: 'Road Earthwork Crew (Foreman, Spotters & Laborers)',
    unit: 'm³',
    unitPrice: 42,
    category: 'labor',
    spec: 'DPWH Part C excavation/embankment ground support crew',
  },
  {
    id: 'labor_road_subgrade_sqm',
    name: 'Clearing, Subgrade Trimming & Finishing Crew',
    unit: 'm²',
    unitPrice: 18,
    category: 'labor',
    spec: 'DPWH Item 100/101/105 clearing, trimming & grade-checking crew',
  },
  {
    id: 'labor_road_base_m3',
    name: 'Subbase / Base Spreading, Watering & Compaction Crew',
    unit: 'm³',
    unitPrice: 115,
    category: 'labor',
    spec: 'DPWH Item 200/201 aggregate laying, moisture & density control crew',
  },
  {
    id: 'labor_road_pccp_sqm',
    name: 'PCCP Concreting, Dowel Setting, Screeding & Broom-Finish Crew',
    unit: 'm²',
    unitPrice: 195,
    category: 'labor',
    spec: 'DPWH Item 311 concrete paving, joint sawing & curing crew',
  },
  {
    id: 'labor_road_asphalt_sqm',
    name: 'Asphalt Paving, Raking & Rolling Crew',
    unit: 'm²',
    unitPrice: 115,
    category: 'labor',
    spec: 'DPWH Item 310/301/302 bituminous surfacing crew',
  },
  {
    id: 'labor_road_rcpc_lm',
    name: 'RCPC Pipe Laying, Joint Mortaring & Bedding Crew',
    unit: 'l.m.',
    unitPrice: 680,
    category: 'labor',
    spec: 'DPWH Item 500 pipefitters, masons & trench crew',
  },
  {
    id: 'labor_road_riprap_m3',
    name: 'Grouted Riprap / Stone Masonry Laying Crew',
    unit: 'm³',
    unitPrice: 980,
    category: 'labor',
    spec: 'DPWH Item 505/506 masons & helpers for hand-laid boulders & mortar',
  },
  {
    id: 'labor_road_curb_lm',
    name: 'Concrete Curb & Gutter Forming & Finishing Crew',
    unit: 'l.m.',
    unitPrice: 360,
    category: 'labor',
    spec: 'DPWH Item 600 form setting, pouring & trowel finishing crew',
  },
  {
    id: 'labor_road_guardrail_lm',
    name: 'Metal Beam Guardrail Post & Rail Erection Crew',
    unit: 'l.m.',
    unitPrice: 420,
    category: 'labor',
    spec: 'DPWH Item 603 post excavation/driving, alignment & bolting crew',
  },
  {
    id: 'labor_road_marking_sqm',
    name: 'Thermoplastic Pre-Marking & Applicator Crew',
    unit: 'm²',
    unitPrice: 165,
    category: 'labor',
    spec: 'DPWH Item 612 cleaning, layout, melting & screed application crew',
  },

  // Heavy Road Equipment Fleet Allowances (DPWH DUPA Operated Rates)
  {
    id: 'equip_road_earthwork_m3',
    name: 'Bulldozer / Backhoe / Dump Truck Fleet Allowance (Earthwork)',
    unit: 'm³',
    unitPrice: 165,
    category: 'equipment',
    spec: 'DPWH Item 102/104 heavy earthmoving & hauling operated fleet rate',
  },
  {
    id: 'equip_road_grader_roller_sqm',
    name: 'Motorized Road Grader & Vibratory Roller Allowance (Subgrade)',
    unit: 'm²',
    unitPrice: 44,
    category: 'equipment',
    spec: 'DPWH Item 100/101/105 clearing, scarifying, grading & compaction fleet',
  },
  {
    id: 'equip_road_base_fleet_m3',
    name: 'Grader, Vibratory Roller, Payloader & Water Truck Fleet (Base)',
    unit: 'm³',
    unitPrice: 320,
    category: 'equipment',
    spec: 'DPWH Item 200/201 operated base course spreading & compaction fleet',
  },
  {
    id: 'equip_road_pccp_sqm',
    name: 'PCCP Equipment Fleet (Vibrator, Screeder, Concrete Saw & Water Truck)',
    unit: 'm²',
    unitPrice: 175,
    category: 'equipment',
    spec: 'DPWH Item 311 operated paving, saw-cutting & curing equipment',
  },
  {
    id: 'equip_road_asphalt_sqm',
    name: 'Asphalt Paver, Tandem/Pneumatic Roller & Distributor Fleet',
    unit: 'm²',
    unitPrice: 210,
    category: 'equipment',
    spec: 'DPWH Item 310/301/302 operated bituminous paving fleet',
  },
  {
    id: 'equip_road_crane_backhoe_lm',
    name: 'Backhoe / Boom Truck & Plate Compactor Allowance (RCPC)',
    unit: 'l.m.',
    unitPrice: 540,
    category: 'equipment',
    spec: 'DPWH Item 500 trenching, pipe lifting & backfill compaction equipment',
  },
  {
    id: 'equip_road_thermo_sqm',
    name: 'Thermoplastic Pre-Heater Kettle & Hand Applicator Allowance',
    unit: 'm²',
    unitPrice: 95,
    category: 'equipment',
    spec: 'DPWH Item 612 LPG kettle, screed shoe & road blower allowance',
  },
];

export function createPriceMap(items: PriceItem[]): Record<string, PriceItem> {
  return Object.fromEntries(items.map((item) => [item.id, item]));
}
