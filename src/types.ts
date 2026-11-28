export interface AdminAugmentationData {
  earthObservation: {
    ndviScore: number;
    vegetationStatus: 'excellent' | 'good' | 'moderate' | 'poor';
    vhiDroughtStatus: 'normal' | 'mild' | 'moderate' | 'severe';
    soilMoistureIndex: number;
    rainfallPattern: 'bimodal' | 'unimodal' | 'irregular';
    annualRainfallMm: number;
    droughtRisk: 'low' | 'medium' | 'high';
    floodRisk: 'low' | 'medium' | 'high';
    imagerySource: string;
    observationDate: string;
  };
  soilScience: {
    pH: number;
    nitrogen: number;
    phosphorus: number;
    potassium: number;
    organicMatter: number;
    moisture: number;
    soilTexture: 'clay' | 'sandy' | 'loamy' | 'silt' | 'peat';
    soilDepth: 'shallow' | 'medium' | 'deep';
    soilFertilityScore: number;
    fertilizerRecommendation: string;
    labReportDate: string;
  };
  demoPlotData: {
    farmerExpectedYield: number;
    benchmarkYield: number;
    performanceRatio: number;
    extensionComplianceScore: number;
    pestControlCapacity: 'high' | 'medium' | 'low';
    extensionOfficer: string;
    fieldNotes: string;
  };
  augmentedBy: string;
  augmentedAt: string;
}

export interface Farmer {
  /** Human-readable GHFA id (e.g. GHFA001), derived from farmers.ghfa_number. */
  id: string;
  /** farmers.id (uuid) once the farmer has been saved. */
  dbId?: string;
  fullName: string;
  age: number;
  gender: 'male' | 'female' | 'other';
  education: 'none' | 'primary' | 'secondary' | 'tertiary';
  farmingExperience: number;
  phone: string;
  email?: string;
  ghanaCardId: string;
  language: 'en' | 'tw' | 'ee' | 'ha' | 'da';
  photoUrl?: string;
  farmPhotoUrl?: string;
  farmSize: number;
  irrigationAccess: boolean;
  mechanisationAccess: boolean;
  location: {
    latitude: number;
    longitude: number;
    region: string;
    district: string;
    community?: string;
    agroEcologicalZone: string;
  };
  extensionScore: number;
  performanceRatio: number;
  created_at: string;
  extendedData?: {
    ghfaId?: string;
    primaryCrop?: string;
    season?: string;
    /** Derived on read: 'rated' once a rating exists. */
    registrationStatus?: 'pending_review' | 'rated';
    landTenure: 'owned' | 'lease' | 'sharecrop';
    soilData: {
      soilType: 'clay' | 'sandy' | 'loamy' | 'silt' | 'peat';
      soilFertility: 'low' | 'medium' | 'high';
      organicMatter: number;
      moisture: number;
      pH: number;
      lastUpdated: string;
    };
    cropManagement: {
      practicesCropRotation: boolean;
      previousCrops: {
        cocoa: boolean;
        maize: boolean;
        rice: boolean;
        cassava: boolean;
        yam: boolean;
        plantain: boolean;
        groundnuts: boolean;
        oilPalm: boolean;
      };
    };
    inputAccess: {
      qualitySeeds: boolean;
      fertilizer: boolean;
      tools: boolean;
      subsidies: boolean;
    };
    infrastructure: {
      roadAccess: boolean;
      irrigationSystem: boolean;
      storageFacilities: boolean;
    };
    socialFinancial: {
      cooperativeMember: boolean;
      cooperativeName: string;
      vslaMember?: boolean;
      offFarmIncome: boolean;
      hasSavings: boolean;
      familySupport: boolean;
    };
    vegetationHealth: {
      ndviScore: number;
      lastUpdated: string;
    };
    adminAugmentation?: AdminAugmentationData;
  };
}

export interface FarmSenseSoilData {
  id: string;
  farmerId: string;
  reportDate: string;
  reportType: 'pdf' | 'csv' | 'photo' | 'manual';
  reportUrl?: string;
  soilData: {
    pH: number;
    nitrogen: number;
    phosphorus: number;
    potassium: number;
    soilFertilityScore: number;
    soilTexture: 'clay' | 'sandy' | 'loamy' | 'silt' | 'peat';
    moisture: number;
    organicMatter: number;
  };
  cropSuitability: {
    crop: string;
    suitabilityScore: number;
  }[];
  fertilizerRecommendation: {
    type: string;
    quantity: number;
    applicationTiming: string;
    cost: number;
  }[];
  created_at: string;
}

export interface DemoPlot {
  id: string;
  agroEcologicalZone: string;
  cropType: string;
  variety: string;
  season: string;
  year: number;
  soilTestResults: {
    pH: number;
    nitrogen: number;
    phosphorus: number;
    potassium: number;
    soilFertilityScore: number;
  };
  fertilizerUsed: {
    type: string;
    quantity: number;
    cost: number;
  }[];
  yieldAchieved: number;
  weatherConditions: {
    rainfall: number;
    temperature: number;
    humidity: number;
  };
  productionCost: number;
  marketPrice: number;
  profit: number;
  extensionOfficer: string;
  created_at: string;
}

export type RiskBand = 'Low' | 'Medium' | 'High';

/** The rating a supplier relies on. Band is derived from score (risk_bands). */
export interface SupplierRiskAssessment {
  score: number;
  riskLevel: RiskBand;
  /** Estimated, not yet calibrated against real repayment outcomes. */
  defaultProbability: number;
  profitCapacity: number;
  /** Suggested ceiling for inputs supplied on credit (GHS). */
  recommendedCreditLimit: number;
  recommendedRepaymentPeriod: number;
  recommendations: string[];
  factors: {
    soilFertility: number;
    ndviHealth: number;
    climateRisk: number;
    pestHistory: number;
    marketAccess: number;
    infrastructure: number;
    landTenure: number;
    farmerPerformance: number;
    demoPlotComparison: number;
    /** Share of due supplies repaid; absent until the farmer has a repayment history. */
    repaymentRecord?: number;
  };
  modelVersion?: string;
  created_at: string;
}

export type Language = 'en' | 'tw' | 'ee' | 'ha' | 'da';

export interface Translations {
  [key: string]: {
    [key in Language]: string;
  };
}