// Reads and writes the normalised (3NF) tables and assembles them into the in-app shapes.
// Supabase is the single source of truth: there is no local cache, and every failure is
// thrown rather than swallowed.
//
// A farmer can have several farms. Each farm has its own evidence and its own rating; the
// farmer's overall rating is derived by the database (view farmer_overall_rating).

import { supabase } from '../lib/supabase';
import type {
  AdminAugmentationData,
  DemoPlot,
  FarmInput,
  FarmProfile,
  Farmer,
  FarmSenseSoilData,
  OverallRating,
  RiskBand,
  SupplierRiskAssessment,
} from '../types';
import {
  FERTILITY_SCORE_BY_LEVEL,
  PREVIOUS_CROP_KEYS,
  bandForScore,
  currentSeason,
  estimateDefaultProbability,
  fertilityLevelFor,
  seasonLabel,
  setRiskBands,
  vegetationStatusFor,
  type SeasonRef,
} from './domain';
import { formatGhfa } from './ghfa';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const FARMER_GRAPH = `
  *,
  farmer_cooperatives(cooperatives(name)),
  farms(
    *,
    districts(name, regions(name)),
    agro_zones(name),
    primary_crop:crops!primary_crop_id(name),
    farm_previous_crops(crops(name)),
    soil_tests(*, soil_test_crop_suitability(score, crops(name)), soil_test_fertilizer_plan(*)),
    satellite_observations(*),
    farm_reviews(*, extension_officers(name)),
    risk_assessments(*, risk_assessment_factors(factor_code, value), risk_assessment_recommendations(line_no, text))
  )
`;

const FACTOR_CAMEL: Record<string, keyof SupplierRiskAssessment['factors']> = {
  soil_fertility: 'soilFertility',
  ndvi_health: 'ndviHealth',
  climate_risk: 'climateRisk',
  pest_history: 'pestHistory',
  market_access: 'marketAccess',
  infrastructure: 'infrastructure',
  land_tenure: 'landTenure',
  farmer_performance: 'farmerPerformance',
  demo_plot_comparison: 'demoPlotComparison',
  repayment_record: 'repaymentRecord',
};

const FACTOR_SNAKE = Object.fromEntries(
  Object.entries(FACTOR_CAMEL).map(([snake, camel]) => [camel, snake])
) as Record<string, string>;

// ── small helpers ───────────────────────────────────────────────────────────
function fail(context: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${context}: ${error.message}`);
}

const first = <T>(x: T | T[] | null | undefined): T | undefined =>
  Array.isArray(x) ? x[0] : x ?? undefined;

const many = <T>(x: T | T[] | null | undefined): T[] =>
  x === null || x === undefined ? [] : Array.isArray(x) ? x : [x];

const num = (v: unknown, fallback = 0): number =>
  v === null || v === undefined || v === '' ? fallback : Number(v);

function latest(rows: Row[], ...keys: string[]): Row | undefined {
  return [...rows].sort((a, b) => {
    for (const k of keys) {
      const c = String(b[k] ?? '').localeCompare(String(a[k] ?? ''));
      if (c !== 0) return c;
    }
    return 0;
  })[0];
}

// ── lookups ─────────────────────────────────────────────────────────────────
export async function loadRiskBands(): Promise<void> {
  const { data, error } = await supabase.from('risk_bands').select('name, min_score');
  if (error || !data) return; // keep built-in defaults
  setRiskBands(data.map((b) => ({ name: b.name, minScore: Number(b.min_score) })));
}

const lookupCache = new Map<string, Map<string, number>>();

async function lookupId(table: 'agro_zones' | 'crops', name: string): Promise<number | null> {
  let map = lookupCache.get(table);
  if (!map) {
    const { data, error } = await supabase.from(table).select('id, name');
    fail(`Loading ${table}`, error);
    map = new Map((data ?? []).map((r) => [String(r.name).toLowerCase(), Number(r.id)]));
    lookupCache.set(table, map);
  }
  return map.get(name.trim().toLowerCase()) ?? null;
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  fail(fn, error);
  return data as T;
}

// ── read: row graph -> app shapes ───────────────────────────────────────────
export interface FarmerParts {
  /** The person with their largest farm merged in (what the app used before farmers had several farms). */
  farmer: Farmer;
  farms: FarmProfile[];
}

export function toAssessment(a: Row): SupplierRiskAssessment {
  const factors: SupplierRiskAssessment['factors'] = {
    soilFertility: 0,
    ndviHealth: 0,
    climateRisk: 0,
    pestHistory: 0,
    marketAccess: 0,
    infrastructure: 0,
    landTenure: 0,
    farmerPerformance: 0,
    demoPlotComparison: 0,
  };
  for (const f of many<Row>(a.risk_assessment_factors)) {
    const key = FACTOR_CAMEL[f.factor_code];
    if (key) factors[key] = Number(f.value);
  }
  const score = Number(a.score);
  return {
    score,
    riskLevel: bandForScore(score),
    defaultProbability: estimateDefaultProbability(score, factors.farmerPerformance || undefined),
    profitCapacity: num(a.profit_capacity_ghs),
    recommendedCreditLimit: num(a.recommended_credit_limit_ghs),
    recommendedRepaymentPeriod: num(a.repayment_period_months, 12),
    recommendations: many<Row>(a.risk_assessment_recommendations)
      .sort((x, y) => x.line_no - y.line_no)
      .map((r) => String(r.text)),
    factors,
    modelVersion: a.model_version,
    farmSizeHa: num(a.farm_size_ha),
    created_at: a.assessed_at,
  };
}

function toSoil(s: Row, farmerGhfa: string): FarmSenseSoilData {
  return {
    id: s.id,
    farmerId: farmerGhfa,
    reportDate: s.tested_on,
    reportType: s.source,
    reportUrl: s.report_url ?? undefined,
    soilData: {
      pH: num(s.ph),
      nitrogen: num(s.nitrogen),
      phosphorus: num(s.phosphorus),
      potassium: num(s.potassium),
      soilFertilityScore: num(s.fertility_score),
      soilTexture: s.texture ?? 'loamy',
      moisture: num(s.moisture),
      organicMatter: num(s.organic_matter),
    },
    cropSuitability: many<Row>(s.soil_test_crop_suitability).map((c) => ({
      crop: first<Row>(c.crops)?.name ?? '',
      suitabilityScore: num(c.score),
    })),
    fertilizerRecommendation: many<Row>(s.soil_test_fertilizer_plan)
      .sort((x, y) => x.line_no - y.line_no)
      .map((p) => ({
        type: p.product,
        quantity: num(p.quantity),
        applicationTiming: p.timing ?? '',
        cost: num(p.cost_ghs),
      })),
    created_at: s.created_at,
  };
}

/** The person, with one farm's details, evidence and rating merged in. */
function buildFarmer(row: Row, farm: Row | undefined): { farmer: Farmer; soil?: FarmSenseSoilData; assessment?: SupplierRiskAssessment } {
  const ghfa = formatGhfa(row.ghfa_number);
  const district = first<Row>(farm?.districts);
  const region = first<Row>(district?.regions);
  const soilRow = latest(many<Row>(farm?.soil_tests), 'tested_on', 'created_at');
  const obs = latest(many<Row>(farm?.satellite_observations), 'observed_on', 'created_at');
  const review = latest(many<Row>(farm?.farm_reviews), 'reviewed_on', 'created_at');
  const assessmentRow = latest(many<Row>(farm?.risk_assessments), 'assessed_at');
  const coops = many<Row>(row.farmer_cooperatives)
    .map((c) => first<Row>(c.cooperatives)?.name as string | undefined)
    .filter((n): n is string => Boolean(n));
  const previous = new Set(
    many<Row>(farm?.farm_previous_crops).map((p) => first<Row>(p.crops)?.name as string)
  );
  const previousCrops = Object.fromEntries(
    Object.entries(PREVIOUS_CROP_KEYS).map(([name, key]) => [key, previous.has(name)])
  ) as Record<(typeof PREVIOUS_CROP_KEYS)[keyof typeof PREVIOUS_CROP_KEYS], boolean>;

  const soil = soilRow ? toSoil(soilRow, ghfa) : undefined;
  const assessment = assessmentRow ? toAssessment(assessmentRow) : undefined;

  const ratio = review
    ? num(review.expected_yield_t_ha) / Math.max(num(review.benchmark_yield_t_ha, 1), 0.0001)
    : 1;

  let adminAugmentation: AdminAugmentationData | undefined;
  if (soilRow && obs && review) {
    adminAugmentation = {
      earthObservation: {
        ndviScore: num(obs.ndvi),
        vegetationStatus: vegetationStatusFor(num(obs.ndvi)),
        vhiDroughtStatus: obs.vhi_drought_status ?? 'normal',
        soilMoistureIndex: num(obs.soil_moisture_index),
        rainfallPattern: obs.rainfall_pattern ?? 'bimodal',
        annualRainfallMm: num(obs.annual_rainfall_mm),
        droughtRisk: obs.drought_risk ?? 'medium',
        floodRisk: obs.flood_risk ?? 'low',
        imagerySource: obs.imagery_source ?? '',
        observationDate: obs.observed_on,
      },
      soilScience: {
        pH: num(soilRow.ph),
        nitrogen: num(soilRow.nitrogen),
        phosphorus: num(soilRow.phosphorus),
        potassium: num(soilRow.potassium),
        organicMatter: num(soilRow.organic_matter),
        moisture: num(soilRow.moisture),
        soilTexture: soilRow.texture ?? 'loamy',
        soilDepth: soilRow.depth ?? 'medium',
        soilFertilityScore: num(soilRow.fertility_score),
        fertilizerRecommendation: soilRow.fertilizer_recommendation ?? '',
        labReportDate: soilRow.tested_on,
      },
      demoPlotData: {
        farmerExpectedYield: num(review.expected_yield_t_ha),
        benchmarkYield: num(review.benchmark_yield_t_ha),
        performanceRatio: Math.round(ratio * 100) / 100,
        extensionComplianceScore: num(review.extension_compliance_score),
        pestControlCapacity: review.pest_control_capacity,
        extensionOfficer: first<Row>(review.extension_officers)?.name ?? '',
        fieldNotes: review.field_notes ?? '',
      },
      augmentedBy: 'BlueRake team',
      augmentedAt: review.created_at,
    };
  }

  const season = currentSeason();
  const farmer: Farmer = {
    id: ghfa,
    dbId: row.id,
    farmId: farm?.id,
    farmName: farm?.name,
    fullName: row.full_name,
    age: row.birth_year ? new Date().getFullYear() - Number(row.birth_year) : 0,
    gender: row.gender,
    education: row.education_level,
    farmingExperience: num(row.farming_experience_years),
    phone: row.phone ?? '',
    email: row.email ?? undefined,
    ghanaCardId: row.ghana_card_id ?? '',
    language: row.language,
    photoUrl: row.photo_url ?? undefined,
    farmSize: num(farm?.size_ha),
    irrigationAccess: Boolean(farm?.irrigation_access),
    mechanisationAccess: Boolean(farm?.mechanisation_access),
    location: {
      latitude: num(farm?.latitude),
      longitude: num(farm?.longitude),
      region: region?.name ?? '',
      district: district?.name && district.name !== 'Unspecified' ? district.name : '',
      community: farm?.community ?? '',
      agroEcologicalZone: first<Row>(farm?.agro_zones)?.name ?? '',
    },
    extensionScore: review ? num(review.extension_compliance_score) : 0,
    performanceRatio: Math.round(ratio * 100) / 100,
    created_at: row.created_at,
    extendedData: {
      ghfaId: ghfa,
      primaryCrop: first<Row>(farm?.primary_crop)?.name ?? '',
      season: seasonLabel(season),
      registrationStatus: assessment ? 'rated' : 'pending_review',
      landTenure: farm?.land_tenure ?? 'owned',
      soilData: {
        soilType: soilRow?.texture ?? 'loamy',
        soilFertility: fertilityLevelFor(num(soilRow?.fertility_score)),
        organicMatter: num(soilRow?.organic_matter),
        moisture: num(soilRow?.moisture),
        pH: num(soilRow?.ph),
        lastUpdated: soilRow?.tested_on ?? row.created_at,
      },
      cropManagement: {
        practicesCropRotation: Boolean(farm?.practices_crop_rotation),
        previousCrops,
      },
      inputAccess: {
        qualitySeeds: Boolean(farm?.has_quality_seeds),
        fertilizer: Boolean(farm?.has_fertilizer_access),
        tools: Boolean(farm?.has_tools),
        subsidies: Boolean(farm?.has_subsidies),
      },
      infrastructure: {
        roadAccess: Boolean(farm?.road_access),
        irrigationSystem: Boolean(farm?.irrigation_access),
        storageFacilities: Boolean(farm?.storage_facilities),
      },
      socialFinancial: {
        cooperativeMember: coops.length > 0,
        cooperativeName: coops[0] ?? '',
        vslaMember: Boolean(row.vsla_member),
        offFarmIncome: Boolean(row.off_farm_income),
        hasSavings: Boolean(row.has_savings),
        familySupport: Boolean(row.family_support),
      },
      vegetationHealth: {
        ndviScore: num(obs?.ndvi),
        lastUpdated: obs?.observed_on ?? row.created_at,
      },
      adminAugmentation,
    },
  };
  return { farmer, soil, assessment };
}

function toFarmProfile(row: Row, farm: Row): FarmProfile {
  const { farmer, soil, assessment } = buildFarmer(row, farm);
  const aug = farmer.extendedData?.adminAugmentation;
  return {
    farmId: farm.id,
    farmName: farm.name,
    farmer,
    farmSenseData: soil,
    riskAssessment: assessment,
    demoPlotComparison: aug
      ? {
          farmerYield: aug.demoPlotData.farmerExpectedYield,
          benchmarkYield: aug.demoPlotData.benchmarkYield,
          performanceRatio: aug.demoPlotData.performanceRatio,
        }
      : undefined,
    weatherRisk: aug
      ? { droughtRisk: aug.earthObservation.droughtRisk, floodRisk: aug.earthObservation.floodRisk }
      : undefined,
  };
}

export function toFarmerParts(row: Row): FarmerParts {
  const farmRows = [...many<Row>(row.farms)].sort(
    (a, b) => num(b.size_ha) - num(a.size_ha) || String(a.created_at).localeCompare(String(b.created_at))
  );
  const farms = farmRows.map((f) => toFarmProfile(row, f));
  return { farmer: buildFarmer(row, farmRows[0]).farmer, farms };
}

export async function loadAllFarmers(): Promise<FarmerParts[]> {
  const { data, error } = await supabase
    .from('farmers')
    .select(FARMER_GRAPH)
    .order('ghfa_number', { ascending: true });
  fail('Loading farmers', error);
  return (data ?? []).map((r) => toFarmerParts(r as Row));
}

export async function loadFarmerByGhfaNumber(ghfaNumber: number): Promise<FarmerParts | undefined> {
  const { data, error } = await supabase
    .from('farmers')
    .select(FARMER_GRAPH)
    .eq('ghfa_number', ghfaNumber)
    .maybeSingle();
  fail('Loading farmer', error);
  return data ? toFarmerParts(data as Row) : undefined;
}

export async function loadMyFarmer(userId: string): Promise<FarmerParts | undefined> {
  const { data, error } = await supabase
    .from('farmers')
    .select(FARMER_GRAPH)
    .eq('user_id', userId)
    .maybeSingle();
  fail('Loading your profile', error);
  return data ? toFarmerParts(data as Row) : undefined;
}

/** Overall rating per farmer (database view). A farmer sees their own; the team sees all. */
export async function loadOverallRatings(): Promise<Record<string, OverallRating>> {
  const { data, error } = await supabase.from('farmer_overall_rating').select('*');
  fail('Loading overall ratings', error);
  return Object.fromEntries(
    (data ?? []).map((r: Row) => [
      r.farmer_id,
      {
        score: num(r.score),
        riskLevel: r.risk_band as RiskBand,
        recommendedCreditLimit: num(r.recommended_credit_limit_ghs),
        profitCapacity: num(r.profit_capacity_ghs),
        recommendedRepaymentPeriod: num(r.repayment_period_months, 12),
        assessedAt: r.assessed_at,
        ratedFarms: num(r.rated_farms),
        totalFarms: num(r.total_farms),
      } satisfies OverallRating,
    ])
  );
}

// ── write: the person ───────────────────────────────────────────────────────
export async function savePerson(
  farmer: Farmer,
  opts: { selfUserId?: string | null } = {}
): Promise<{ dbId: string; ghfaNumber: number }> {
  const ext = farmer.extendedData;
  const farmerRow = {
    full_name: farmer.fullName.trim() || 'Unnamed Farmer',
    gender: farmer.gender,
    birth_year: farmer.age > 0 ? new Date().getFullYear() - farmer.age : null,
    education_level: farmer.education,
    farming_experience_years: farmer.farmingExperience,
    phone: farmer.phone,
    email: farmer.email?.trim() || null,
    ghana_card_id: farmer.ghanaCardId?.trim() || null,
    language: farmer.language,
    photo_url: farmer.photoUrl ?? null,
    vsla_member: ext?.socialFinancial.vslaMember ?? false,
    off_farm_income: ext?.socialFinancial.offFarmIncome ?? false,
    has_savings: ext?.socialFinancial.hasSavings ?? false,
    family_support: ext?.socialFinancial.familySupport ?? false,
  };

  let dbId = farmer.dbId;
  let ghfaNumber: number;
  if (dbId) {
    const { data, error } = await supabase
      .from('farmers')
      .update(farmerRow)
      .eq('id', dbId)
      .select('ghfa_number')
      .single();
    fail('Updating farmer', error);
    ghfaNumber = data!.ghfa_number;
  } else {
    const { data, error } = await supabase
      .from('farmers')
      .insert({ ...farmerRow, user_id: opts.selfUserId ?? null })
      .select('id, ghfa_number')
      .single();
    fail('Registering farmer', error);
    dbId = data!.id as string;
    ghfaNumber = data!.ghfa_number;
  }

  // cooperative membership belongs to the person: replace the set
  {
    const { error } = await supabase.from('farmer_cooperatives').delete().eq('farmer_id', dbId);
    fail('Saving cooperative', error);
    const coopName = ext?.socialFinancial.cooperativeMember ? ext.socialFinancial.cooperativeName?.trim() : '';
    if (coopName) {
      const coopId = await rpc<number>('ensure_cooperative', { p_name: coopName });
      const { error: insertError } = await supabase
        .from('farmer_cooperatives')
        .insert({ farmer_id: dbId, cooperative_id: coopId });
      fail('Saving cooperative', insertError);
    }
  }
  return { dbId, ghfaNumber };
}

// ── write: farms ────────────────────────────────────────────────────────────
/** Adds a farm (no id) or changes one (id). Returns the farm's id. */
export async function saveFarm(farmerDbId: string, input: FarmInput): Promise<string> {
  const districtId = input.region
    ? await rpc<number>('ensure_district', {
        p_region: input.region,
        p_district: input.district?.trim() || 'Unspecified',
      })
    : null;
  const zoneId = input.agroEcologicalZone ? await lookupId('agro_zones', input.agroEcologicalZone) : null;
  const primary = input.primaryCrop?.trim();
  const cropId = primary ? await rpc<number>('ensure_crop', { p_name: primary }) : null;

  const row = {
    name: input.name.trim(),
    district_id: districtId,
    agro_zone_id: zoneId,
    community: input.community?.trim() || null,
    latitude: input.latitude || null,
    longitude: input.longitude || null,
    size_ha: input.sizeHa,
    land_tenure: input.landTenure,
    primary_crop_id: cropId,
    irrigation_access: input.irrigationAccess,
    mechanisation_access: input.mechanisationAccess,
    practices_crop_rotation: input.practicesCropRotation,
    has_quality_seeds: input.qualitySeeds,
    has_fertilizer_access: input.fertilizerAccess,
    has_tools: input.tools,
    has_subsidies: input.subsidies,
    road_access: input.roadAccess,
    storage_facilities: input.storageFacilities,
  };

  const request = input.id
    ? supabase.from('farms').update(row).eq('id', input.id).select('id').single()
    : supabase.from('farms').insert({ ...row, farmer_id: farmerDbId }).select('id').single();
  const { data, error } = await request;
  if (error) {
    if (error.code === '23505') throw new Error(`You already have a farm called "${row.name}". Choose a different name.`);
    fail('Saving farm', error);
  }
  const farmId = data!.id as string;

  // previous crops: replace the set
  const { error: delError } = await supabase.from('farm_previous_crops').delete().eq('farm_id', farmId);
  fail('Saving previous crops', delError);
  const rows: { farm_id: string; crop_id: number }[] = [];
  for (const [name, key] of Object.entries(PREVIOUS_CROP_KEYS)) {
    if (input.previousCrops[key]) {
      const id = await lookupId('crops', name);
      if (id !== null) rows.push({ farm_id: farmId, crop_id: id });
    }
  }
  if (rows.length > 0) {
    const { error: insertError } = await supabase.from('farm_previous_crops').insert(rows);
    fail('Saving previous crops', insertError);
  }
  return farmId;
}

/** Removes a farm that has not been rated. A rated farm is protected by the database. */
export async function deleteFarm(farmId: string): Promise<void> {
  const { data, error } = await supabase.from('farms').delete().eq('id', farmId).select('id');
  fail('Removing farm', error);
  if (!data || data.length === 0) {
    throw new Error('This farm has already been rated, so it cannot be removed. Contact BlueRake if it is a mistake.');
  }
}

/** The farmer's own baseline soil answers at registration, kept as a manual soil test. */
export async function addBaselineSoilTest(farmId: string, farmer: Farmer): Promise<void> {
  const s = farmer.extendedData?.soilData;
  if (!s) return;
  const { error } = await supabase.from('soil_tests').insert({
    farm_id: farmId,
    source: 'manual',
    ph: s.pH > 0 && s.pH <= 14 ? s.pH : null,
    organic_matter: s.organicMatter > 0 ? s.organicMatter : null,
    moisture: s.moisture > 0 ? s.moisture : null,
    texture: s.soilType,
    fertility_score: FERTILITY_SCORE_BY_LEVEL[s.soilFertility],
  });
  fail('Saving baseline soil test', error);
}

// ── write: a field visit by an extension officer ────────────────────────────
export interface FieldVisitInput {
  reviewedOn?: string;
  expectedYield: number;
  benchmarkYield: number;
  complianceScore: number;
  pestControl: 'high' | 'medium' | 'low';
  notes?: string;
}

export interface FieldSoilSampleInput {
  testedOn?: string;
  ph?: number;
  nitrogen?: number;
  phosphorus?: number;
  potassium?: number;
  organicMatter?: number;
  moisture?: number;
  texture?: string;
  depth?: string;
  recommendation?: string;
}

/** Saves a visit (and the soil sample taken on it, if any) in one step. Returns the review id. */
export async function recordFieldVisit(
  farmId: string,
  visit: FieldVisitInput,
  soil?: FieldSoilSampleInput
): Promise<string> {
  return rpc<string>('record_field_visit', {
    p_farm_id: farmId,
    p_review: {
      reviewed_on: visit.reviewedOn,
      expected_yield_t_ha: visit.expectedYield,
      benchmark_yield_t_ha: visit.benchmarkYield,
      extension_compliance_score: visit.complianceScore,
      pest_control_capacity: visit.pestControl,
      field_notes: visit.notes ?? '',
    },
    p_soil: soil
      ? {
          tested_on: soil.testedOn,
          ph: soil.ph,
          nitrogen: soil.nitrogen,
          phosphorus: soil.phosphorus,
          potassium: soil.potassium,
          organic_matter: soil.organicMatter,
          moisture: soil.moisture,
          texture: soil.texture,
          depth: soil.depth,
          fertilizer_recommendation: soil.recommendation,
        }
      : null,
  });
}

// ── write: rating + evidence for ONE farm (one transaction in the database) ─
export interface RatingPayload {
  season: SeasonRef;
  soilTest?: Row;
  observation?: Row;
  review?: Row;
  assessment: SupplierRiskAssessment;
}

export async function saveRating(farmId: string, payload: RatingPayload): Promise<string> {
  const a = payload.assessment;
  const factors: Record<string, number> = {};
  for (const [camel, value] of Object.entries(a.factors)) {
    if (value !== undefined && FACTOR_SNAKE[camel]) factors[FACTOR_SNAKE[camel]] = value;
  }
  return rpc<string>('admin_save_rating', {
    p_farm_id: farmId,
    p_payload: {
      season: payload.season,
      soilTest: payload.soilTest,
      observation: payload.observation,
      review: payload.review,
      assessment: {
        score: a.score,
        profitCapacityGhs: a.profitCapacity,
        recommendedCreditLimitGhs: a.recommendedCreditLimit,
        repaymentPeriodMonths: a.recommendedRepaymentPeriod,
        modelVersion: a.modelVersion ?? 'unknown',
        factors,
        recommendations: a.recommendations,
      },
    },
  });
}

// ── demo plots ──────────────────────────────────────────────────────────────
export async function addDemoPlot(plot: DemoPlot): Promise<string> {
  return rpc<string>('admin_add_demo_plot', {
    p: {
      agroZone: plot.agroEcologicalZone,
      crop: plot.cropType,
      variety: plot.variety,
      seasonName: plot.season,
      year: plot.year,
      extensionOfficer: plot.extensionOfficer,
      soilPh: plot.soilTestResults.pH,
      soilNitrogen: plot.soilTestResults.nitrogen,
      soilPhosphorus: plot.soilTestResults.phosphorus,
      soilPotassium: plot.soilTestResults.potassium,
      soilFertilityScore: plot.soilTestResults.soilFertilityScore,
      rainfallMm: plot.weatherConditions.rainfall,
      temperatureC: plot.weatherConditions.temperature,
      humidityPct: plot.weatherConditions.humidity,
      yieldTHa: plot.yieldAchieved,
      productionCostGhs: plot.productionCost,
      marketPriceGhs: plot.marketPrice,
      fertilizers: plot.fertilizerUsed.map((f) => ({ product: f.type, quantity: f.quantity, cost: f.cost })),
    },
  });
}

export async function listDemoPlots(): Promise<DemoPlot[]> {
  const { data, error } = await supabase
    .from('demo_plots')
    .select(
      '*, agro_zones(name), crops(name), seasons(name, year), extension_officers(name), demo_plot_fertilizers(*)'
    )
    .order('created_at', { ascending: true });
  fail('Loading demo plots', error);
  return (data ?? []).map((raw) => {
    const d = raw as Row;
    const fertilizers = many<Row>(d.demo_plot_fertilizers)
      .sort((x, y) => x.line_no - y.line_no)
      .map((f) => ({ type: f.product as string, quantity: num(f.quantity), cost: num(f.cost_ghs) }));
    const fertilizerCost = fertilizers.reduce((sum, f) => sum + f.cost, 0);
    return {
      id: d.id,
      agroEcologicalZone: first<Row>(d.agro_zones)?.name ?? '',
      cropType: first<Row>(d.crops)?.name ?? '',
      variety: d.variety,
      season: first<Row>(d.seasons)?.name ?? 'Main',
      year: first<Row>(d.seasons)?.year ?? new Date().getFullYear(),
      soilTestResults: {
        pH: num(d.soil_ph),
        nitrogen: num(d.soil_nitrogen),
        phosphorus: num(d.soil_phosphorus),
        potassium: num(d.soil_potassium),
        soilFertilityScore: num(d.soil_fertility_score),
      },
      fertilizerUsed: fertilizers,
      yieldAchieved: num(d.yield_t_ha),
      weatherConditions: {
        rainfall: num(d.rainfall_mm),
        temperature: num(d.temperature_c),
        humidity: num(d.humidity_pct),
      },
      productionCost: num(d.production_cost_ghs),
      marketPrice: num(d.market_price_ghs),
      // derived: revenue less production and fertilizer cost
      profit: num(d.yield_t_ha) * num(d.market_price_ghs) - num(d.production_cost_ghs) - fertilizerCost,
      extensionOfficer: first<Row>(d.extension_officers)?.name ?? '',
      created_at: d.created_at,
    } satisfies DemoPlot;
  });
}

// ── repayment record (aggregated from supply_balances; RLS decides what is visible) ──
export interface RepaymentSummary {
  delivered: number;
  repaid: number;
  defaulted: number;
  outstandingGhs: number;
  totalSuppliedGhs: number;
}

export async function loadRepaymentSummaries(): Promise<Record<string, RepaymentSummary>> {
  const { data, error } = await supabase
    .from('supply_balances')
    .select('farmer_id, state, repayment_status, total_due_ghs, balance_ghs');
  fail('Loading repayment record', error);
  const out: Record<string, RepaymentSummary> = {};
  for (const r of data ?? []) {
    if (r.state !== 'delivered') continue;
    const s = (out[r.farmer_id] ??= { delivered: 0, repaid: 0, defaulted: 0, outstandingGhs: 0, totalSuppliedGhs: 0 });
    s.delivered += 1;
    if (r.repayment_status === 'complete') s.repaid += 1;
    if (r.repayment_status === 'defaulted') s.defaulted += 1;
    s.outstandingGhs += Number(r.balance_ghs);
    s.totalSuppliedGhs += Number(r.total_due_ghs);
  }
  return out;
}
