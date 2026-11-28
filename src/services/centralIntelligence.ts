// Central Intelligence Service: registration, farms, evidence, and the supplier risk rating.
//
// Flow: Farmer registers (GHFA id assigned by the database) and adds their farms -> a BlueRake
// admin adds soil, satellite and extension evidence to EACH farm and rates it -> the farmer's
// overall rating is derived from their rated farms -> input suppliers browse and supply ->
// supply and repayment feed the next rating.
//
// Persistence is Supabase only (see farmRepository.ts). There is no local copy, so there is
// exactly one record of every farmer, farm and rating.

import type {
  AdminAugmentationData,
  DemoPlot,
  FarmInput,
  FarmProfile,
  Farmer,
  OverallRating,
  SupplierRiskAssessment,
} from '../types';
import { riskAssessmentEngine, type RawFarmParameters } from './riskAssessmentEngine';
import {
  addBaselineSoilTest,
  addDemoPlot as repoAddDemoPlot,
  deleteFarm as repoDeleteFarm,
  listDemoPlots,
  loadAllFarmers,
  loadFarmerByGhfaNumber,
  loadMyFarmer,
  loadOverallRatings,
  loadRepaymentSummaries,
  loadRiskBands,
  saveFarm,
  savePerson,
  saveRating,
  type FarmerParts,
  type RepaymentSummary,
} from './farmRepository';
import { bandForScore, currentSeason, estimateDefaultProbability } from './domain';
import { extractGhfaNumber, isGhfaId, normalizeGhfaId } from './ghfa';
import { getSessionInfo } from './session';

export { normalizeGhfaId, isGhfaId, extractGhfaNumber };

export const RATING_MODEL_VERSION = 'rules-v2-repayment';

export interface SupplyHistory {
  suppliesDelivered: number;
  suppliesRepaid: number;
  suppliesDefaulted: number;
  outstandingGhs: number;
  /** 'none' until at least one supply has been repaid or defaulted. */
  repaymentBehavior: 'none' | 'excellent' | 'good' | 'poor';
}

export interface FarmerIntelligenceProfile {
  /** The person with their largest farm merged in. */
  farmer: Farmer;
  /** Every farm, largest first, each with its own evidence and rating. */
  farms: FarmProfile[];
  /** Calculated by the database from the farms' latest ratings. Absent until a farm is rated. */
  overall?: OverallRating;
  /** The overall rating shaped like a farm rating, for list screens and the farmer's dashboard. */
  riskAssessment?: SupplierRiskAssessment;
  supplyHistory: SupplyHistory;
}

function toSupplyHistory(r?: RepaymentSummary): SupplyHistory {
  const resolved = r ? r.repaid + r.defaulted : 0;
  const rate = resolved > 0 ? r!.repaid / resolved : 0;
  return {
    suppliesDelivered: r?.delivered ?? 0,
    suppliesRepaid: r?.repaid ?? 0,
    suppliesDefaulted: r?.defaulted ?? 0,
    outstandingGhs: r?.outstandingGhs ?? 0,
    repaymentBehavior: resolved === 0 ? 'none' : rate >= 0.9 ? 'excellent' : rate >= 0.6 ? 'good' : 'poor',
  };
}

/**
 * The overall rating, shaped like a farm rating. The score, band, limit and period come from
 * the database. The factor values are averaged here, with the same size weights, only so the
 * farmer's strengths and focus areas can be shown; they do not feed back into any score.
 */
export function overallAssessment(farms: FarmProfile[], overall?: OverallRating): SupplierRiskAssessment | undefined {
  if (!overall) return undefined;
  const rated = farms.filter((f) => f.riskAssessment);
  const factors: Record<string, number> = {};
  const keys = new Set(rated.flatMap((f) => Object.keys(f.riskAssessment!.factors)));
  for (const key of keys) {
    let sum = 0;
    let weight = 0;
    for (const f of rated) {
      const value = (f.riskAssessment!.factors as Record<string, number | undefined>)[key];
      if (value === undefined) continue;
      const w = f.riskAssessment!.farmSizeHa || 1;
      sum += value * w;
      weight += w;
    }
    if (weight > 0) factors[key] = sum / weight;
  }
  return {
    score: overall.score,
    riskLevel: overall.riskLevel,
    defaultProbability: estimateDefaultProbability(overall.score, factors.farmerPerformance),
    profitCapacity: overall.profitCapacity,
    recommendedCreditLimit: overall.recommendedCreditLimit,
    recommendedRepaymentPeriod: overall.recommendedRepaymentPeriod,
    // With one farm these are that farm's notes; with several, screens show each farm's notes under its name.
    recommendations: rated.length === 1 ? rated[0].riskAssessment!.recommendations : [],
    factors: factors as SupplierRiskAssessment['factors'],
    modelVersion: RATING_MODEL_VERSION,
    created_at: overall.assessedAt,
  };
}

function toProfile(
  parts: FarmerParts,
  repayments: Record<string, RepaymentSummary>,
  overalls: Record<string, OverallRating>
): FarmerIntelligenceProfile {
  const dbId = parts.farmer.dbId;
  const overall = dbId ? overalls[dbId] : undefined;
  const farmer = parts.farmer;
  if (farmer.extendedData) {
    farmer.extendedData.registrationStatus = overall ? 'rated' : 'pending_review';
  }
  return {
    farmer,
    farms: parts.farms,
    overall,
    riskAssessment: overallAssessment(parts.farms, overall),
    supplyHistory: toSupplyHistory(dbId ? repayments[dbId] : undefined),
  };
}

const EMPTY_PREVIOUS_CROPS = {
  cocoa: false, maize: false, rice: false, cassava: false,
  yam: false, plantain: false, groundnuts: false, oilPalm: false,
};

class CentralIntelligenceService {
  // ── registration ──────────────────────────────────────────────────────────
  /**
   * Registers a farmer and their first farm ("Main farm"). The GHFA id is assigned by the
   * database (an identity column), so two simultaneous registrations can never get the same id.
   * A signed-in farmer registers themselves; an admin registers on a farmer's behalf.
   */
  async registerFarmer(input: Partial<Farmer>): Promise<Farmer> {
    const session = await getSessionInfo();
    if (!session || (session.role !== 'farmer' && session.role !== 'admin')) {
      throw new Error('Sign in as a farmer or BlueRake admin to register a farmer.');
    }
    const now = new Date().toISOString();
    const draft: Farmer = {
      id: '',
      fullName: input.fullName || 'Unnamed Farmer',
      age: Number(input.age) || 0,
      gender: input.gender || 'male',
      education: input.education || 'primary',
      farmingExperience: Number(input.farmingExperience) || 0,
      phone: input.phone || '',
      email: input.email || undefined,
      ghanaCardId: input.ghanaCardId || '',
      language: input.language || 'en',
      photoUrl: input.photoUrl,
      farmSize: Number(input.farmSize) || 0,
      irrigationAccess: Boolean(input.irrigationAccess),
      mechanisationAccess: Boolean(input.mechanisationAccess),
      location: {
        latitude: Number(input.location?.latitude) || 0,
        longitude: Number(input.location?.longitude) || 0,
        region: input.location?.region || '',
        district: input.location?.district || '',
        community: input.location?.community || '',
        agroEcologicalZone: input.location?.agroEcologicalZone || 'Forest Zone',
      },
      extensionScore: 0,
      performanceRatio: 1,
      created_at: now,
      extendedData: {
        primaryCrop: input.extendedData?.primaryCrop || 'Maize',
        landTenure: input.extendedData?.landTenure || 'owned',
        soilData: input.extendedData?.soilData || {
          soilType: 'loamy',
          soilFertility: 'medium',
          organicMatter: 0,
          moisture: 0,
          pH: 0,
          lastUpdated: now,
        },
        cropManagement: input.extendedData?.cropManagement || {
          practicesCropRotation: false,
          previousCrops: { ...EMPTY_PREVIOUS_CROPS },
        },
        inputAccess: input.extendedData?.inputAccess || {
          qualitySeeds: false, fertilizer: false, tools: false, subsidies: false,
        },
        infrastructure: input.extendedData?.infrastructure || {
          roadAccess: false,
          irrigationSystem: Boolean(input.irrigationAccess),
          storageFacilities: false,
        },
        socialFinancial: input.extendedData?.socialFinancial || {
          cooperativeMember: false, cooperativeName: '', vslaMember: false,
          offFarmIncome: false, hasSavings: false, familySupport: false,
        },
        vegetationHealth: { ndviScore: 0, lastUpdated: now },
      },
    };

    const person = await savePerson(draft, {
      selfUserId: session.role === 'farmer' ? session.userId : null,
    });
    const ext = draft.extendedData!;
    const farmId = await saveFarm(person.dbId, {
      name: 'Main farm',
      sizeHa: draft.farmSize,
      region: draft.location.region,
      district: draft.location.district,
      community: draft.location.community ?? '',
      agroEcologicalZone: draft.location.agroEcologicalZone,
      landTenure: ext.landTenure,
      primaryCrop: ext.primaryCrop ?? '',
      irrigationAccess: draft.irrigationAccess,
      mechanisationAccess: draft.mechanisationAccess,
      practicesCropRotation: ext.cropManagement.practicesCropRotation,
      qualitySeeds: ext.inputAccess.qualitySeeds,
      fertilizerAccess: ext.inputAccess.fertilizer,
      tools: ext.inputAccess.tools,
      subsidies: ext.inputAccess.subsidies,
      roadAccess: ext.infrastructure.roadAccess,
      storageFacilities: ext.infrastructure.storageFacilities,
      previousCrops: ext.cropManagement.previousCrops,
      latitude: draft.location.latitude || undefined,
      longitude: draft.location.longitude || undefined,
    });
    // Only record a baseline soil test when the person actually gave soil answers.
    if (input.extendedData?.soilData) {
      await addBaselineSoilTest(farmId, draft);
    }
    const created = await loadFarmerByGhfaNumber(person.ghfaNumber);
    if (!created) throw new Error('Registered, but the new record could not be read back.');
    return created.farmer;
  }

  // ── farms ─────────────────────────────────────────────────────────────────
  private async ownerDbId(farmerGhfaId?: string): Promise<string> {
    if (farmerGhfaId) {
      const profile = await this.getFarmerProfile(farmerGhfaId);
      if (!profile?.farmer.dbId) throw new Error(`Farmer not found: ${normalizeGhfaId(farmerGhfaId)}`);
      return profile.farmer.dbId;
    }
    const mine = await this.getMyProfile();
    if (!mine?.farmer.dbId) throw new Error('Register your profile before adding a farm.');
    return mine.farmer.dbId;
  }

  /** Adds a farm to the signed-in farmer, or to the named farmer when an admin calls this. */
  async addFarm(input: FarmInput, farmerGhfaId?: string): Promise<string> {
    return saveFarm(await this.ownerDbId(farmerGhfaId), { ...input, id: undefined });
  }

  /** Changes a farm's details. Its rating stays as it was until the team reviews the farm again. */
  async updateFarm(input: FarmInput & { id: string }): Promise<void> {
    // An update does not need the owner: the database decides who may change the farm.
    await saveFarm('', input);
  }

  async deleteFarm(farmId: string): Promise<void> {
    await repoDeleteFarm(farmId);
  }

  // ── reads ─────────────────────────────────────────────────────────────────
  private async context(): Promise<{
    repayments: Record<string, RepaymentSummary>;
    overalls: Record<string, OverallRating>;
  }> {
    const [repayments, overalls] = await Promise.all([loadRepaymentSummaries(), loadOverallRatings()]);
    return { repayments, overalls };
  }

  async getAllFarmers(): Promise<FarmerIntelligenceProfile[]> {
    const [parts, ctx] = await Promise.all([loadAllFarmers(), this.context()]);
    return parts.map((p) => toProfile(p, ctx.repayments, ctx.overalls));
  }

  async getFarmerProfile(farmerId: string): Promise<FarmerIntelligenceProfile | undefined> {
    const num = extractGhfaNumber(farmerId);
    if (num === null) return undefined;
    const [parts, ctx] = await Promise.all([loadFarmerByGhfaNumber(num), this.context()]);
    return parts ? toProfile(parts, ctx.repayments, ctx.overalls) : undefined;
  }

  /** The signed-in farmer's own profile, or undefined if they have not registered yet. */
  async getMyProfile(): Promise<FarmerIntelligenceProfile | undefined> {
    const session = await getSessionInfo();
    if (!session) return undefined;
    const [parts, ctx] = await Promise.all([loadMyFarmer(session.userId), this.context()]);
    return parts ? toProfile(parts, ctx.repayments, ctx.overalls) : undefined;
  }

  /** Every farm of every farmer, for the team's rating and mapping tools. */
  async getAllFarms(): Promise<FarmProfile[]> {
    const farmers = await this.getAllFarmers();
    return farmers.flatMap((p) => p.farms);
  }

  async getFarmProfile(farmId: string): Promise<FarmProfile | undefined> {
    return (await this.getAllFarms()).find((f) => f.farmId === farmId);
  }

  // ── the rating ────────────────────────────────────────────────────────────
  /**
   * Combines the farmer's own answers, the team's evidence for this farm (soil test, satellite
   * observation, extension review) and the farmer's supply and repayment record into a score
   * from 0 to 100 and a Low / Medium / High band.
   *
   * Repayment feedback: once a farmer has at least one resolved supply (repaid in full or
   * defaulted), the share repaid moves the score by up to +/-10 points and is stored as the
   * `repaymentRecord` factor. The same record applies to every one of their farms.
   *
   * `farmer` is the person merged with ONE farm (FarmProfile.farmer).
   */
  calculateCombinedAssessmentPreview(
    farmer: Farmer,
    augmentation: AdminAugmentationData,
    repayment?: RepaymentSummary
  ): SupplierRiskAssessment {
    const primaryCrop = farmer.extendedData?.primaryCrop || 'Maize';
    const tenureRaw = farmer.extendedData?.landTenure || 'owned';
    const tenureType: RawFarmParameters['tenureType'] =
      tenureRaw === 'owned' ? 'owner' : tenureRaw === 'lease' ? 'lease' : 'abunu';

    // NOT YET COLLECTED by the app and fixed to neutral values: labour source, temperature
    // trend, distance to market. accessToInsurance is approximated by the farmer's savings.
    const riskParameters: RawFarmParameters = {
      farmerId: farmer.id,
      experience: farmer.farmingExperience || 5,
      age: farmer.age || 35,
      vslaMembership:
        farmer.extendedData?.socialFinancial.vslaMember ||
        farmer.extendedData?.socialFinancial.cooperativeMember ||
        false,
      fboMembership: farmer.extendedData?.socialFinancial.cooperativeMember ? 'active' : 'none',
      accessToInsurance: farmer.extendedData?.socialFinancial.hasSavings || false,
      farmSize: farmer.farmSize || 2,
      cropType: primaryCrop,
      tenureType,
      mechanizationAccess: farmer.mechanisationAccess,
      laborSource: 'family',
      gpsCoordinates: {
        latitude: farmer.location.latitude || 6.6885,
        longitude: farmer.location.longitude || -1.6244,
      },
      agroEcologicalZone: farmer.location.agroEcologicalZone || 'Forest Zone',
      rainfallPattern: augmentation.earthObservation.rainfallPattern,
      temperatureTrend: 'stable',
      soilType: augmentation.soilScience.soilTexture,
      soilDepth: augmentation.soilScience.soilDepth,
      ndviTrend: augmentation.earthObservation.ndviScore,
      vhiDroughtStatus: augmentation.earthObservation.vhiDroughtStatus,
      distanceToPavedRoad: farmer.extendedData?.infrastructure.roadAccess ? 3 : 12,
      roadQuality: farmer.extendedData?.infrastructure.roadAccess ? 'good' : 'poor',
      distanceToMarket: 8,
      storageType: farmer.extendedData?.infrastructure.storageFacilities ? 'hermetic_pics' : 'basic',
      inputSource: farmer.extendedData?.inputAccess.subsidies ? 'pfj_subsidy' : 'cash_purchase',
      fertilizerTimingReliability: farmer.extendedData?.inputAccess.fertilizer ?? true,
      pestControlCapacity: augmentation.demoPlotData.pestControlCapacity,
    };

    const engineResult = riskAssessmentEngine.runRiskAssessment(riskParameters);

    const benchmark = augmentation.demoPlotData.benchmarkYield || 1;
    const performanceRatio = augmentation.demoPlotData.farmerExpectedYield / benchmark;

    const soilBonus = (augmentation.soilScience.soilFertilityScore - 60) * 0.15;
    const demoRatioBonus = (performanceRatio - 1.0) * 15;

    const resolved = repayment ? repayment.repaid + repayment.defaulted : 0;
    const repaymentRate = resolved > 0 ? repayment!.repaid / resolved : undefined;
    const repaymentAdjustment = repaymentRate === undefined ? 0 : (repaymentRate - 0.5) * 20;

    const adjustedScore = Math.round(
      Math.max(10, Math.min(98, engineResult.finalRiskScore + soilBonus + demoRatioBonus + repaymentAdjustment))
    );

    const factors: SupplierRiskAssessment['factors'] = {
      soilFertility: Math.min(1, Math.max(0.1, augmentation.soilScience.soilFertilityScore / 100)),
      ndviHealth: Math.min(1, Math.max(0.1, augmentation.earthObservation.ndviScore)),
      climateRisk:
        augmentation.earthObservation.droughtRisk === 'low'
          ? 0.9
          : augmentation.earthObservation.droughtRisk === 'medium'
          ? 0.65
          : 0.35,
      pestHistory:
        augmentation.demoPlotData.pestControlCapacity === 'high'
          ? 0.9
          : augmentation.demoPlotData.pestControlCapacity === 'medium'
          ? 0.75
          : 0.45,
      marketAccess: farmer.extendedData?.infrastructure.roadAccess ? 0.85 : 0.55,
      infrastructure:
        (farmer.irrigationAccess ? 0.45 : 0.2) +
        (farmer.extendedData?.infrastructure.storageFacilities ? 0.45 : 0.25),
      landTenure: tenureRaw === 'owned' ? 1.0 : tenureRaw === 'lease' ? 0.75 : 0.5,
      farmerPerformance: Math.min(1, Math.max(0.2, augmentation.demoPlotData.extensionComplianceScore / 100)),
      demoPlotComparison: Math.min(1, Math.max(0.2, performanceRatio)),
    };
    if (repaymentRate !== undefined) factors.repaymentRecord = repaymentRate;

    const recommendedCreditLimit = Math.round(
      farmer.farmSize * 2800 * (adjustedScore / 100) * Math.max(0.8, performanceRatio)
    );

    const recommendations = [
      ...engineResult.recommendations,
      augmentation.soilScience.fertilizerRecommendation
        ? `Soil Science Directive: ${augmentation.soilScience.fertilizerRecommendation}`
        : `Maintain balanced NPK fertilization aligned with pH ${augmentation.soilScience.pH}.`,
      augmentation.demoPlotData.fieldNotes
        ? `Extension Field Note: ${augmentation.demoPlotData.fieldNotes}`
        : `Target Demo Plot benchmark of ${augmentation.demoPlotData.benchmarkYield} MT/ha.`,
    ];
    if (repayment && repayment.defaulted > 0) {
      recommendations.push(
        `Repayment record: ${repayment.defaulted} of ${resolved} resolved supplies defaulted. Settling these is the fastest way to improve this rating.`
      );
    } else if (repaymentRate === 1 && resolved > 0) {
      recommendations.push(`Repayment record: all ${resolved} resolved supplies repaid in full. This is lifting the rating.`);
    }

    return {
      score: adjustedScore,
      riskLevel: bandForScore(adjustedScore),
      defaultProbability: estimateDefaultProbability(adjustedScore, factors.farmerPerformance),
      profitCapacity: Math.round(recommendedCreditLimit * 1.65),
      recommendedCreditLimit,
      recommendedRepaymentPeriod: engineResult.creditRecommendation.repaymentPeriod || 12,
      recommendations,
      factors,
      modelVersion: RATING_MODEL_VERSION,
      farmSizeHa: farmer.farmSize,
      created_at: new Date().toISOString(),
    };
  }

  /**
   * Saves the evidence for ONE farm (soil test, satellite observation, extension review) and
   * issues a new rating for it. All of it is written in one database transaction.
   */
  async saveAdminAugmentation(
    farmId: string,
    augmentation: AdminAugmentationData,
    manualRiskOverrides?: Partial<SupplierRiskAssessment>
  ): Promise<{ farm: FarmProfile; assessment: SupplierRiskAssessment }> {
    const farm = await this.requireFarm(farmId);
    const { repayments } = await this.context();
    const repayment = farm.farmer.dbId ? repayments[farm.farmer.dbId] : undefined;

    const calculated = this.calculateCombinedAssessmentPreview(farm.farmer, augmentation, repayment);
    const assessment: SupplierRiskAssessment = {
      ...calculated,
      ...manualRiskOverrides,
      riskLevel: bandForScore(manualRiskOverrides?.score ?? calculated.score),
    };

    const today = new Date().toISOString().split('T')[0];
    const { earthObservation: eo, soilScience: soil, demoPlotData: dp } = augmentation;
    await saveRating(farmId, {
      season: currentSeason(),
      soilTest: {
        testedOn: soil.labReportDate || today,
        source: 'manual',
        ph: soil.pH,
        nitrogen: soil.nitrogen,
        phosphorus: soil.phosphorus,
        potassium: soil.potassium,
        organicMatter: soil.organicMatter,
        moisture: soil.moisture,
        texture: soil.soilTexture,
        depth: soil.soilDepth,
        fertilityScore: soil.soilFertilityScore,
        fertilizerRecommendation: soil.fertilizerRecommendation || null,
        cropSuitability: [
          { crop: farm.farmer.extendedData?.primaryCrop || 'Maize', score: soil.soilFertilityScore },
        ],
        // Indicative plan scaled to farm size; replace with the lab's plan when available.
        fertilizerPlan: [
          {
            product: soil.fertilizerRecommendation || 'NPK 15-15-15 + Urea',
            quantity: Math.round(farm.farmer.farmSize * 4),
            timing: 'Split application at planting and 4 weeks after emergence',
            cost: Math.round(farm.farmer.farmSize * 1200),
          },
        ],
      },
      observation: {
        observedOn: eo.observationDate || today,
        ndvi: eo.ndviScore,
        vhiDroughtStatus: eo.vhiDroughtStatus,
        soilMoistureIndex: eo.soilMoistureIndex,
        rainfallPattern: eo.rainfallPattern,
        annualRainfallMm: eo.annualRainfallMm,
        droughtRisk: eo.droughtRisk,
        floodRisk: eo.floodRisk,
        imagerySource: eo.imagerySource || null,
      },
      review: {
        reviewedOn: today,
        expectedYieldTHa: dp.farmerExpectedYield,
        benchmarkYieldTHa: dp.benchmarkYield,
        extensionComplianceScore: dp.extensionComplianceScore,
        pestControlCapacity: dp.pestControlCapacity,
        fieldNotes: dp.fieldNotes,
        extensionOfficer: dp.extensionOfficer,
      },
      assessment,
    });

    return { farm: await this.requireFarm(farmId), assessment };
  }

  /**
   * Re-issues the rating of every farm of a farmer that already has evidence on file, picking
   * up new supply and repayment history. A farm with no evidence is skipped, never guessed at.
   */
  async runRiskAssessment(farmerId: string): Promise<{ rated: number; skipped: number }> {
    const profile = await this.getFarmerProfile(farmerId);
    if (!profile?.farmer.dbId) throw new Error(`Farmer not found: ${normalizeGhfaId(farmerId)}`);
    const { repayments } = await this.context();
    const repayment = repayments[profile.farmer.dbId];

    let rated = 0;
    let skipped = 0;
    for (const farm of profile.farms) {
      const aug = farm.farmer.extendedData?.adminAugmentation;
      if (!aug) {
        skipped += 1;
        continue;
      }
      const assessment = this.calculateCombinedAssessmentPreview(farm.farmer, aug, repayment);
      await saveRating(farm.farmId, { season: currentSeason(), assessment });
      rated += 1;
    }
    if (rated === 0) {
      throw new Error(
        'None of this farmer\'s farms can be rated yet: each needs a soil test, a satellite observation and an extension review first.'
      );
    }
    return { rated, skipped };
  }

  private async requireFarm(farmId: string): Promise<FarmProfile> {
    const farm = await this.getFarmProfile(farmId);
    if (!farm || !farm.farmer.dbId) throw new Error('Farm not found.');
    return farm;
  }

  async refreshRiskBands(): Promise<void> {
    await loadRiskBands();
  }

  // ── demo plot benchmarks ──────────────────────────────────────────────────
  async addDemoPlot(plot: DemoPlot): Promise<void> {
    await repoAddDemoPlot(plot);
  }

  async getDemoPlots(): Promise<DemoPlot[]> {
    return listDemoPlots();
  }
}

export const centralIntelligence = new CentralIntelligenceService();
