import React, { useState } from 'react';
import { X } from 'lucide-react';
import toast from 'react-hot-toast';
import { recordFieldVisit, type FieldSoilSampleInput } from '../../services/farmRepository';

interface Props {
  farmId: string;
  farmName: string;
  farmerName: string;
  onClose: () => void;
  onSaved: () => void;
}

const today = () => new Date().toISOString().slice(0, 10);

const inputClass = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm';

/** A number from a text box, or undefined when it was left empty. NaN when it is not a number. */
const optional = (v: string): number | undefined => (v.trim() === '' ? undefined : Number(v));

const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => (
  <label className="block">
    <span className="block text-sm font-medium text-gray-700 mb-1">{label}</span>
    {children}
    {hint && <span className="block text-xs text-gray-500 mt-1">{hint}</span>}
  </label>
);

/**
 * Records what an extension officer saw on a farm: how the crop is doing, and optionally a soil
 * sample. It adds to the farm's record; it never changes the farmer's details or the farm's rating.
 */
const FieldVisitDialog: React.FC<Props> = ({ farmId, farmName, farmerName, onClose, onSaved }) => {
  const [visitedOn, setVisitedOn] = useState(today());
  const [expectedYield, setExpectedYield] = useState('');
  const [benchmarkYield, setBenchmarkYield] = useState('');
  const [compliance, setCompliance] = useState('');
  const [pest, setPest] = useState<'high' | 'medium' | 'low'>('medium');
  const [notes, setNotes] = useState('');

  const [withSoil, setWithSoil] = useState(false);
  const [soil, setSoil] = useState({
    ph: '', nitrogen: '', phosphorus: '', potassium: '', organicMatter: '', moisture: '',
    texture: '', depth: '', recommendation: '',
  });
  const setSoilField = (k: keyof typeof soil) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setSoil((s) => ({ ...s, [k]: e.target.value }));

  const [saving, setSaving] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const expected = Number(expectedYield);
    const benchmark = Number(benchmarkYield);
    const score = Number(compliance);
    if (expectedYield.trim() === '' || !Number.isFinite(expected) || expected < 0) {
      return void toast.error('Enter the yield you expect from this farm, in tonnes per hectare.');
    }
    if (benchmarkYield.trim() === '' || !Number.isFinite(benchmark) || benchmark <= 0) {
      return void toast.error('Enter the yield to compare it with, in tonnes per hectare. It must be more than zero.');
    }
    if (compliance.trim() === '' || !Number.isFinite(score) || score < 0 || score > 100) {
      return void toast.error('Enter how closely the farmer follows advice, as a number from 0 to 100.');
    }

    let sample: FieldSoilSampleInput | undefined;
    if (withSoil) {
      sample = {
        testedOn: visitedOn,
        ph: optional(soil.ph),
        nitrogen: optional(soil.nitrogen),
        phosphorus: optional(soil.phosphorus),
        potassium: optional(soil.potassium),
        organicMatter: optional(soil.organicMatter),
        moisture: optional(soil.moisture),
        texture: soil.texture || undefined,
        depth: soil.depth || undefined,
        recommendation: soil.recommendation.trim() || undefined,
      };
      const numbers = [sample.ph, sample.nitrogen, sample.phosphorus, sample.potassium, sample.organicMatter, sample.moisture];
      if (numbers.some((n) => n !== undefined && !Number.isFinite(n))) {
        return void toast.error('Soil values must be numbers.');
      }
      if (sample.ph !== undefined && (sample.ph < 0 || sample.ph > 14)) {
        return void toast.error('Soil pH must be between 0 and 14.');
      }
      if (numbers.every((n) => n === undefined) && !sample.texture && !sample.depth && !sample.recommendation) {
        return void toast.error('Add at least one soil value, or switch the soil sample off.');
      }
    }

    setSaving(true);
    try {
      await recordFieldVisit(
        farmId,
        {
          reviewedOn: visitedOn,
          expectedYield: expected,
          benchmarkYield: benchmark,
          complianceScore: score,
          pestControl: pest,
          notes: notes.trim(),
        },
        sample
      );
      toast.success(`Visit to ${farmName} is saved.`);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'We could not save this visit. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center overflow-y-auto p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Record a visit to ${farmName}`}
    >
      <form onSubmit={save} className="bg-white rounded-xl shadow-xl w-full max-w-2xl my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <div>
            <h2 className="font-semibold text-gray-900">Record a visit</h2>
            <p className="text-xs text-gray-500">
              {farmName} · {farmerName}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-2 rounded-lg hover:bg-gray-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-5">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Date of visit">
              <input type="date" max={today()} value={visitedOn} onChange={(e) => setVisitedOn(e.target.value)} required className={inputClass} />
            </Field>
            <Field label="Pest control" hint="How well the farmer can deal with pests and disease.">
              <select value={pest} onChange={(e) => setPest(e.target.value as 'high' | 'medium' | 'low')} className={inputClass}>
                <option value="high">Strong</option>
                <option value="medium">Fair</option>
                <option value="low">Weak</option>
              </select>
            </Field>
            <Field label="Expected yield (t/ha)" hint="What you expect this farm to produce this season.">
              <input type="number" min="0" step="0.01" inputMode="decimal" value={expectedYield} onChange={(e) => setExpectedYield(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Yield to compare with (t/ha)" hint="Use a model farm in the same zone growing the same crop.">
              <input type="number" min="0" step="0.01" inputMode="decimal" value={benchmarkYield} onChange={(e) => setBenchmarkYield(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Follows advice (0 to 100)" hint="How closely the farmer follows your recommendations.">
              <input type="number" min="0" max="100" step="1" inputMode="numeric" value={compliance} onChange={(e) => setCompliance(e.target.value)} className={inputClass} />
            </Field>
          </div>

          <Field label="Notes">
            <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What you saw on the farm" className={inputClass} />
          </Field>

          <div className="rounded-lg border border-gray-200 p-4">
            <label className="flex items-center gap-2 text-sm font-medium text-gray-800">
              <input type="checkbox" checked={withSoil} onChange={(e) => setWithSoil(e.target.checked)} />
              I took a soil sample on this visit
            </label>
            {withSoil && (
              <div className="mt-4 grid sm:grid-cols-3 gap-4">
                <Field label="pH">
                  <input type="number" min="0" max="14" step="0.1" inputMode="decimal" value={soil.ph} onChange={setSoilField('ph')} className={inputClass} />
                </Field>
                <Field label="Nitrogen">
                  <input type="number" min="0" step="any" inputMode="decimal" value={soil.nitrogen} onChange={setSoilField('nitrogen')} className={inputClass} />
                </Field>
                <Field label="Phosphorus">
                  <input type="number" min="0" step="any" inputMode="decimal" value={soil.phosphorus} onChange={setSoilField('phosphorus')} className={inputClass} />
                </Field>
                <Field label="Potassium">
                  <input type="number" min="0" step="any" inputMode="decimal" value={soil.potassium} onChange={setSoilField('potassium')} className={inputClass} />
                </Field>
                <Field label="Organic matter (%)">
                  <input type="number" min="0" step="any" inputMode="decimal" value={soil.organicMatter} onChange={setSoilField('organicMatter')} className={inputClass} />
                </Field>
                <Field label="Moisture (%)">
                  <input type="number" min="0" step="any" inputMode="decimal" value={soil.moisture} onChange={setSoilField('moisture')} className={inputClass} />
                </Field>
                <Field label="Texture">
                  <select value={soil.texture} onChange={setSoilField('texture')} className={inputClass}>
                    <option value="">Not recorded</option>
                    <option value="clay">Clay</option>
                    <option value="sandy">Sandy</option>
                    <option value="loamy">Loamy</option>
                    <option value="silt">Silt</option>
                    <option value="peat">Peat</option>
                  </select>
                </Field>
                <Field label="Depth">
                  <select value={soil.depth} onChange={setSoilField('depth')} className={inputClass}>
                    <option value="">Not recorded</option>
                    <option value="shallow">Shallow</option>
                    <option value="medium">Medium</option>
                    <option value="deep">Deep</option>
                  </select>
                </Field>
                <div className="sm:col-span-3">
                  <Field label="Fertiliser advice">
                    <textarea rows={2} value={soil.recommendation} onChange={setSoilField('recommendation')} className={inputClass} />
                  </Field>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 px-6 py-4 border-t border-gray-200">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700 disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save visit'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default FieldVisitDialog;
