import type { RiskBand } from '../types';

// ── Rating bands ────────────────────────────────────────────────────────────
// Mirrors the risk_bands table (a score belongs to the band with the highest
// min_score <= score). The database is the source of truth; loadRiskBands()
// refreshes these defaults so a change there needs no code change here.
export interface RiskBandRule {
  name: RiskBand;
  minScore: number;
}

const DEFAULT_BANDS: RiskBandRule[] = [
  { name: 'Low', minScore: 70 },
  { name: 'Medium', minScore: 50 },
  { name: 'High', minScore: 0 },
];

let bands: RiskBandRule[] = DEFAULT_BANDS;

export function setRiskBands(rules: RiskBandRule[]): void {
  if (rules.length > 0) {
    bands = [...rules].sort((a, b) => b.minScore - a.minScore);
  }
}

export function bandForScore(score: number): RiskBand {
  const rule = bands.find((b) => score >= b.minScore);
  return (rule ?? bands[bands.length - 1]).name;
}

// ── Seasons ─────────────────────────────────────────────────────────────────
export interface SeasonRef {
  name: 'Main' | 'Minor';
  year: number;
}

/** Main season runs roughly March to August; the minor season is the rest. */
export function currentSeason(now: Date = new Date()): SeasonRef {
  const month = now.getMonth() + 1;
  return { name: month >= 3 && month <= 8 ? 'Main' : 'Minor', year: now.getFullYear() };
}

export function seasonLabel(season: SeasonRef): string {
  return `${season.name} ${season.year}`;
}

// ── Crops ───────────────────────────────────────────────────────────────────
/** The registration form records previous crops as yes/no flags keyed like this. */
export const PREVIOUS_CROP_KEYS = {
  Cocoa: 'cocoa',
  Maize: 'maize',
  Rice: 'rice',
  Cassava: 'cassava',
  Yam: 'yam',
  Plantain: 'plantain',
  Groundnuts: 'groundnuts',
  'Oil Palm': 'oilPalm',
} as const;

export type PreviousCropKey = (typeof PREVIOUS_CROP_KEYS)[keyof typeof PREVIOUS_CROP_KEYS];

export function vegetationStatusFor(ndvi: number): 'excellent' | 'good' | 'moderate' | 'poor' {
  if (ndvi >= 0.65) return 'excellent';
  if (ndvi >= 0.45) return 'good';
  if (ndvi >= 0.3) return 'moderate';
  return 'poor';
}

/** Farmers pick low / medium / high fertility; the database stores a 0-100 score. */
export const FERTILITY_SCORE_BY_LEVEL = { low: 30, medium: 55, high: 80 } as const;

export function fertilityLevelFor(score: number): 'low' | 'medium' | 'high' {
  return score >= 70 ? 'high' : score >= 45 ? 'medium' : 'low';
}

/**
 * Rough default-risk estimate shown next to a score. It is NOT calibrated: it is
 * simply the inverse of the score, nudged by extension compliance. Once enough
 * supplies have resolved, replace it with a rate fitted to real repayment outcomes.
 */
export function estimateDefaultProbability(score: number, farmerPerformance = 0.8): number {
  const base = 100 - score;
  const adjustment = (1 - farmerPerformance) * 10;
  return Math.round(Math.max(4, Math.min(95, base + adjustment)) * 10) / 10;
}
