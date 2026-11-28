import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { FileText, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  getMySupplierAccount,
  listDirectory,
  type DirectoryEntry,
  type SupplierAccount,
} from '../services/supplierService';
import type { RiskBand } from '../types';
import { ghs } from '../lib/format';
import RiskBandBadge, { BAND_STYLES } from './shared/RiskBandBadge';
import ReportDialog from './supplier/ReportDialog';
import OfferDialog from './supplier/OfferDialog';
import SuppliesTab from './supplier/SuppliesTab';
import ReliabilityBadge from './shared/ReliabilityBadge';

const BANDS: RiskBand[] = ['Low', 'Medium', 'High'];

const repaymentText = (f: DirectoryEntry): string => {
  if (f.suppliesDelivered === 0) return 'No history yet';
  const parts = [`${f.suppliesRepaid} repaid`];
  if (f.suppliesDefaulted > 0) parts.push(`${f.suppliesDefaulted} overdue`);
  return parts.join(' · ');
};

const SupplierPortal: React.FC = () => {
  const [account, setAccount] = useState<SupplierAccount | null | undefined>(undefined);
  const [farmers, setFarmers] = useState<DirectoryEntry[] | null>(null);
  const [tab, setTab] = useState<'farmers' | 'supplies'>('farmers');
  const [band, setBand] = useState<RiskBand | 'all'>('all');
  const [crop, setCrop] = useState('');
  const [region, setRegion] = useState('');
  const [query, setQuery] = useState('');
  const [reportFor, setReportFor] = useState<DirectoryEntry | null>(null);
  const [offerFor, setOfferFor] = useState<DirectoryEntry | null>(null);
  const location = useLocation();

  // "BlueRake" in the header means home: back to the farmers list.
  useEffect(() => {
    setTab('farmers');
    setReportFor(null);
    setOfferFor(null);
    window.scrollTo({ top: 0 });
  }, [location.key]);

  const loadFarmers = useCallback(async () => {
    try {
      setFarmers(await listDirectory());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'We could not load farmers.');
      setFarmers((p) => p ?? []);
    }
  }, []);

  useEffect(() => {
    getMySupplierAccount()
      .then((a) => {
        setAccount(a);
        if (a?.approved) void loadFarmers();
      })
      .catch((e) => {
        toast.error(e instanceof Error ? e.message : 'We could not load your account.');
        setAccount(null);
      });
  }, [loadFarmers]);

  const counts = useMemo(() => {
    const c: Record<RiskBand, number> = { Low: 0, Medium: 0, High: 0 };
    (farmers ?? []).forEach((f) => (c[f.riskBand] += 1));
    return c;
  }, [farmers]);

  const crops = useMemo(() => [...new Set((farmers ?? []).map((f) => f.primaryCrop).filter(Boolean))].sort(), [farmers]);
  const regions = useMemo(() => [...new Set((farmers ?? []).map((f) => f.region).filter(Boolean))].sort(), [farmers]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (farmers ?? []).filter(
      (f) =>
        (band === 'all' || f.riskBand === band) &&
        (!crop || f.primaryCrop === crop) &&
        (!region || f.region === region) &&
        (!q || f.fullName.toLowerCase().includes(q) || f.ghfaId.toLowerCase().includes(q) || f.district.toLowerCase().includes(q))
    );
  }, [farmers, band, crop, region, query]);

  if (account === undefined) {
    return <div className="min-h-[60vh] flex items-center justify-center text-gray-500">Loading…</div>;
  }

  if (!account || !account.approved) {
    return (
      <div className="max-w-lg mx-auto my-20 bg-white rounded-xl shadow p-8 text-center">
        <h1 className="text-2xl font-bold text-gray-900">We are checking your business</h1>
        <p className="mt-3 text-gray-600">
          {account ? <strong>{account.name}</strong> : 'Your business'} is waiting for approval. We check every supplier
          before they can see farmers, to protect the farmers who trust us with their details. You will be able to browse
          farmers as soon as you are approved. Just sign in again.
        </p>
      </div>
    );
  }

  const select = 'px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm';

  return (
    <div className="portal page-enter min-h-screen pb-16">
      <div className="max-w-6xl mx-auto px-4 py-8">
        <h1 className="text-2xl md:text-3xl font-bold text-gray-900">{account.name}</h1>
        <p className="text-gray-600">Find farmers who are likely to repay, and supply them inputs on credit.</p>

        {account.reliability && (
          <div className="mt-3 inline-flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700">
            <span>Your delivery record:</span>
            <ReliabilityBadge band={account.reliability.band} />
            <span className="text-xs text-gray-500">
              {account.reliability.band === 'New'
                ? 'Farmers see you as new until you have delivered 3 accepted orders.'
                : `${account.reliability.deliveredCount} of ${account.reliability.acceptedCount} accepted orders delivered` +
                  (account.reliability.onTimePct !== null ? ` · ${account.reliability.onTimePct}% on time` : '')}
            </span>
            <span className="text-xs text-gray-400" title="Delivering within 14 days of a farmer accepting counts as on time. Withdrawing an order after a farmer has accepted it counts against you.">
              How is this worked out?
            </span>
          </div>
        )}

        <div className="mt-6 border-b border-gray-200 flex gap-6" role="tablist">
          {(['farmers', 'supplies'] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`pb-3 -mb-px text-sm font-medium border-b-2 ${
                tab === t ? 'border-green-600 text-green-700' : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              {t === 'farmers' ? 'Farmers' : 'My supplies'}
            </button>
          ))}
        </div>

        {tab === 'supplies' ? (
          <div className="mt-6">
            <SuppliesTab />
          </div>
        ) : (
          <>
            <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
              {BANDS.map((b) => (
                <button
                  key={b}
                  onClick={() => setBand(band === b ? 'all' : b)}
                  aria-pressed={band === b}
                  className={`text-left rounded-xl border p-4 transition ${BAND_STYLES[b].panel} ${
                    band === b ? 'ring-2 ring-offset-1 ring-gray-700' : 'hover:shadow'
                  }`}
                >
                  <p className="text-sm text-gray-600">{b} risk</p>
                  <p className="text-3xl font-bold text-gray-900">{counts[b]}</p>
                  <p className="text-xs text-gray-500">{counts[b] === 1 ? 'farmer' : 'farmers'}</p>
                </button>
              ))}
            </div>

            <div className="mt-6 flex flex-wrap gap-3 items-center">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
                <input
                  aria-label="Search farmers"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by name, ID or district"
                  className={`${select} pl-9 w-64`}
                />
              </div>
              <select aria-label="Crop" value={crop} onChange={(e) => setCrop(e.target.value)} className={select}>
                <option value="">All crops</option>
                {crops.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select aria-label="Region" value={region} onChange={(e) => setRegion(e.target.value)} className={select}>
                <option value="">All regions</option>
                {regions.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
              <span className="text-sm text-gray-500 ml-auto">{shown.length} shown</span>
            </div>

            <div className="mt-4 bg-white border border-gray-200 rounded-xl overflow-x-auto">
              {farmers === null ? (
                <p className="p-6 text-gray-500">Loading farmers…</p>
              ) : shown.length === 0 ? (
                <p className="p-6 text-gray-600">
                  {farmers.length === 0 ? 'No rated farmers yet. Check back soon.' : 'No farmers match these filters.'}
                </p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-3">Farmer</th>
                      <th className="px-4 py-3">Farm</th>
                      <th className="px-4 py-3">Rating</th>
                      <th className="px-4 py-3">Suggested limit</th>
                      <th className="px-4 py-3">Repayment record</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {shown.map((f) => (
                      <tr key={f.farmerId} className="hover:bg-gray-50">
                        <td className="px-4 py-3">
                          <p className="font-medium text-gray-900">{f.fullName}</p>
                          <p className="text-xs text-gray-500">{f.ghfaId}</p>
                        </td>
                        <td className="px-4 py-3 text-gray-700">
                          {f.farmsCount > 1 ? `${f.farmsCount} farms · ` : ''}
                          {f.primaryCrop} · {Math.round(f.sizeHa * 100) / 100} ha
                          <p className="text-xs text-gray-500">{[f.district, f.region].filter(Boolean).join(', ')}</p>
                        </td>
                        <td className="px-4 py-3">
                          <RiskBandBadge band={f.riskBand} />
                          <span className="ml-2 text-gray-600">{Math.round(f.score)}</span>
                          {f.ratedFarms < f.farmsCount && (
                            <p className="text-xs text-gray-500">{f.ratedFarms} of {f.farmsCount} farms rated</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-800">
                          {ghs(f.recommendedCreditLimit)}
                          <p className="text-xs text-gray-500">over {f.repaymentPeriodMonths} months</p>
                        </td>
                        <td className="px-4 py-3 text-gray-700">
                          {repaymentText(f)}
                          {f.outstandingGhs > 0 && <p className="text-xs text-gray-500">{ghs(f.outstandingGhs)} still owed</p>}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            onClick={() => setReportFor(f)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-300 text-gray-800 hover:bg-gray-50"
                          >
                            <FileText className="h-4 w-4" /> Report
                          </button>
                          <button
                            onClick={() => setOfferFor(f)}
                            className="ml-2 px-3 py-1.5 rounded-lg bg-green-600 text-white font-medium hover:bg-green-700"
                          >
                            Make offer
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>

      {reportFor && (
        <ReportDialog
          farmerId={reportFor.farmerId}
          farmerName={reportFor.fullName}
          onClose={() => setReportFor(null)}
          onOffer={() => {
            setOfferFor(reportFor);
            setReportFor(null);
          }}
        />
      )}
      {offerFor && (
        <OfferDialog
          farmer={offerFor}
          onClose={() => setOfferFor(null)}
          onSent={() => {
            setOfferFor(null);
            setTab('supplies');
          }}
        />
      )}
    </div>
  );
};

export default SupplierPortal;
