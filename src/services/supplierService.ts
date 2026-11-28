// Everything a supplier, a farmer (about supplies) or an admin (about suppliers)
// does with supplies, repayments and supplier accounts. Row access is enforced
// by the database; these functions only shape the data for the screens.

import { supabase } from '../lib/supabase';
import type { RiskBand } from '../types';
import { formatGhfa } from './ghfa';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

function fail(context: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${context}: ${error.message}`);
}

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

// ── types ───────────────────────────────────────────────────────────────────
export type RepaymentStatus = 'pending' | 'partial' | 'complete' | 'defaulted';
export type SupplyState = 'offered' | 'accepted' | 'declined' | 'delivered' | 'cancelled';

export interface DirectoryEntry {
  farmerId: string;
  ghfaId: string;
  fullName: string;
  gender: string;
  experienceYears: number;
  /** Total across all of the farmer's farms. */
  sizeHa: number;
  /** Main crops across the farms, e.g. "Maize, Rice". */
  primaryCrop: string;
  farmsCount: number;
  /** How many of those farms have been rated. The overall rating uses only these. */
  ratedFarms: number;
  /** Location of the farmer's largest farm. */
  district: string;
  region: string;
  agroZone: string;
  score: number;
  riskBand: RiskBand;
  assessedAt: string;
  recommendedCreditLimit: number;
  repaymentPeriodMonths: number;
  suppliesDelivered: number;
  suppliesRepaid: number;
  suppliesDefaulted: number;
  outstandingGhs: number;
}

export interface SupplyItem {
  product: string;
  unit: string;
  quantity: number;
  unitPriceGhs: number;
}

export interface SupplyRecord {
  supplyId: string;
  state: SupplyState;
  offeredOn: string;
  deliveredOn: string | null;
  dueOn: string | null;
  note: string | null;
  totalDueGhs: number;
  totalPaidGhs: number;
  balanceGhs: number;
  repaymentStatus: RepaymentStatus | null;
  items: SupplyItem[];
}

export interface SupplierSupply extends SupplyRecord {
  farmerId: string;
  farmerGhfaId: string;
  farmerName: string;
}

export type ReliabilityBand = 'Reliable' | 'Fair' | 'Poor' | 'New';

/** How well a supplier delivers once a farmer has said yes. Calculated by the database, never typed in. */
export interface SupplierReliability {
  supplierId: string;
  band: ReliabilityBand;
  /** Orders a farmer accepted. */
  acceptedCount: number;
  deliveredCount: number;
  /** Orders the supplier withdrew after the farmer had accepted. */
  withdrawnCount: number;
  /** Share of deliveries made within 14 days of acceptance, or null when there is nothing to measure yet. */
  onTimePct: number | null;
}

export interface FarmerSupplyOffer extends SupplyRecord {
  supplierName: string;
  supplierReliability: ReliabilityBand;
  supplierDeliveredCount: number;
}

export interface ProfileViewer {
  id: string;
  supplierName: string;
  action: 'viewed' | 'report_downloaded';
  occurredAt: string;
}

export interface InputProduct {
  id: number;
  name: string;
  category: string;
  unit: string;
}

export interface SupplierAccount {
  id: string;
  name: string;
  contactEmail: string | null;
  contactPhone: string | null;
  approved: boolean;
  createdAt: string;
  reliability?: SupplierReliability;
}

export interface ReportRating {
  score: number;
  riskBand: RiskBand;
  assessedAt: string;
  recommendedCreditLimitGhs: number;
  profitCapacityGhs: number;
  repaymentPeriodMonths: number;
}

export interface ReportFarm {
  id: string;
  name: string;
  sizeHa: number;
  landTenure: string;
  primaryCrop: string | null;
  district: string | null;
  region: string | null;
  agroZone: string | null;
  community: string | null;
  latitude: number | null;
  longitude: number | null;
  irrigation: boolean;
  mechanisation: boolean;
  cropRotation: boolean;
  roadAccess: boolean;
  storage: boolean;
  qualitySeeds: boolean;
  fertilizerAccess: boolean;
  tools: boolean;
  subsidies: boolean;
  previousCrops: string[];
  boundary: { type: 'Polygon'; coordinates: number[][][] } | null;
  soilTest: Row | null;
  satellite: Row | null;
  review: {
    reviewedOn: string;
    expectedYieldTHa: number;
    benchmarkYieldTHa: number;
    performanceRatio: number;
    extensionComplianceScore: number;
    pestControlCapacity: string;
    fieldNotes: string | null;
    extensionOfficer: string | null;
  } | null;
  /** This farm's own rating, or null if the farm has not been rated yet. */
  rating:
    | (ReportRating & {
        modelVersion: string;
        factors: Record<string, number>;
        recommendations: string[];
      })
    | null;
}

/** Shape returned by the supplier_farm_report database function. */
export interface FarmReport {
  generatedAt: string;
  farmer: {
    id: string;
    ghfaNumber: number;
    fullName: string;
    gender: string;
    birthYear: number | null;
    education: string;
    farmingExperienceYears: number;
    language: string;
    vslaMember: boolean;
    offFarmIncome: boolean;
    hasSavings: boolean;
    familySupport: boolean;
    /** Only present after the farmer has accepted a supply from you. */
    contact: { phone: string; email: string | null } | null;
    cooperatives: string[];
  };
  /** The overall rating: rated farms averaged by size, credit limits added up. */
  rating: ReportRating & { farmsRated: number; farmsTotal: number };
  /** Every farm, largest first. */
  farms: ReportFarm[];
  repaymentRecord: {
    suppliesDelivered: number;
    suppliesRepaid: number;
    suppliesDefaulted: number;
    totalSuppliedGhs: number;
    outstandingGhs: number;
  };
}

// ── mapping ─────────────────────────────────────────────────────────────────
function toSupply(r: Row): SupplyRecord {
  return {
    supplyId: r.supply_id,
    state: r.state,
    offeredOn: r.offered_on,
    deliveredOn: r.delivered_on ?? null,
    dueOn: r.due_on ?? null,
    note: r.note ?? null,
    totalDueGhs: num(r.total_due_ghs),
    totalPaidGhs: num(r.total_paid_ghs),
    balanceGhs: num(r.balance_ghs),
    repaymentStatus: r.repayment_status ?? null,
    items: (r.items ?? []) as SupplyItem[],
  };
}

// ── supplier: find farmers ──────────────────────────────────────────────────
export async function listDirectory(): Promise<DirectoryEntry[]> {
  const { data, error } = await supabase
    .from('supplier_farmer_directory')
    .select('*')
    .order('score', { ascending: false });
  fail('Loading farmers', error);
  return (data ?? []).map((r: Row) => ({
    farmerId: r.farmer_id,
    ghfaId: formatGhfa(r.ghfa_number),
    fullName: r.full_name,
    gender: r.gender,
    experienceYears: num(r.farming_experience_years),
    sizeHa: num(r.size_ha),
    primaryCrop: r.primary_crop ?? '',
    farmsCount: num(r.farms_count) || 1,
    ratedFarms: num(r.rated_farms) || 1,
    district: r.district && r.district !== 'Unspecified' ? r.district : '',
    region: r.region ?? '',
    agroZone: r.agro_zone ?? '',
    score: num(r.score),
    riskBand: r.risk_band,
    assessedAt: r.assessed_at,
    recommendedCreditLimit: num(r.recommended_credit_limit_ghs),
    repaymentPeriodMonths: num(r.repayment_period_months),
    suppliesDelivered: num(r.supplies_delivered),
    suppliesRepaid: num(r.supplies_repaid),
    suppliesDefaulted: num(r.supplies_defaulted),
    outstandingGhs: num(r.outstanding_ghs),
  }));
}

/** Opens a farmer's full report. The farmer can see that you looked. */
export async function getFarmReport(
  farmerId: string,
  action: 'viewed' | 'report_downloaded' = 'viewed'
): Promise<FarmReport> {
  const { data, error } = await supabase.rpc('supplier_farm_report', {
    p_farmer_id: farmerId,
    p_action: action,
  });
  fail('Opening report', error);
  return data as FarmReport;
}

// ── supplier: offers, deliveries, repayments ────────────────────────────────
export async function listProducts(): Promise<InputProduct[]> {
  const { data, error } = await supabase
    .from('input_products')
    .select('id, name, category, unit')
    .order('category')
    .order('name');
  fail('Loading products', error);
  return (data ?? []) as InputProduct[];
}

export async function createOffer(input: {
  farmerId: string;
  dueOn: string;
  note?: string;
  items: { productId: number; quantity: number; unitPriceGhs: number }[];
}): Promise<string> {
  const { data, error } = await supabase.rpc('create_supply_offer', {
    p_farmer_id: input.farmerId,
    p_due_on: input.dueOn || null,
    p_note: input.note ?? null,
    p_items: input.items,
  });
  fail('Sending offer', error);
  return data as string;
}

export async function listMySupplies(): Promise<SupplierSupply[]> {
  const { data, error } = await supabase
    .from('supplier_supply_list')
    .select('*')
    .order('offered_on', { ascending: false });
  fail('Loading supplies', error);
  return (data ?? []).map((r: Row) => ({
    ...toSupply(r),
    farmerId: r.farmer_id,
    farmerGhfaId: formatGhfa(r.ghfa_number),
    farmerName: r.farmer_name,
  }));
}

export async function markDelivered(supplyId: string, dueOn: string): Promise<void> {
  const { error } = await supabase
    .from('supplies')
    .update({ state: 'delivered', delivered_on: new Date().toISOString().split('T')[0], due_on: dueOn })
    .eq('id', supplyId);
  fail('Marking delivered', error);
}

export async function cancelOffer(supplyId: string): Promise<void> {
  const { error } = await supabase.from('supplies').update({ state: 'cancelled' }).eq('id', supplyId);
  fail('Cancelling offer', error);
}

export async function recordRepayment(supplyId: string, amountGhs: number, paidOn: string): Promise<void> {
  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase.from('repayments').insert({
    supply_id: supplyId,
    amount_ghs: amountGhs,
    paid_on: paidOn,
    recorded_by: auth.user?.id ?? null,
  });
  fail('Recording repayment', error);
}

// ── farmer: my offers, who looked, answering ────────────────────────────────
export async function listMyOffers(): Promise<FarmerSupplyOffer[]> {
  const { data, error } = await supabase
    .from('farmer_supply_offers')
    .select('*')
    .order('offered_on', { ascending: false });
  fail('Loading your offers', error);
  return (data ?? []).map((r: Row) => ({
    ...toSupply(r),
    supplierName: r.supplier_name,
    supplierReliability: (r.supplier_reliability ?? 'New') as ReliabilityBand,
    supplierDeliveredCount: num(r.supplier_delivered_count),
  }));
}

export async function respondToOffer(supplyId: string, accept: boolean): Promise<void> {
  const { error } = await supabase.rpc('respond_to_supply', { p_supply_id: supplyId, p_accept: accept });
  fail('Answering offer', error);
}

export async function listMyViewers(): Promise<ProfileViewer[]> {
  const { data, error } = await supabase
    .from('farmer_viewers')
    .select('*')
    .order('occurred_at', { ascending: false })
    .limit(50);
  fail('Loading viewers', error);
  return (data ?? []).map((r: Row) => ({
    id: r.id,
    supplierName: r.supplier_name,
    action: r.action,
    occurredAt: r.occurred_at,
  }));
}

// ── reliability ─────────────────────────────────────────────────────────────
function toReliability(r: Row): SupplierReliability {
  const timed = num(r.timed_count);
  return {
    supplierId: r.supplier_id,
    band: r.band,
    acceptedCount: num(r.accepted_count),
    deliveredCount: num(r.delivered_count),
    withdrawnCount: num(r.withdrawn_after_accept_count),
    onTimePct: timed > 0 ? Math.round((num(r.on_time_count) / timed) * 100) : null,
  };
}

/** The supplier sees their own row; the team sees every supplier's. */
export async function listReliability(): Promise<Record<string, SupplierReliability>> {
  const { data, error } = await supabase.from('supplier_reliability').select('*');
  fail('Loading delivery records', error);
  return Object.fromEntries((data ?? []).map((r: Row) => [r.supplier_id, toReliability(r)]));
}

// ── admin: supplier accounts ────────────────────────────────────────────────
export async function listSupplierAccounts(): Promise<SupplierAccount[]> {
  const { data, error } = await supabase
    .from('suppliers')
    .select('id, name, contact_email, contact_phone, approved, created_at')
    .order('created_at', { ascending: false });
  fail('Loading suppliers', error);
  const reliability = await listReliability();
  return (data ?? []).map((r: Row) => ({
    id: r.id,
    name: r.name,
    contactEmail: r.contact_email,
    contactPhone: r.contact_phone,
    approved: Boolean(r.approved),
    createdAt: r.created_at,
    reliability: reliability[r.id],
  }));
}

export async function setSupplierApproved(supplierId: string, approved: boolean): Promise<void> {
  const { error } = await supabase.from('suppliers').update({ approved }).eq('id', supplierId);
  fail('Updating supplier', error);
}

/** The signed-in supplier's own account (name, approval state), if they are a supplier. */
export async function getMySupplierAccount(): Promise<SupplierAccount | null> {
  const { data, error } = await supabase
    .from('suppliers')
    .select('id, name, contact_email, contact_phone, approved, created_at')
    .maybeSingle();
  fail('Loading your account', error);
  if (!data) return null;
  const reliability = await listReliability();
  return {
    id: data.id,
    name: data.name,
    contactEmail: data.contact_email,
    contactPhone: data.contact_phone,
    approved: Boolean(data.approved),
    createdAt: data.created_at,
    reliability: reliability[data.id],
  };
}
