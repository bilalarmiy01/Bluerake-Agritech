import React, { useCallback, useEffect, useState } from 'react';
import { Check, Clock, Copy, Eye, MapPin, Package, Pencil, Plus, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { centralIntelligence, type FarmerIntelligenceProfile } from '../../services/centralIntelligence';
import {
  listMyOffers,
  listMyViewers,
  respondToOffer,
  type FarmerSupplyOffer,
  type ProfileViewer,
} from '../../services/supplierService';
import type { FarmProfile, RiskBand, SupplierRiskAssessment } from '../../types';
import { dateText, firstName, ghs } from '../../lib/format';
import ReliabilityBadge from '../shared/ReliabilityBadge';
import FarmDialog from './FarmDialog';

/** What each band is called to the farmer. Suppliers see Low / Medium / High risk; the farmer sees readiness. */
const READINESS: Record<RiskBand, { title: string; headline: string; detail: string; panel: string }> = {
  Low: {
    title: 'Ready',
    headline: 'Your farm is ready for supplier offers.',
    detail: 'Suppliers are happy to consider you for seed, fertilizer and tools.',
    panel: 'bg-green-50 border-green-200',
  },
  Medium: {
    title: 'Nearly ready',
    headline: 'Your farm is nearly ready for supplier offers.',
    detail: 'Add a few strengths and suppliers will be keener. See where to focus below.',
    panel: 'bg-amber-50 border-amber-200',
  },
  High: {
    title: 'Building up',
    headline: 'Your farm is building up.',
    detail: 'Start with the first focus area below. Paying back on time is the quickest way to move forward.',
    panel: 'bg-sky-50 border-sky-200',
  },
};

const FACTOR_LABELS: { key: keyof SupplierRiskAssessment['factors']; label: string }[] = [
  { key: 'repaymentRecord', label: 'Repaying suppliers' },
  { key: 'soilFertility', label: 'Soil quality' },
  { key: 'ndviHealth', label: 'Crop health seen from satellite' },
  { key: 'climateRisk', label: 'Weather in your area' },
  { key: 'pestHistory', label: 'Controlling pests and disease' },
  { key: 'demoPlotComparison', label: 'Your yield compared with model farms' },
  { key: 'farmerPerformance', label: 'Following farming advice' },
  { key: 'marketAccess', label: 'Getting your crop to market' },
  { key: 'infrastructure', label: 'Water and storage on your farm' },
  { key: 'landTenure', label: 'Security of your land' },
];

// What a farmer can do about each area. Shown only under "Where to focus".
const FOCUS_TIPS: Record<keyof SupplierRiskAssessment['factors'], string> = {
  repaymentRecord: 'Pay back what you owe on time. Every supply you repay in full lifts this.',
  soilFertility: 'Follow the fertilizer advice below, and add compost or manure to build up your soil.',
  ndviHealth: 'Even, healthy crop cover raises this. Plant on time, weed early and keep pests down.',
  climateRisk: 'This depends on your area. Drought-tolerant seed, mulching and planting on time all help.',
  pestHistory: 'Check your field every week and treat pests early. Ask your field officer what to watch for.',
  demoPlotComparison: 'Follow the model-farm practices for seed, spacing and fertilizer timing to bring your yield closer.',
  farmerPerformance: "Follow your field officer's advice and keep to the planting and fertilizer dates.",
  marketAccess: 'A usable road and a regular buyer help. Selling through a farmer group can open up markets.',
  infrastructure: 'Water for your crops and a safe place to store your harvest both help.',
  landTenure: 'A written agreement or proof of ownership makes your land position stronger.',
};

const STRONG_FROM = 0.7;

// Staff-facing prefixes in the notes are rewritten as plain advice.
const plainAdvice = (text: string): string =>
  text
    .replace(/^Soil Science Directive:\s*/i, 'Soil advice: ')
    .replace(/^Extension Field Note:\s*/i, 'From your field officer: ')
    .replace(/^Repayment record:\s*/i, 'Your repayments: ');

const REPAYMENT_TEXT: Record<string, string> = {
  pending: 'Repayment due',
  partial: 'Part paid',
  complete: 'Fully repaid',
  defaulted: 'Overdue',
};

const MiniBar: React.FC<{ value: number; color: string }> = ({ value, color }) => (
  <span className="h-1.5 w-16 shrink-0 rounded-full bg-gray-200 overflow-hidden" aria-hidden>
    <span className={`block h-full rounded-full ${color}`} style={{ width: `${Math.round(value * 100)}%` }} />
  </span>
);

interface Props {
  profile: FarmerIntelligenceProfile;
  /** Called after a farm is added, changed or removed, so the page can reload. */
  onChanged: () => void;
}

const CHIP: Record<RiskBand, string> = {
  Low: 'bg-green-100 text-green-800 border-green-300',
  Medium: 'bg-amber-100 text-amber-800 border-amber-300',
  High: 'bg-sky-100 text-sky-800 border-sky-300',
};

const FarmerDashboard: React.FC<Props> = ({ profile, onChanged }) => {
  const { farmer, riskAssessment: rating } = profile;
  const [offers, setOffers] = useState<FarmerSupplyOffer[] | null>(null);
  const [viewers, setViewers] = useState<ProfileViewer[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [farmDialog, setFarmDialog] = useState<{ farm?: FarmProfile } | null>(null);

  const removeFarm = async (farm: FarmProfile) => {
    if (!window.confirm(`Remove ${farm.farmName}? You can add it again later.`)) return;
    setBusyId(farm.farmId);
    try {
      await centralIntelligence.deleteFarm(farm.farmId);
      toast.success(`${farm.farmName} is removed.`);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'We could not remove this farm.');
    } finally {
      setBusyId(null);
    }
  };

  const load = useCallback(async () => {
    try {
      const [o, v] = await Promise.all([listMyOffers(), listMyViewers()]);
      setOffers(o);
      setViewers(v);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'We could not load your offers.');
      setOffers((prev) => prev ?? []);
      setViewers((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const answer = async (offer: FarmerSupplyOffer, accept: boolean) => {
    setBusyId(offer.supplyId);
    try {
      await respondToOffer(offer.supplyId, accept);
      toast.success(accept ? `You accepted the offer from ${offer.supplierName}.` : 'Offer declined.');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'We could not record your answer.');
    } finally {
      setBusyId(null);
    }
  };

  const copyId = () => {
    void navigator.clipboard.writeText(farmer.id);
    toast.success('Your BlueRake ID is copied.');
  };

  const open = (offers ?? []).filter((o) => o.state !== 'declined' && o.state !== 'cancelled');
  const closed = (offers ?? []).filter((o) => o.state === 'declined' || o.state === 'cancelled');
  const scored = rating
    ? FACTOR_LABELS.filter((f) => rating.factors[f.key] !== undefined).map((f) => ({
        ...f,
        value: Math.max(0, Math.min(1, rating.factors[f.key] ?? 0)),
      }))
    : [];
  // Strongest first, then the weakest first: the first focus area is the best place to start.
  const adviceGroups = profile.farms
    .filter((f) => f.riskAssessment && f.riskAssessment.recommendations.length > 0)
    .map((f) => ({ farmId: f.farmId, farmName: f.farmName, notes: f.riskAssessment!.recommendations }));
  const strengths = scored.filter((f) => f.value >= STRONG_FROM).sort((a, b) => b.value - a.value);
  const focusAreas = scored.filter((f) => f.value < STRONG_FROM).sort((a, b) => a.value - b.value);

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900">Hello, {firstName(farmer.fullName)}</h1>
          <p className="text-gray-600">
            {farmer.extendedData?.primaryCrop} farm
            {farmer.location.district ? ` in ${farmer.location.district}, ` : ' in '}
            {farmer.location.region} · {farmer.farmSize} ha
          </p>
        </div>
        <button
          onClick={copyId}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-sm text-gray-700 hover:border-green-500"
          title="Quote this ID if you contact BlueRake"
        >
          Your BlueRake ID: <strong className="font-mono">{farmer.id}</strong>
          <Copy className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Rating */}
      {rating ? (
        <section className={`rounded-2xl border p-6 ${READINESS[rating.riskLevel].panel}`} aria-label="Your farm's readiness">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm text-gray-600">Your farm's readiness</p>
              <p className="mt-1 flex items-center gap-3">
                <span className="text-3xl font-bold text-gray-900">{READINESS[rating.riskLevel].title}</span>
              </p>
            </div>
            <div className="text-right">
              <p className="text-3xl font-bold text-gray-900">
                {Math.round(rating.score)}
                <span className="text-lg font-normal text-gray-500"> points</span>
              </p>
              <p className="text-xs text-gray-500">Updated {dateText(rating.created_at)}</p>
            </div>
          </div>
          <p className="mt-3 font-medium text-gray-900">{READINESS[rating.riskLevel].headline}</p>
          <p className="text-sm text-gray-700">{READINESS[rating.riskLevel].detail}</p>
          {rating.recommendedCreditLimit > 0 && (
            <p className="mt-4 text-sm text-gray-700">
              Suppliers may offer you inputs worth up to <strong>{ghs(rating.recommendedCreditLimit)}</strong>, to be
              paid back within <strong>{rating.recommendedRepaymentPeriod} months</strong>.
            </p>
          )}
          {profile.overall && profile.overall.totalFarms > 1 && (
            <p className="mt-2 text-xs text-gray-500">
              Based on {profile.overall.ratedFarms} of your {profile.overall.totalFarms} farms. Farms still waiting for
              a check are not counted yet.
            </p>
          )}
          <p className="mt-2 text-xs text-gray-500">
            Suppliers see a summary of this, called a risk band. You can always see who has looked at your profile below.
          </p>

          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <div className="rounded-xl bg-white/70 p-4">
              <h2 className="text-sm font-semibold text-gray-900 flex items-center gap-2 mb-2">
                <span className="inline-block h-2 w-2 rounded-full bg-green-500" aria-hidden /> Your strengths
              </h2>
              {strengths.length === 0 ? (
                <p className="text-sm text-gray-600">No area is strong yet. Start with the focus areas.</p>
              ) : (
                <ol className="space-y-1.5">
                  {strengths.map((f, i) => (
                    <li key={f.key} className="flex items-center gap-2 text-sm">
                      <span className="w-4 text-xs text-gray-400">{i + 1}.</span>
                      <span className="flex-1 text-gray-800">{f.label}</span>
                      <MiniBar value={f.value} color="bg-green-500" />
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="rounded-xl bg-white/70 p-4">
              <h2 className="text-sm font-semibold text-gray-900 flex items-center gap-2 mb-2">
                <span className="inline-block h-2 w-2 rounded-full bg-amber-500" aria-hidden /> Where to focus
              </h2>
              {focusAreas.length === 0 ? (
                <p className="text-sm text-gray-600">Every area is strong. Keep farming well and repay on time.</p>
              ) : (
                <ol className="space-y-2.5">
                  {focusAreas.map((f, i) => {
                    const weak = f.value < 0.45;
                    return (
                      <li key={f.key}>
                        <div className="flex items-center gap-2 text-sm">
                          <span className="w-4 text-xs text-gray-400">{i + 1}.</span>
                          <span className="flex-1 text-gray-800">
                            {f.label}
                            {i === 0 && (
                              <span className="ml-2 px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold">
                                Start here
                              </span>
                            )}
                          </span>
                          <MiniBar value={f.value} color={weak ? 'bg-orange-500' : 'bg-amber-500'} />
                        </div>
                        <p className="pl-6 text-xs text-gray-600">{FOCUS_TIPS[f.key]}</p>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            {adviceGroups.length > 0 && (
              <div className="rounded-xl bg-white/70 p-4 md:col-span-2 space-y-3">
                <h2 className="text-sm font-semibold text-gray-900">More advice for you</h2>
                {adviceGroups.map((g) => (
                  <div key={g.farmId}>
                    {profile.farms.length > 1 && <p className="text-sm font-medium text-gray-800">{g.farmName}</p>}
                    <ul className="space-y-1 text-sm text-gray-700 list-disc pl-5">
                      {g.notes.map((r, i) => (
                        <li key={i}>{plainAdvice(r)}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : (
        <section className="rounded-2xl border border-blue-200 bg-blue-50 p-6" aria-label="Your farm's readiness">
          <h2 className="text-xl font-semibold text-gray-900">We are checking your farm</h2>
          <p className="mt-2 text-gray-700">
            A BlueRake field officer will look at your farm, soil and crop health. When that is done, how ready your farm is
            appears here and suppliers can start to offer you inputs. You do not need to do anything now.
          </p>
        </section>
      )}

      {/* Your farms */}
      <section aria-label="Your farms">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
            <MapPin className="h-5 w-5 text-green-600" /> Your {profile.farms.length === 1 ? 'farm' : 'farms'}
          </h2>
          <button
            onClick={() => setFarmDialog({})}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-green-600 text-green-700 text-sm font-medium hover:bg-green-50"
          >
            <Plus className="h-4 w-4" /> Add a farm
          </button>
        </div>
        <ul className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
          {profile.farms.map((fm) => {
            const f = fm.farmer;
            const band = fm.riskAssessment?.riskLevel;
            return (
              <li key={fm.farmId} className="bg-white border border-gray-200 rounded-xl p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-gray-900">{fm.farmName}</p>
                    <p className="text-sm text-gray-600">
                      {f.farmSize} ha · {f.extendedData?.primaryCrop}
                    </p>
                    <p className="text-xs text-gray-500">
                      {[f.location.community, f.location.district, f.location.region].filter(Boolean).join(', ')}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-full text-xs font-semibold border ${
                      band ? CHIP[band] : 'bg-gray-100 text-gray-700 border-gray-300'
                    }`}
                  >
                    {band ? READINESS[band].title : 'Being checked'}
                  </span>
                </div>
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => setFarmDialog({ farm: fm })}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50"
                  >
                    <Pencil className="h-3.5 w-3.5" /> Change
                  </button>
                  {!fm.riskAssessment && (
                    <button
                      disabled={busyId === fm.farmId}
                      onClick={() => void removeFarm(fm)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-300 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-60"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Offers */}
      <section aria-label="Offers from suppliers">
        <h2 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
          <Package className="h-5 w-5 text-green-600" /> Offers from suppliers
        </h2>
        {offers === null ? (
          <p className="mt-3 text-gray-500">Loading…</p>
        ) : open.length === 0 ? (
          <p className="mt-3 text-gray-600 bg-white border border-dashed border-gray-300 rounded-xl p-5">
            {rating
              ? 'No offers yet. Suppliers can now see your farm, and offers will appear here.'
              : 'Offers will appear here once we have checked your farm.'}
          </p>
        ) : (
          <ul className="mt-3 space-y-4">
            {open.map((o) => {
              const paidPct = o.totalDueGhs > 0 ? Math.min(100, Math.round((o.totalPaidGhs / o.totalDueGhs) * 100)) : 0;
              return (
                <li key={o.supplyId} className="bg-white border border-gray-200 rounded-xl p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-gray-900 flex flex-wrap items-center gap-2">
                        {o.supplierName}
                        <ReliabilityBadge band={o.supplierReliability} />
                        {o.supplierDeliveredCount > 0 && (
                          <span className="text-xs font-normal text-gray-500">{o.supplierDeliveredCount} delivered</span>
                        )}
                      </p>
                      <p className="text-xs text-gray-500">
                        {o.state === 'offered' && `Offered on ${dateText(o.offeredOn)}`}
                        {o.state === 'accepted' && 'You accepted this offer. Waiting for delivery.'}
                        {o.state === 'delivered' && `Delivered on ${dateText(o.deliveredOn)}`}
                      </p>
                    </div>
                    <p className="text-lg font-bold text-gray-900">{ghs(o.totalDueGhs)}</p>
                  </div>

                  <table className="mt-3 w-full text-sm">
                    <tbody>
                      {o.items.map((it) => (
                        <tr key={it.product} className="border-t border-gray-100">
                          <td className="py-1.5 text-gray-800">{it.product}</td>
                          <td className="py-1.5 text-gray-600">{it.quantity} × {it.unit}</td>
                          <td className="py-1.5 text-right text-gray-800">{ghs(it.quantity * it.unitPriceGhs)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {o.note && <p className="mt-2 text-sm text-gray-600">“{o.note}”</p>}

                  {o.state === 'offered' && (
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      {o.dueOn && <p className="text-sm text-gray-600 mr-auto">Pay back by {dateText(o.dueOn)}</p>}
                      <button
                        disabled={busyId === o.supplyId}
                        onClick={() => answer(o, true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-green-600 text-white font-medium hover:bg-green-700 disabled:opacity-60"
                      >
                        <Check className="h-4 w-4" /> Accept
                      </button>
                      <button
                        disabled={busyId === o.supplyId}
                        onClick={() => answer(o, false)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-60"
                      >
                        <X className="h-4 w-4" /> Decline
                      </button>
                    </div>
                  )}
                  {o.state === 'accepted' && o.dueOn && (
                    <p className="mt-3 text-sm text-gray-600">You agreed to pay back by {dateText(o.dueOn)}.</p>
                  )}
                  {o.state === 'delivered' && (
                    <div className="mt-4">
                      <div className="flex justify-between text-sm">
                        <span
                          className={`font-medium ${
                            o.repaymentStatus === 'complete' ? 'text-green-700' : o.repaymentStatus === 'defaulted' ? 'text-red-700' : 'text-gray-800'
                          }`}
                        >
                          {o.repaymentStatus ? REPAYMENT_TEXT[o.repaymentStatus] : ''}
                          {o.repaymentStatus !== 'complete' && o.dueOn ? ` · by ${dateText(o.dueOn)}` : ''}
                        </span>
                        <span className="text-gray-600">
                          {ghs(o.totalPaidGhs)} paid · {ghs(Math.max(0, o.balanceGhs))} left
                        </span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-gray-100 overflow-hidden" aria-hidden>
                        <div className="h-full bg-green-500" style={{ width: `${paidPct}%` }} />
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {closed.length > 0 && (
          <details className="mt-3 text-sm text-gray-600">
            <summary className="cursor-pointer">Past offers ({closed.length})</summary>
            <ul className="mt-2 space-y-1">
              {closed.map((o) => (
                <li key={o.supplyId}>
                  {o.supplierName}: {ghs(o.totalDueGhs)}, {o.state === 'declined' ? 'you declined' : 'withdrawn by the supplier'}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {/* Who looked */}
      <section aria-label="Who has looked at your profile">
        <h2 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
          <Eye className="h-5 w-5 text-green-600" /> Who has looked at your profile
        </h2>
        {viewers === null ? (
          <p className="mt-3 text-gray-500">Loading…</p>
        ) : viewers.length === 0 ? (
          <p className="mt-3 text-gray-600 bg-white border border-dashed border-gray-300 rounded-xl p-5">
            No supplier has looked at your profile yet.
          </p>
        ) : (
          <ul className="mt-3 bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
            {viewers.map((v) => (
              <li key={v.id} className="px-4 py-3 flex items-center justify-between text-sm">
                <span className="text-gray-800">
                  <strong>{v.supplierName}</strong>{' '}
                  {v.action === 'report_downloaded' ? 'downloaded your farm report' : 'looked at your profile'}
                </span>
                <span className="text-gray-500 inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" /> {dateText(v.occurredAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {farmDialog && (
        <FarmDialog
          farm={farmDialog.farm}
          existingNames={profile.farms.map((f) => f.farmName)}
          onClose={() => setFarmDialog(null)}
          onSaved={() => {
            setFarmDialog(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
};

export default FarmerDashboard;
