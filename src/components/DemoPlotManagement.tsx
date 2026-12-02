import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, Search } from 'lucide-react';
import { centralIntelligence } from '../services/centralIntelligence';
import type { DemoPlot } from '../types';
import { ghs } from '../lib/format';
import AddDemoPlotForm from './AddDemoPlotForm';

const STANDARD_ZONES = ['Forest Zone', 'Transition Zone', 'Guinea Savanna', 'Coastal Savanna', 'Sudan Savanna'];

const average = (values: number[]): number | null =>
  values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;

const t1 = (n: number | null): string => (n === null ? '–' : n.toFixed(1));

/**
 * Model farms: plots grown to best practice. Their yield is what a farm's expected yield is
 * compared with when the team reviews it, so the team needs to see what exists and where
 * there is none.
 */
const DemoPlotManagement = ({ readOnly = false }: { readOnly?: boolean }) => {
  const [plots, setPlots] = useState<DemoPlot[] | null>(null);
  const [search, setSearch] = useState('');
  const [zone, setZone] = useState('all');
  const [showAdd, setShowAdd] = useState(false);

  const load = useCallback(async () => {
    try {
      setPlots(await centralIntelligence.getDemoPlots());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'We could not load the model farms.');
      setPlots((p) => p ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const zones = useMemo(
    () => [...new Set([...STANDARD_ZONES, ...(plots ?? []).map((p) => p.agroEcologicalZone).filter(Boolean)])],
    [plots]
  );

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (plots ?? []).filter(
      (p) =>
        (zone === 'all' || p.agroEcologicalZone === zone) &&
        (!q ||
          p.cropType.toLowerCase().includes(q) ||
          p.variety.toLowerCase().includes(q) ||
          p.agroEcologicalZone.toLowerCase().includes(q))
    );
  }, [plots, search, zone]);

  const all = plots ?? [];
  const covered = new Set(all.map((p) => p.agroEcologicalZone)).size;
  const crops = new Set(all.map((p) => p.cropType)).size;
  const avgYield = average(all.map((p) => p.yieldAchieved));

  const stat = (label: string, value: string) => (
    <div className="rounded-lg bg-gray-50 border border-gray-200 px-4 py-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="text-xl font-semibold text-gray-900">{value}</p>
    </div>
  );

  return (
    <div className="bg-white rounded-xl shadow p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Model farms</h2>
          <p className="text-sm text-gray-500 max-w-xl">
            Plots grown to best practice. When you review a farm, use the yield of a model farm in the same zone growing
            the same crop as its benchmark.
          </p>
        </div>
        {!readOnly && (
          <button
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700"
          >
            <Plus className="h-4 w-4" /> Add a model farm
          </button>
        )}
      </div>

      {plots === null ? (
        <p className="text-gray-500">Loading…</p>
      ) : all.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 p-10 text-center">
          <p className="font-medium text-gray-900">No model farms yet</p>
          <p className="mt-1 text-sm text-gray-600 max-w-md mx-auto">
            {readOnly
              ? 'None have been added yet. Once they are, you can compare a farm with one here.'
              : 'Add the first one to give farm reviews a yield to compare against. Record its zone, crop, variety and what it yielded.'}
          </p>
          {!readOnly && (
            <button
              onClick={() => setShowAdd(true)}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700"
            >
              <Plus className="h-4 w-4" /> Add a model farm
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {stat('Model farms', String(all.length))}
            {stat('Zones covered', `${covered} of ${zones.length}`)}
            {stat('Crops', String(crops))}
            {stat('Average yield', avgYield === null ? '–' : `${t1(avgYield)} t/ha`)}
          </div>

          <div>
            <h3 className="text-sm font-semibold text-gray-900 mb-2">Coverage by zone</h3>
            <div className="overflow-x-auto border border-gray-200 rounded-lg">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="px-4 py-2">Zone</th>
                    <th className="px-4 py-2">Model farms</th>
                    <th className="px-4 py-2">Crops</th>
                    <th className="px-4 py-2 text-right">Average yield</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {zones.map((z) => {
                    const inZone = all.filter((p) => p.agroEcologicalZone === z);
                    return (
                      <tr key={z}>
                        <td className="px-4 py-2 font-medium text-gray-900">{z}</td>
                        <td className="px-4 py-2 text-gray-700">{inZone.length || <span className="text-amber-700">None yet</span>}</td>
                        <td className="px-4 py-2 text-gray-600">{[...new Set(inZone.map((p) => p.cropType))].join(', ') || '–'}</td>
                        <td className="px-4 py-2 text-right text-gray-900">
                          {inZone.length ? `${t1(average(inZone.map((p) => p.yieldAchieved)))} t/ha` : '–'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-3 mb-2">
              <h3 className="text-sm font-semibold text-gray-900 mr-auto">All model farms</h3>
              <div className="relative">
                <Search className="h-4 w-4 absolute left-3 top-2.5 text-gray-400" />
                <input
                  aria-label="Search model farms"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search crop, variety or zone"
                  className="pl-9 pr-3 py-2 w-64 border border-gray-300 rounded-lg text-sm"
                />
              </div>
              <select
                aria-label="Zone"
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
              >
                <option value="all">All zones</option>
                {zones.map((z) => (
                  <option key={z} value={z}>{z}</option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto border border-gray-200 rounded-lg">
              {shown.length === 0 ? (
                <p className="p-4 text-sm text-gray-600">No model farms match.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-2">Crop and variety</th>
                      <th className="px-4 py-2">Zone</th>
                      <th className="px-4 py-2">Season</th>
                      <th className="px-4 py-2 text-right">Yield</th>
                      <th className="px-4 py-2 text-right">Profit</th>
                      <th className="px-4 py-2 text-right">Soil fertility</th>
                      <th className="px-4 py-2">Field officer</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {shown.map((p) => (
                      <tr key={p.id} className="hover:bg-gray-50">
                        <td className="px-4 py-2 font-medium text-gray-900">
                          {p.cropType}
                          <span className="block text-xs font-normal text-gray-500">{p.variety}</span>
                        </td>
                        <td className="px-4 py-2 text-gray-700">{p.agroEcologicalZone}</td>
                        <td className="px-4 py-2 text-gray-700">{p.season} {p.year}</td>
                        <td className="px-4 py-2 text-right text-gray-900">{t1(p.yieldAchieved)} t/ha</td>
                        <td className="px-4 py-2 text-right text-gray-900">{ghs(p.profit)}</td>
                        <td className="px-4 py-2 text-right text-gray-700">
                          {p.soilTestResults.soilFertilityScore ? `${Math.round(p.soilTestResults.soilFertilityScore)} / 100` : '–'}
                        </td>
                        <td className="px-4 py-2 text-gray-700">{p.extensionOfficer || '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}

      {showAdd && !readOnly && (
        <AddDemoPlotForm
          onClose={() => setShowAdd(false)}
          onDemoPlotAdded={() => {
            setShowAdd(false);
            void load();
          }}
        />
      )}
    </div>
  );
};

export default DemoPlotManagement;
