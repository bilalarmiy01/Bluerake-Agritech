import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, Calculator, FileText, Plus, RefreshCw, Search, Store, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import { centralIntelligence, type FarmerIntelligenceProfile } from '../services/centralIntelligence';
import {
  listSupplierAccounts,
  setSupplierApproved,
  type SupplierAccount,
} from '../services/supplierService';
import { dateText } from '../lib/format';
import AddFarmerForm from './AddFarmerForm';
import RiskAssessment from './RiskAssessment';
import DemoPlotManagement from './DemoPlotManagement';
import ReportDialog from './supplier/ReportDialog';
import RiskBandBadge from './shared/RiskBandBadge';
import ReliabilityBadge from './shared/ReliabilityBadge';

type Module = 'farmers' | 'rate' | 'suppliers' | 'benchmarks';

/** The BlueRake team's workspace. Not reachable by farmers or suppliers. */
const CentralizedSystem: React.FC = () => {
  const [module, setModule] = useState<Module>('farmers');
  const [farmers, setFarmers] = useState<FarmerIntelligenceProfile[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [rateFarmerId, setRateFarmerId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAddFarmer, setShowAddFarmer] = useState(false);
  const [reportFor, setReportFor] = useState<FarmerIntelligenceProfile | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [f, s] = await Promise.all([centralIntelligence.getAllFarmers(), listSupplierAccounts()]);
      setFarmers(f);
      setSuppliers(s);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'We could not load the data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pendingSuppliers = suppliers.filter((s) => !s.approved).length;
  const awaitingRating = farmers.filter((f) => !f.riskAssessment).length;

  const shownFarmers = useMemo(() => {
    const q = search.trim().toLowerCase().replace('-', '');
    return farmers.filter(
      (p) =>
        !q ||
        p.farmer.id.toLowerCase().includes(q) ||
        p.farmer.fullName.toLowerCase().includes(q) ||
        p.farmer.location.region.toLowerCase().includes(q) ||
        p.farmer.location.district.toLowerCase().includes(q)
    );
  }, [farmers, search]);

  const rate = (farmerId: string) => {
    setRateFarmerId(farmerId);
    setModule('rate');
  };

  const refreshRating = async (p: FarmerIntelligenceProfile) => {
    setBusyId(p.farmer.id);
    try {
      await centralIntelligence.runRiskAssessment(p.farmer.id);
      toast.success(`Rating for ${p.farmer.fullName} refreshed with the latest repayments.`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'We could not refresh the rating.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleSupplier = async (s: SupplierAccount) => {
    setBusyId(s.id);
    try {
      await setSupplierApproved(s.id, !s.approved);
      toast.success(s.approved ? `${s.name} can no longer see farmers.` : `${s.name} is approved.`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'We could not update the supplier.');
    } finally {
      setBusyId(null);
    }
  };

  const tabs: { id: Module; label: string; icon: React.ElementType; badge?: number }[] = [
    { id: 'farmers', label: 'Farmers', icon: Users, badge: awaitingRating },
    { id: 'rate', label: 'Rate a farm', icon: Calculator },
    { id: 'suppliers', label: 'Suppliers', icon: Store, badge: pendingSuppliers },
    { id: 'benchmarks', label: 'Model farms', icon: BarChart3 },
  ];

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Team console</h1>
            <p className="text-sm text-gray-500">Register farmers, rate farms and approve suppliers.</p>
          </div>
          <button
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm text-gray-700 hover:bg-gray-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        <div className="mt-6 flex gap-2 overflow-x-auto overflow-y-hidden border-b border-gray-200" role="tablist">
          {tabs.map(({ id, label, icon: Icon, badge }) => (
            <button
              key={id}
              role="tab"
              aria-selected={module === id}
              onClick={() => setModule(id)}
              className={`inline-flex items-center gap-2 px-4 py-3 -mb-px text-sm font-medium border-b-2 whitespace-nowrap ${
                module === id ? 'border-green-600 text-green-700' : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              <Icon className="h-4 w-4" /> {label}
              {badge ? (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold">{badge}</span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="mt-6">
          {module === 'farmers' && (
            <div className="bg-white rounded-xl shadow p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                <div className="relative">
                  <Search className="h-4 w-4 absolute left-3 top-3 text-gray-400" />
                  <input
                    aria-label="Search farmers"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by ID, name, district or region"
                    className="pl-9 pr-3 py-2 w-72 border border-gray-300 rounded-lg text-sm"
                  />
                </div>
                <button
                  onClick={() => setShowAddFarmer(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700"
                >
                  <Plus className="h-4 w-4" /> Register a farmer
                </button>
              </div>

              {loading ? (
                <p className="text-gray-500">Loading…</p>
              ) : shownFarmers.length === 0 ? (
                <p className="text-gray-600">{farmers.length === 0 ? 'No farmers have registered yet.' : 'No farmers match your search.'}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs uppercase tracking-wide text-gray-500 border-b">
                      <tr>
                        <th className="py-2 pr-4">Farmer</th>
                        <th className="py-2 pr-4">Farm</th>
                        <th className="py-2 pr-4">Rating</th>
                        <th className="py-2 pr-4">Supplies</th>
                        <th className="py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {shownFarmers.map((p) => {
                        const f = p.farmer;
                        const sh = p.supplyHistory;
                        const open = expandedId === f.id;
                        return (
                          <React.Fragment key={f.id}>
                            <tr className="hover:bg-gray-50">
                              <td className="py-3 pr-4">
                                <button onClick={() => setExpandedId(open ? null : f.id)} className="text-left" aria-expanded={open}>
                                  <span className="font-medium text-gray-900">{f.fullName}</span>
                                  <span className="block text-xs text-gray-500 font-mono">{f.id}</span>
                                </button>
                              </td>
                              <td className="py-3 pr-4 text-gray-700">
                                {f.extendedData?.primaryCrop} · {f.farmSize} ha
                                <span className="block text-xs text-gray-500">
                                  {[f.location.district, f.location.region].filter(Boolean).join(', ')}
                                </span>
                              </td>
                              <td className="py-3 pr-4">
                                {p.riskAssessment ? (
                                  <>
                                    <RiskBandBadge band={p.riskAssessment.riskLevel} />
                                    <span className="ml-2 text-gray-600">{Math.round(p.riskAssessment.score)}</span>
                                  </>
                                ) : (
                                  <span className="text-amber-700 text-xs font-semibold">Awaiting rating</span>
                                )}
                              </td>
                              <td className="py-3 pr-4 text-gray-700">
                                {sh.suppliesDelivered === 0
                                  ? '–'
                                  : `${sh.suppliesRepaid} repaid${sh.suppliesDefaulted ? ` · ${sh.suppliesDefaulted} overdue` : ''}`}
                              </td>
                              <td className="py-3 text-right whitespace-nowrap">
                                <button onClick={() => rate(f.id)} className="px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-medium hover:bg-purple-700">
                                  {p.riskAssessment ? 'Update rating' : 'Rate this farm'}
                                </button>
                                {p.riskAssessment && (
                                  <>
                                    <button
                                      disabled={busyId === f.id}
                                      onClick={() => void refreshRating(p)}
                                      title="Recalculate using the latest supply and repayment record"
                                      className="ml-2 px-3 py-1.5 rounded-lg border border-gray-300 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-60"
                                    >
                                      Refresh
                                    </button>
                                    <button
                                      onClick={() => setReportFor(p)}
                                      className="ml-2 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-300 text-xs text-gray-700 hover:bg-gray-50"
                                    >
                                      <FileText className="h-3.5 w-3.5" /> Report
                                    </button>
                                  </>
                                )}
                              </td>
                            </tr>
                            {open && (
                              <tr className="bg-gray-50">
                                <td colSpan={5} className="px-4 py-3 text-sm text-gray-700">
                                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                    <div><span className="block text-xs text-gray-500">Phone</span>{f.phone || '–'}</div>
                                    <div><span className="block text-xs text-gray-500">Email</span>{f.email || '–'}</div>
                                    <div><span className="block text-xs text-gray-500">Ghana Card</span>{f.ghanaCardId || '–'}</div>
                                    <div><span className="block text-xs text-gray-500">Registered</span>{dateText(f.created_at)}</div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {module === 'rate' && (
            <RiskAssessment
              key={rateFarmerId ?? 'none'}
              initialFarmerId={rateFarmerId}
              onProfileUpdated={() => void load()}
            />
          )}

          {module === 'suppliers' && (
            <div className="bg-white rounded-xl shadow p-6">
              <h2 className="text-lg font-semibold text-gray-900">Supplier accounts</h2>
              <p className="text-sm text-gray-500 mb-4">
                A supplier can only see farmers once you approve them. Suspending a supplier stops their access
                straight away.
              </p>
              {suppliers.length === 0 ? (
                <p className="text-gray-600">No suppliers have signed up yet.</p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {suppliers.map((s) => (
                    <li key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-medium text-gray-900">{s.name}</p>
                        <p className="text-xs text-gray-500">
                          {[s.contactEmail, s.contactPhone].filter(Boolean).join(' · ')} · signed up {dateText(s.createdAt)}
                        </p>
                        {s.reliability && (
                          <p className="mt-1 text-xs text-gray-600 flex flex-wrap items-center gap-2">
                            <ReliabilityBadge band={s.reliability.band} />
                            {s.reliability.acceptedCount === 0
                              ? 'No accepted orders yet'
                              : `${s.reliability.deliveredCount} of ${s.reliability.acceptedCount} accepted orders delivered` +
                                (s.reliability.withdrawnCount ? ` · ${s.reliability.withdrawnCount} withdrawn after acceptance` : '') +
                                (s.reliability.onTimePct !== null ? ` · ${s.reliability.onTimePct}% on time` : '')}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${s.approved ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>
                          {s.approved ? 'Approved' : 'Waiting for approval'}
                        </span>
                        <button
                          disabled={busyId === s.id}
                          onClick={() => void toggleSupplier(s)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-60 ${
                            s.approved ? 'border border-gray-300 text-gray-700 hover:bg-gray-50' : 'bg-green-600 text-white hover:bg-green-700'
                          }`}
                        >
                          {s.approved ? 'Suspend' : 'Approve'}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {module === 'benchmarks' && (
            <div className="bg-white rounded-xl shadow">
              <DemoPlotManagement />
            </div>
          )}
        </div>
      </div>

      {showAddFarmer && (
        <AddFarmerForm
          onClose={() => setShowAddFarmer(false)}
          onFarmerAdded={() => {
            setShowAddFarmer(false);
            void load();
          }}
        />
      )}
      {reportFor?.farmer.dbId && (
        <ReportDialog
          farmerId={reportFor.farmer.dbId}
          farmerName={reportFor.farmer.fullName}
          onClose={() => setReportFor(null)}
        />
      )}
    </div>
  );
};

export default CentralizedSystem;
