export type WorkSector = 'vertical' | 'horizontal';

export type CSADivision =
  | 'civil'
  | 'structural'
  | 'architectural'
  | 'road_general'
  | 'road_earthwork'
  | 'road_subbase'
  | 'road_pavement'
  | 'road_drainage'
  | 'road_misc';

export type TradeId =
  | 'earthworks'
  | 'concrete'
  | 'rebar'
  | 'formworks'
  | 'masonry'
  | 'tiling'
  | 'painting'
  | 'ceiling_drywall'
  | 'roofing'
  | 'room_finishes'
  | 'road_general'
  | 'road_earthworks'
  | 'road_base'
  | 'road_pavement'
  | 'road_drainage'
  | 'road_appurtenances'
  | 'custom_boq';

export type EstimationMode = 'private' | 'dpwh';

export type PriceCategory =
  | 'cement_aggregates'
  | 'steel_rebar'
  | 'masonry'
  | 'formworks_lumber'
  | 'tiles_finishes'
  | 'paint'
  | 'ceiling_drywall'
  | 'roofing'
  | 'road_infra'
  | 'labor'
  | 'equipment'
  | 'custom';

export type PriceCostKind = 'material' | 'labor' | 'equipment';

export interface PriceItem {
  id: string;
  name: string;
  unit: string;
  unitPrice: number;
  category: PriceCategory;
  spec: string;
  /** Optional explicit cost bucket for custom items (inferred from category when omitted) */
  costKind?: PriceCostKind;
  /** True for user-created manual Price Book items */
  isCustom?: boolean;
}

export interface MaterialLine {
  priceId: string;
  name: string;
  unit: string;
  rawQty: number;
  orderQty: number;
  unitPrice: number;
  total: number;
  note?: string;
}

export interface LaborLine {
  priceId: string;
  role: string;
  unit: string;
  qty: number;
  rate: number;
  total: number;
  note?: string;
}

export interface EquipmentLine {
  priceId: string;
  name: string;
  unit: string;
  qty: number;
  rate: number;
  total: number;
  note?: string;
}

export interface MarkBreakdownLine {
  id: string;
  mark: string;
  elementLabel: string;
  qty: number;
  unit: string;
  detail: string;
}

export interface TakeoffResult {
  tradeId: TradeId;
  division: CSADivision;
  dpwhItemCode: string;
  dpwhItemTitle: string;
  primaryQty: number;
  primaryUnit: string;
  summaryBadge: string;
  marksSummary: string;
  markBreakdown: MarkBreakdownLine[];
  formulaNotes: string[];
  materials: MaterialLine[];
  labor: LaborLine[];
  equipment: EquipmentLine[];
  materialCost: number;
  laborCost: number;
  equipmentCost: number;
  directCost: number;
  unitDirectCost: number;
}

// --- Schedule Row Entry Types (supports C1, C2, B1, B2, F1, F2, S1, W1, etc.) ---

export type EarthworksElementType =
  | 'footing'
  | 'wall_footing'
  | 'tie_beam_trench'
  | 'slab_bedding'
  | 'septic_cistern'
  | 'general';

export interface EarthworksEntry {
  id: string;
  mark: string;
  elementType: EarthworksElementType;
  length: number;
  width: number;
  depth: number;
  count: number;
}

export interface EarthworksInputs {
  workType: 'excavation' | 'backfill' | 'gravel_bedding';
  length: number;
  width: number;
  depth: number;
  count: number;
  soilType: 'common_soil' | 'clay' | 'sand_gravel';
  useEquipment: boolean;
  wastePct: number;
  entries?: EarthworksEntry[];
}

export type ConcreteElementType =
  | 'footing'
  | 'wall_footing'
  | 'column'
  | 'circular_column'
  | 'beam'
  | 'slab'
  | 'wall'
  | 'direct';

export interface ConcreteEntry {
  id: string;
  mark: string;
  elementType: ConcreteElementType;
  length: number; // Slab L, Footing L, Column Ht, Beam Span, Wall L
  width: number; // Slab W, Footing W, Column B, Beam B, Wall Thick
  thickness: number; // Slab t, Footing t, Column D, Beam H, Wall Ht
  diameter: number; // Circular column Ø
  directVolume: number; // Direct m³
  count: number;
}

export interface ConcreteInputs {
  shape: 'slab' | 'column_beam' | 'circular_column' | 'direct';
  length: number;
  width: number;
  thickness: number;
  diameter: number;
  directVolume: number;
  count: number;
  mixClass: 'AA' | 'A' | 'B' | 'C';
  useReadyMix: boolean;
  wastePct: number;
  entries?: ConcreteEntry[];
}

export type RebarElementType =
  | 'column'
  | 'beam'
  | 'footing'
  | 'wall_footing'
  | 'slab'
  | 'wall'
  | 'direct';

export interface StirrupZone {
  count: number;
  spacingMm: number;
}

export type SlabBehaviorType = 'one_way' | 'two_way';
export type SlabTypeMode = 'auto' | 'one_way' | 'two_way';
export type SlabDetailingStyle = 'full_mat' | 'cut_top_bars';

export interface RebarEntry {
  id: string;
  mark: string;
  elementType: RebarElementType;
  mode: 'slab_mesh' | 'column_beam' | 'wall_footing' | 'direct_bar';
  // Slab / Footing / Wall Mesh
  length: number;
  width: number;
  spacingX: number;
  spacingY: number;
  layers: 1 | 2;
  /** Slab behavior mode (NSCP 2015 L_long / L_short >= 2.0 -> One-Way; < 2.0 -> Two-Way). Defaults to 'auto'. */
  slabTypeMode?: SlabTypeMode;
  /** 'full_mat' (1 or 2 full continuous layers) or 'cut_top_bars' (full bottom mat + top negative bars over supports) */
  slabDetailing?: SlabDetailingStyle;
  /** Optional separate bar diameter (mm) for long-span / temperature bars on slabs (defaults to barSizeMm) */
  secondaryBarSizeMm?: 10 | 12 | 16 | 20 | 25 | 28 | 32;
  /** Top negative-moment bar cut length ratio from each beam support (0.25 = L/4, 0.33 = L/3) */
  topBarCutoffRatio?: 0.25 | 0.33;
  // Column / Beam
  memberLength: number;
  memberCount: number;
  mainBarCount: number;
  grossWidth?: number;
  grossDepth?: number;
  clearCoverMm?: number;
  coreWidth: number;
  coreDepth: number;
  stirrupSpacing: number;
  stirrupSizeMm: 10 | 12;
  // Optional Zoned Stirrup / Tie Spacing (supports arbitrary custom zones like 1@50, 4@75, 4@100, 4@150, rest@200)
  stirrupPattern?: 'uniform' | 'zoned';
  stirrupZones?: StirrupZone[];
  stirrupFirstOffsetMm?: number;
  stirrupZone1Count?: number;
  stirrupZone1SpacingMm?: number;
  stirrupZone2Count?: number;
  stirrupZone2SpacingMm?: number;
  stirrupRestSpacingMm?: number;
  stirrupBothEnds?: boolean;
  clearSpansPerMember?: number;
  // Direct Bar
  cutLength: number;
  cutCount: number;
  // Bar size
  barSizeMm: 10 | 12 | 16 | 20 | 25 | 28 | 32;
}

export interface RebarInputs {
  mode: 'slab_mesh' | 'column_beam' | 'wall_footing' | 'direct_bar';
  length: number;
  width: number;
  spacingX: number;
  spacingY: number;
  layers: 1 | 2;
  memberLength: number;
  memberCount: number;
  mainBarCount: number;
  coreWidth: number;
  coreDepth: number;
  stirrupSpacing: number;
  stirrupSizeMm: 10 | 12;
  cutLength: number;
  cutCount: number;
  barSizeMm: 10 | 12 | 16 | 20 | 25 | 28 | 32;
  commercialLength: 6 | 7.5 | 9 | 12;
  spliceWastePct: number;
  tieWireFactor: number;
  entries?: RebarEntry[];
}

export type FormworksElementType =
  | 'column'
  | 'beam'
  | 'slab_soffit'
  | 'footing'
  | 'wall_footing'
  | 'wall_2side'
  | 'direct_area';

export interface FormworksEntry {
  id: string;
  mark: string;
  elementType: FormworksElementType;
  width: number;
  depth: number;
  lengthOrHeight: number;
  directArea: number;
  count: number;
}

export interface FormworksInputs {
  elementType: 'column' | 'beam' | 'slab_soffit' | 'direct_area';
  width: number;
  depth: number;
  lengthOrHeight: number;
  directArea: number;
  count: number;
  plywoodType: 'phenolic_12' | 'ordinary_12' | 'phenolic_18';
  reuses: number;
  wastePct: number;
  entries?: FormworksEntry[];
}

export type MasonryWallType =
  | 'exterior_wall'
  | 'interior_partition'
  | 'firewall'
  | 'fence'
  | 'parapet';

export interface MasonryEntry {
  id: string;
  mark: string;
  wallType: MasonryWallType;
  length: number;
  height: number;
  openingsArea: number;
  count: number;
}

/** A door or window in the Wall Builder openings schedule (D1, W1) */
export interface WallOpening {
  id: string;
  mark: string;
  kind: 'door' | 'window';
  width: number;
  height: number;
  count: number;
  /** Mark of the CHB wall this opening sits in (e.g. "W1") */
  wallMark: string;
}

/** Wall Builder: one wall entry also produces lintels, stiffeners, paint and tiles */
export interface WallBuilderOptions {
  enabled: boolean;
  lintels: boolean;
  /** Lintel depth (m); width follows the CHB thickness */
  lintelDepth: number;
  /** Lintel bearing past each side of the opening (m) */
  lintelBearing: number;
  stiffeners: boolean;
  /** Max spacing between stiffener columns along the wall (m) */
  stiffenerSpacing: number;
  /** Stiffener column depth along the wall (m); width follows the CHB thickness */
  stiffenerDepth: number;
  /** Add plaster on the jambs, head and sill of each opening */
  plasterReturns: boolean;
  paintSides: 0 | 1 | 2;
  paintSystem: PaintingInputs['system'];
  paintSkimcoat: boolean;
  tileSides: 0 | 1 | 2;
  /** Wall tile height from floor (m) */
  tileHeight: number;
  tileSizeKey: Exclude<TilingInputs['tileSizeKey'], 'custom'>;
}

export interface MasonryInputs {
  length: number;
  height: number;
  count: number;
  openingsArea: number;
  chbSize: '4' | '5' | '6';
  includeRebar: boolean;
  rebarSpacing: 0.6 | 0.8;
  plasterSides: 0 | 1 | 2;
  plasterThicknessMm: 12 | 16 | 20 | 25;
  wastePct: number;
  entries?: MasonryEntry[];
  /** Wall Builder openings schedule (doors/windows deducted from their wall) */
  openings?: WallOpening[];
  /** Wall Builder automation options (off for older projects) */
  builder?: WallBuilderOptions;
}

export interface AreaScheduleEntry {
  id: string;
  mark: string;
  label: string;
  inputMode: 'dimensions' | 'direct_area';
  length: number;
  widthOrHeight: number;
  deductionArea: number;
  directArea: number;
  count: number;
}

export interface TilingInputs {
  inputMode: 'dimensions' | 'direct_area';
  length: number;
  width: number;
  count: number;
  deductionArea: number;
  directArea: number;
  tileSizeKey: '30x30' | '40x40' | '30x60' | '60x60' | '60x120' | '20x100' | 'custom';
  customTileWcm: number;
  customTileHcm: number;
  settingMethod: 'adhesive' | 'mortar_bed';
  adhesiveCoverageSqm: number;
  groutCoverageSqm: number;
  wastePct: number;
  entries?: AreaScheduleEntry[];
}

export interface PaintingInputs {
  inputMode: 'dimensions' | 'direct_area';
  length: number;
  height: number;
  count: number;
  openingsArea: number;
  directArea: number;
  system: 'interior_latex' | 'exterior_elastomeric' | 'ceiling_latex' | 'wood_steel_enamel';
  includeSkimcoat: boolean;
  primerCoats: number;
  topcoatCoats: number;
  wastePct: number;
  entries?: AreaScheduleEntry[];
}

export interface CeilingDrywallInputs {
  mode: 'ceiling' | 'drywall_double' | 'drywall_single';
  length: number;
  widthOrHeight: number;
  count: number;
  openingsArea: number;
  boardType: 'gypsum_9mm' | 'gypsum_12mm' | 'ficem_4_5mm' | 'ficem_6mm';
  framingSpacing: 0.4 | 0.6;
  wastePct: number;
  entries?: AreaScheduleEntry[];
}

export interface RoofingEntry {
  id: string;
  mark: string;
  roofStyle: 'single_slope' | 'gable' | 'hip';
  planLength: number;
  planWidth: number;
  pitchDeg: number;
}

export interface RoofingInputs {
  planLength: number;
  planWidth: number;
  pitchDeg: number;
  roofStyle: 'single_slope' | 'gable' | 'hip';
  sheetProfile: 'rib_type' | 'tile_span';
  effectiveWidthM: number;
  includeInsulation: boolean;
  includePurlins: boolean;
  purlinSpacingM: number;
  wastePct: number;
  entries?: RoofingEntry[];
}

// --- Horizontal Works (Roads & Civil Infrastructure — DPWH Blue Book Vol. II) ---

export interface RoadGeneralInputs {
  durationMonths: number;
  includeFieldOffice: boolean;
  billboardCount: number;
  includeSafetyHealth: boolean;
  includeTrafficMgmt: boolean;
  includeMobDemob: boolean;
  mobDemobLots: number;
}

export type RoadEarthworkType =
  | 'clearing_grubbing'
  | 'removal_pavement'
  | 'surplus_excavation'
  | 'embankment'
  | 'subgrade_prep';

export interface RoadEarthworkEntry {
  id: string;
  station: string;
  lengthM: number;
  widthM: number;
  avgDepthM: number;
}

export interface RoadEarthworksInputs {
  workType: RoadEarthworkType;
  soilCondition: 'common' | 'soft_rock' | 'borrow_haul';
  compactionFactor: number;
  entries: RoadEarthworkEntry[];
}

export type RoadBaseCourseType = 'item_200_subbase' | 'item_201_base';

export interface RoadBaseEntry {
  id: string;
  station: string;
  lengthM: number;
  widthM: number;
  thicknessM: number;
}

export interface RoadBaseInputs {
  courseType: RoadBaseCourseType;
  compactionFactor: number;
  wastePct: number;
  entries: RoadBaseEntry[];
}

export type RoadPavementType = 'pccp_311' | 'asphalt_310';
export type PccpThicknessM = 0.15 | 0.2 | 0.23 | 0.25 | 0.28 | 0.3;
export type AsphaltThicknessMm = 50 | 75 | 100;

export interface RoadPavementEntry {
  id: string;
  station: string;
  lengthM: number;
  carriagewayWidthM: number;
  lanes: number;
}

export interface RoadPavementInputs {
  pavementType: RoadPavementType;
  pccpThicknessM: PccpThicknessM;
  curingDays: 7 | 14;
  useReadyMix: boolean;
  jointSpacingM: number;
  includeDowelsAndTies: boolean;
  includeCuringAndSealant: boolean;
  asphaltThicknessMm: AsphaltThicknessMm;
  coatType: 'none' | 'prime_301' | 'tack_302';
  wastePct: number;
  entries: RoadPavementEntry[];
}

export type RoadDrainageType =
  | 'rcpc_500'
  | 'grouted_riprap_505'
  | 'stone_masonry_506';

export type RcpcDiameterMm = 610 | 910 | 1070 | 1220;

export interface RoadDrainageEntry {
  id: string;
  station: string;
  lengthM: number;
  barrels: number;
  heightM: number;
  avgThicknessM: number;
}

export interface RoadDrainageInputs {
  drainageType: RoadDrainageType;
  rcpcDiameterMm: RcpcDiameterMm;
  includeTrenchExcavation: boolean;
  includeHeadwalls: boolean;
  wastePct: number;
  entries: RoadDrainageEntry[];
}

export type RoadAppurtenanceType =
  | 'curb_gutter_600'
  | 'sidewalk_601'
  | 'guardrail_603'
  | 'thermo_markings_612';

export type RoadMarkingPattern =
  | 'centerline_edge'
  | 'centerline_only'
  | 'pedestrian_crossing'
  | 'custom_area';

export interface RoadAppurtenanceEntry {
  id: string;
  station: string;
  lengthM: number;
  sides: 1 | 2;
  widthM: number;
  directAreaSqm: number;
}

export interface RoadAppurtenancesInputs {
  appurtenanceType: RoadAppurtenanceType;
  sidewalkThicknessM: 0.1 | 0.15;
  markingPattern: RoadMarkingPattern;
  markingColor: 'white_612_1' | 'yellow_612_2' | 'both_white_yellow';
  wastePct: number;
  entries: RoadAppurtenanceEntry[];
}

// --- Custom / Price-Book-Linked BOQ Items ---

export interface CustomBoqLineEntry {
  id: string;
  mark: string;
  /** Live reference to a PriceItem.id in the Price Book */
  priceId: string;
  qty: number;
  wastePct: number;
  /** Fallback snapshot if the referenced custom Price Book item is later deleted */
  fallbackName?: string;
  fallbackUnit?: string;
  fallbackUnitPrice?: number;
  fallbackCostKind?: PriceCostKind;
  note?: string;
}

export interface CustomBoqInputs {
  division: CSADivision;
  dpwhItemCode: string;
  /** Optional BOQ summary unit when combining multiple lines (e.g., 'lot', 'set', 'm²') */
  primaryUnit: string;
  /** Optional BOQ summary qty override when combining multiple lines (<= 0 means auto) */
  primaryQtyOverride?: number;
  entries: CustomBoqLineEntry[];
}

/** Room Builder: one room → floor, skirting, walls, ceiling, cornice, waterproofing */
export interface RoomEntry {
  id: string;
  mark: string;
  label: string;
  length: number;
  width: number;
  /** Floor area override for odd shapes (0 = length × width) */
  areaOverride: number;
  /** Perimeter override for odd shapes (0 = 2 × (length + width)) */
  perimeterOverride: number;
  height: number;
  count: number;
  doors: number;
  doorWidth: number;
  doorHeight: number;
  /** Total window area in this room (m²) */
  windowArea: number;
  floor: 'tile' | 'plain_cement' | 'none';
  floorTile: Exclude<TilingInputs['tileSizeKey'], 'custom'>;
  walls: 'paint' | 'tile_partial' | 'tile_full' | 'none';
  wallTile: Exclude<TilingInputs['tileSizeKey'], 'custom'>;
  wallTileHeight: number;
  ceiling: 'gypsum' | 'fiber_cement' | 'none';
  ceilingPaint: boolean;
  skirting: 'tile' | 'wood' | 'none';
  cornice: boolean;
  waterproofing: boolean;
}

export interface RoomFinishesInputs {
  paintSystem: PaintingInputs['system'];
  skimcoat: boolean;
  tileWastePct: number;
  /** Floor topping thickness for plain cement finish (mm) */
  toppingMm: number;
  entries: RoomEntry[];
}

/** A locked or removed takeoff line (manual control over automatic quantities) */
export interface LineLock {
  priceId: string;
  kind: 'material' | 'labor' | 'equipment';
  /** Fixed quantity, used when no formula is given */
  qty?: number;
  /** Formula such as "= paint * 0.1" using the takeoff's variables */
  formula?: string;
  removed?: boolean;
}

/** An extra Price Book line added under a calculator item */
export interface ExtraLine {
  id: string;
  priceId: string;
  qty: number;
  formula?: string;
  note?: string;
}

export interface TakeoffAdjustments {
  locks: LineLock[];
  extras: ExtraLine[];
}

/** Saved calculator settings ("My assemblies") */
export interface AssemblyTemplate {
  id: string;
  name: string;
  tradeId: TradeId;
  /** Calculator inputs without the schedule rows (entries, openings) */
  settings: Record<string, unknown>;
  savedAt: number;
}

export type AnyTradeInputs =
  | EarthworksInputs
  | ConcreteInputs
  | RebarInputs
  | FormworksInputs
  | MasonryInputs
  | TilingInputs
  | PaintingInputs
  | CeilingDrywallInputs
  | RoofingInputs
  | RoomFinishesInputs
  | RoadGeneralInputs
  | RoadEarthworksInputs
  | RoadBaseInputs
  | RoadPavementInputs
  | RoadDrainageInputs
  | RoadAppurtenancesInputs
  | CustomBoqInputs;

export interface EstimateLineItem {
  id: string;
  createdAt: string;
  title: string;
  structureMark?: string;
  tradeId: TradeId;
  inputs: AnyTradeInputs;
  notes?: string;
}

export interface PrivateMarkupConfig {
  mobilizationPct: number;
  overheadPct: number;
  profitPct: number;
  contingencyPct: number;
  vatEnabled: boolean;
  vatPct: number;
  laborMode: 'crew_rates' | 'pct_of_material';
  laborPctOfMaterial: number;
}

export interface DpwhMarkupConfig {
  autoBracket: boolean;
  ocmPct: number;
  profitPct: number;
  vatPct: number;
}

export type RegionPreset =
  | 'NCR'
  | 'Region IV-A (CALABARZON)'
  | 'Region III (Central Luzon)'
  | 'Region VII (Cebu)'
  | 'Region XI (Davao)'
  | 'Custom';

export type SteelGrade = 'grade40' | 'grade60';
export type ConcreteStrengthMpa = 17 | 21 | 24 | 28 | 35;
export type CommercialStockLength = 6 | 7.5 | 9 | 12;

export type BarBendShape =
  | 'straight'
  | 'l_hook_90'
  | 'u_hook_90'
  | 'cranked_45'
  | 'closed_tie_135'
  | 'crosstie_90_135';

export interface CuttingListSettings {
  /** When true (default), automatically picks the lowest-cost/lowest-waste commercial bar length per diameter unless overridden */
  autoOptimizeStockLength?: boolean;
  stockLengthM: CommercialStockLength;
  perDiameterStockLength: Partial<Record<number, CommercialStockLength>>;
  steelGrade: SteelGrade;
  concreteMpa: ConcreteStrengthMpa;
  spliceClass: 'tension_B' | 'tension_A' | 'compression' | 'custom';
  customSpliceD: number;
  topBarFactor: boolean;
  staggerSplices: boolean;
  includeEndHooks: boolean;
  applyBendDeduction: boolean;
  includeChbRebar: boolean;
  kerfMm: number;
  minReusableOffcutM: number;
}

export interface ManualBarCut {
  id: string;
  mark: string;
  description: string;
  barSizeMm: 10 | 12 | 16 | 20 | 25 | 28 | 32;
  cutLengthM: number;
  /** Secondary dimension (e.g. leg B for closed ties, or hook/bend leg) */
  legBM?: number;
  qty: number;
  hasEndHooks: boolean;
  bendShape?: BarBendShape;
  memberRole: 'main' | 'stirrup' | 'mesh' | 'dowel';
}

export type PlanToolMode = 'area' | 'linear' | 'count';

export type PlanScaleBasis =
  | 'written'
  | 'nominal'
  | 'horizontal'
  | 'vertical'
  | 'bothAxes';

export type PlanWorkKey =
  | 'tiling_60'
  | 'tiling_40'
  | 'tiling_30'
  | 'ceiling_gyp'
  | 'ceiling_fcb'
  | 'painting_ceil'
  | 'concrete_slab'
  | 'formworks_slab'
  | 'roofing_area'
  | 'custom_area'
  | 'chb_100'
  | 'chb_150'
  | 'chb_200'
  | 'painting_wall'
  | 'wall_tiles'
  | 'custom_linear'
  | 'count_sync_mark'
  | 'count_manual';

export type PlanPoint = [number, number];

export interface PlanDocument {
  id: string;
  name: string;
  kind: 'pdf' | 'image';
  pages: number;
  sha256?: string;
}

export interface PlanSheetPage {
  id: string;
  planId: string;
  page: number;
  name: string;
  folder?: string;
}

export interface PlanShape {
  id: string;
  planId: string;
  page: number;
  pts: PlanPoint[];
  /** Cut-out / opening deduction inside an Area label */
  neg?: boolean;
  /** Repositioned main measurement callout coordinate (in 1× page space) */
  labelPos?: PlanPoint;
  /** Repositioned per-segment leg callout coordinates keyed by segment index (in 1× page space) */
  segLabelPos?: Record<number, PlanPoint>;
}

export interface PlanDim {
  id: string;
  planId: string;
  page: number;
  a: PlanPoint;
  b: PlanPoint;
  labelPos?: PlanPoint;
}

export interface PlanTakeoffLabel {
  id: string;
  name: string;
  mark?: string;
  floor: string;
  color: string;
  workKey: PlanWorkKey;
  /** Wall height in mm for linear-to-area works (CHB, wall paint, wall tiles) */
  heightMm?: number;
  /** 0, 1, or 2 plastered sides for CHB walls */
  plasterSides?: 0 | 1 | 2;
  /** Slab thickness in mm when feeding Concrete Slab */
  slabThicknessMm?: number;
  /** True = quantity follows drawing shapes; False = uses manualQty */
  linked: boolean;
  manualQty: number;
  hidden?: boolean;
  /** If pushed to Project BOQ, stores the linked EstimateLineItem id */
  linkedBoqItemId?: string;
  /** Target structure mark (e.g. C1, F1, B1) when syncing count pins */
  syncMarkTarget?: string;
  shapes: PlanShape[];
}

export type PlanLinearLabelAnchor = 'longest_segment' | 'path_midpoint' | 'centroid';
export type PlanLabelFontSize = 'xs' | 'sm' | 'md' | 'lg';
export type PlanLabelStyle = 'halo' | 'pill';
export type PlanLineWidth = 'thin' | 'normal' | 'bold';

export interface PlanAnnotationSettings {
  /** Show measurement callouts (e.g. 5.74 m, 18.40 m²) on traced shapes */
  showMeasurements: boolean;
  /** Prefix callouts with label mark or short name (e.g. WF-2 · 5.74 m) */
  showLabelName: boolean;
  /** Show individual leg lengths along multi-segment runs & area edges */
  showSegmentLengths: boolean;
  /** Default anchor strategy for multi-segment linear runs */
  linearAnchor: PlanLinearLabelAnchor;
  /** Visual callout style shared by live canvas and PNG/PDF exports */
  labelStyle: PlanLabelStyle;
  /** Callout text size on canvas and exported sheets */
  fontSize: PlanLabelFontSize;
  /** Trace stroke width on canvas and exported sheets */
  lineWidth: PlanLineWidth;
  /** Decimal precision for m / m² values */
  decimals: 1 | 2 | 3;
  /** Include ad-hoc blue reference dimensions in PNG/PDF exports */
  includeReferenceDims: boolean;
  /** Include bottom Title & Takeoff Legend footer in PNG/PDF exports */
  includeLegendOnExport: boolean;
}

export interface PlanTakeoffState {
  documents: PlanDocument[];
  /** PlanSwift-style curated list of pages/sheets (add, rename, reorder, group, remove individual pages) */
  sheets?: PlanSheetPage[];
  /** Optional folder groups for organizing plan sheets */
  folders?: string[];
  /** Keyed by `${planId}:${page}` -> mm per PDF pt / image px (single or [sx, sy]) */
  scales: Record<string, number | [number, number]>;
  scaleBasis: Record<string, PlanScaleBasis>;
  labels: PlanTakeoffLabel[];
  dims: PlanDim[];
  ui?: {
    activePlanId?: string | null;
    activePage?: number;
    activeSheetId?: string | null;
    activeLabelId?: string | null;
    ortho?: boolean;
    hideAll?: boolean;
    pagesPanelCollapsed?: boolean;
    osnap?: {
      enabled: boolean;
      endpoint: boolean;
      intersection: boolean;
      midpoint: boolean;
      perpendicular: boolean;
      nearest: boolean;
    };
    annotations?: Partial<PlanAnnotationSettings>;
  };
}

export interface ProjectEstimate {
  id: string;
  name: string;
  client: string;
  location: string;
  region: RegionPreset;
  laborRegionMultiplier: number;
  floorAreaSqm: number;
  mode: EstimationMode;
  privateConfig: PrivateMarkupConfig;
  dpwhConfig: DpwhMarkupConfig;
  cuttingConfig?: CuttingListSettings;
  manualBarCuts?: ManualBarCut[];
  planTakeoff?: PlanTakeoffState;
  items: EstimateLineItem[];
  updatedAt: string;
}

export interface ProjectCostSummary {
  totalMaterial: number;
  totalLabor: number;
  totalEquipment: number;
  totalDirectCost: number;
  indirectBreakdown: {
    label: string;
    pct: number;
    amount: number;
  }[];
  totalIndirectBeforeVat: number;
  vatLabel: string;
  vatPct: number;
  vatAmount: number;
  grandTotal: number;
  costPerSqm: number | null;
  effectiveOcmPct?: number;
  effectiveProfitPct?: number;
}

export interface ConsolidatedBomRow {
  priceId: string;
  name: string;
  unit: string;
  category: PriceCategory;
  totalRawQty: number;
  totalOrderQty: number;
  unitPrice: number;
  totalCost: number;
  usedInItems: string[];
  /** Present for rebar rows synced with the 1D Cutting List (ordered in whole commercial bars) */
  orderPieces?: number;
  stockLengthM?: number;
  orderWeightKg?: number;
  pricePerPiece?: number;
  cuttingWastePct?: number;
}
