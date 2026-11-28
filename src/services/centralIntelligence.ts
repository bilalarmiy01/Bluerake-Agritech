// Central Intelligence Service: registration, evidence, and the supplier risk rating.
//
// Flow: Farmer registers (GHFA id assigned by the database) -> BlueRake admin adds
// soil, satellite and extension evidence -> a Low / Medium / High rating is issued
// -> input suppliers browse and supply -> supply and repayment feed the next rating.
//
// Persistence is Supabase only (see farmRepository.ts). There is no local copy,
// so there is exactly one record of every farmer and rating.

import type {
  AdminAugmentationData,
  DemoPlot,
  Farmer,
  FarmSenseSoilData,
  SupplierRiskAssessment,
} from '../types';
import { riskAssessmentEngine, type RawFarmParameters } from './riskAssessmentEngine';
import {
  addBaselineSoilTest,
  addDemoPlot as repoAddDemoPlot,
  listDemoPlots,
  loadAllFarmers,
  loadFarmerByGhfaNumber,
  loadMyFarmer,
  loadRepaymentSummaries,
  loadRiskBands,
  saveFarmer,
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
  farmer: Farmer;
  farmSenseData?: FarmSenseSoilData;
  /** Present only once an extension review exists. */
  demoPlotComparison?: {
    farmerYield: number;
    benchmarkYield: number;
    performanceRatio: number;
  };
  riskAssessment?: SupplierRiskAssessment;
  supplyHistory: SupplyHistory;
  /** Present only once a satellite observation exists. */
  weatherRisk?: {
    droughtRisk: 'low' | 'medium' | 'high';
    floodRisk: 'low' | 'medium' | 'high';
  };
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

function toProfile(parts: FarmerParts, repayments: Record<string, RepaymentSummary>): FarmerIntelligenceProfile {
  const { farmer, soil, assessment } = parts;
  const aug = farmer.extendedData?.adminAugmentation;
  return {
    farmer,
    farmSenseData: soil,
    demoPlotComparison: aug
      ? {
          farmerYield: aug.demoPlotData.farmerExpectedYield,
          benchmarkYield: aug.demoPlotData.benchmarkYield,
          performanceRatio: aug.demoPlotData.performanceRatio,
        }
      : undefined,
    riskAssessment: assessment,
    supplyHistory: toSupplyHistory(farmer.dbId ? repayments[farmer.dbId] : undefined),
    weatherRisk: aug
      ? { droughtRisk: aug.earthObservation.droughtRisk, floodRisk: aug.earthObservation.floodRisk }
      : undefined,
  };
}

class CentralIntelligenceService {
  private async repayments(): Promise<Record<string, RepaymentSummary>> {
    return loadRepaymentSummaries();
  }

  // ── registration ──────────────────────────────────────────────────────────
  /**
   * Registers a farmer. The GHFA id is assigned by the database (an identity
   * column), so two simultaneous registrations can never receive the same id.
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
          previousCrops: {
            cocoa: false, maize: false, rice: false, cassava: false,
            yam: false, plantain: false, groundnuts: false, oilPalm: false,
          },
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

    const saved = await saveFarmer(draft, {
      selfUserId: session.role === 'farmer' ? session.userId : null,
    });
    // Only record a baseline soil test when the person actually gave soil answers.
    if (input.extendedData?.soilData) {
      await addBaselineSoilTest(saved.farmId, draft);
    }
    const created = await loadFarmerByGhfaNumber(saved.ghfaNumber);
    if (!created) throw new Error('Registered, but the new record could not be read back.');
    return created.farmer;
  }

  async updateFarmerData(farmerId: string, updates: Partial<Farmer>): Promise<void> {
    const profile = await this.getFarmerProfile(farmerId);
    if (!profile) throw new Error(`Farmer not found: ${normalizeGhfaId(farmerId)}`);
    await saveFarmer({ ...profile.farmer, ...updates, id: profile.farmer.id, dbId: profile.farmer.dbId });
  }

  // ── reads ─────────────────────────────────────────────────────────────────
  async getAllFarmers(): Promise<FarmerIntelligenceProfile[]> {
    const [parts, repayments] = await Promise.all([loadAllFarmers(), this.repayments()]);
    return parts.map((p) => toProfile(p, repayments));
  }

  async getFarmerProfile(farmerId: string): Promise<FarmerIntelligenceProfile | undefined> {
    const num = extractGhfaNumber(farmerId);
    if (num === null) return undefined;
    const [parts, repayments] = await Promise.all([loadFarmerByGhfaNumber(num), this.repayments()]);
    return parts ? toProfile(parts, repayments) : undefined;
  }

  /** The signed-in farmer's own profile, or undefined if they have not registered yet. */
  async getMyProfile(): Promise<FarmerIntelligenceProfile | undefined> {
    const session = await getSessionInfo();
    if (!session) return undefined;
    const [parts, repayments] = await Promise.all([loadMyFarmer(session.userId), this.repayments()]);
    return parts ? toProfile(parts, repayments) : undefined;
  }

  // ── the rating ────────────────────────────────────────────────────────────
  /**
   * Combines the farmer's own answers, the admin's evidence and (when it exists)
   * the supply and repayment record into a score and a Low / Medium / High band.
   *
   * Repayment feedback: once a farmer has at least one resolved supply
   * (repaid in full or defaulted), the share repaid moves the score by up to
   * +/-10 points and is stored as the `repaymentRecord` factor.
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

    // NOT YET COLLECTED by the app and fixed to neutral values: labour source,
    // temperature trend, distance to market. accessToInsurance is approximated by
    // the farmer's savings. Capture these at registration to remove the guesses.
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
      created_at: new Date().toISOString(),
    };
  }

  /**
   * Saves the admin's evidence (soil test, satellite observation, extension review)
   * and issues a new rating. All of it is written in one database transaction.
   */
  async saveAdminAugmentation(
    farmerId: string,
    augmentation: AdminAugmentationData,
    manualRiskOverrides?: Partial<SupplierRiskAssessment>
  ): Promise<{ profile: FarmerIntelligenceProfile; assessment: SupplierRiskAssessment }> {
    const profile = await this.requireProfile(farmerId);
    const farmer = profile.farmer;
    const repayment = profile.farmer.dbId ? (await this.repayments())[profile.farmer.dbId] : undefined;

    const calculated = this.calculateCombinedAssessmentPreview(farmer, augmentation, repayment);
    const assessment: SupplierRiskAssessment = {
      ...calculated,
      ...manualRiskOverrides,
      riskLevel: bandForScore(manualRiskOverrides?.score ?? calculated.score),
    };

    const today = new Date().toISOString().split('T')[0];
    const { earthObservation: eo, soilScience: soil, demoPlotData: dp } = augmentation;
    await saveRating(farmer.dbId!, {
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
          { crop: farmer.extendedData?.primaryCrop || 'Maize', score: soil.soilFertilityScore },
        ],
        // Indicative plan scaled to farm size; replace with the lab's plan when available.
        fertilizerPlan: [
          {
            product: soil.fertilizerRecommendation || 'NPK 15-15-15 + Urea',
            quantity: Math.round(farmer.farmSize * 4),
            timing: 'Split application at planting and 4 weeks after emergence',
            cost: Math.round(farmer.farmSize * 1200),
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

    return { profile: await this.requireProfile(farmerId), assessment };
  }

  /**
   * Re-issues the rating from the evidence already on file, picking up any new
   * supply and repayment history. Refuses to guess when evidence is missing.
   */
  async runRiskAssessment(farmerId: string): Promise<SupplierRiskAssessment> {
    const profile = await this.requireProfile(farmerId);
    const aug = profile.farmer.extendedData?.adminAugmentation;
    if (!aug) {
      throw new Error(
        'This farmer cannot be rated yet: add a soil test, a satellite observation and an extension review first.'
      );
    }
    const repayment = profile.farmer.dbId ? (await this.repayments())[profile.farmer.dbId] : undefined;
    const assessment = this.calculateCombinedAssessmentPreview(profile.farmer, aug, repayment);
    await saveRating(profile.farmer.dbId!, { season: currentSeason(), assessment });
    return assessment;
  }

  private async requireProfile(farmerId: string): Promise<FarmerIntelligenceProfile> {
    const profile = await this.getFarmerProfile(farmerId);
    if (!profile || !profile.farmer.dbId) {
      throw new Error(`Farmer not found: ${normalizeGhfaId(farmerId)}`);
    }
    return profile;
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
