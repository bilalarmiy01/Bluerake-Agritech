import React, { useState } from 'react';
import { X } from 'lucide-react';
import toast from 'react-hot-toast';
import { centralIntelligence } from '../../services/centralIntelligence';
import type { FarmProfile } from '../../types';
import FarmFields, {
  emptyFarmForm,
  farmFormFromProfile,
  nextFarmName,
  toFarmInput,
  validateFarmForm,
  type FarmFormState,
} from './FarmFields';

interface Props {
  /** The farm being changed, or undefined to add a new one. */
  farm?: FarmProfile;
  /** Names of the farmer's other farms, so the new name can be checked. */
  existingNames: string[];
  /** When the team adds a farm for a farmer: that farmer's BlueRake id. Farmers leave this out. */
  onBehalfOf?: string;
  onClose: () => void;
  onSaved: () => void;
}

const FarmDialog: React.FC<Props> = ({ farm, existingNames, onBehalfOf, onClose, onSaved }) => {
  const [form, setForm] = useState<FarmFormState>(() =>
    farm ? farmFormFromProfile(farm) : emptyFarmForm(nextFarmName(existingNames))
  );
  const [saving, setSaving] = useState(false);

  const alreadyChecked = Boolean(farm?.riskAssessment);
  const otherNames = existingNames.filter((n) => n !== farm?.farmName).map((n) => n.toLowerCase());

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validateFarmForm(form);
    if (problem) return void toast.error(problem);
    if (otherNames.includes(form.name.trim().toLowerCase())) {
      return void toast.error(`You already have a farm called "${form.name.trim()}". Choose a different name.`);
    }
    setSaving(true);
    try {
      if (farm) {
        await centralIntelligence.updateFarm({ ...toFarmInput(form, farm.farmId), id: farm.farmId });
        toast.success(`${form.name.trim()} is updated.`);
      } else {
        await centralIntelligence.addFarm(toFarmInput(form), onBehalfOf);
        toast.success(`${form.name.trim()} is added.`);
      }
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'We could not save this farm. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center overflow-y-auto p-4"
      role="dialog"
      aria-modal="true"
      aria-label={farm ? `Change ${farm.farmName}` : 'Add a farm'}
    >
      <form onSubmit={save} className="bg-white rounded-xl shadow-xl w-full max-w-2xl my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <h2 className="font-semibold text-gray-900">{farm ? `Change ${farm.farmName}` : 'Add a farm'}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-2 rounded-lg hover:bg-gray-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {alreadyChecked && (
            <p className="text-sm text-sky-900 bg-sky-50 border border-sky-200 rounded-lg p-3" role="note">
              The BlueRake team has already checked this farm. Your changes are passed on to them and are looked at the
              next time they review it. Until then your farm's readiness stays as it is.
            </p>
          )}
          {!farm && (
            <p className="text-sm text-gray-600">
              Add each farm you farm separately. The BlueRake team checks every farm on its own, and your overall
              readiness takes all of them into account.
            </p>
          )}
          <FarmFields value={form} onChange={setForm} showName idPrefix="dlg" />
        </div>

        <div className="flex justify-end gap-3 px-6 py-4 border-t border-gray-200">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="px-5 py-2 rounded-lg bg-green-600 text-white font-medium hover:bg-green-700 disabled:opacity-60">
            {saving ? 'Saving…' : farm ? 'Save changes' : 'Add farm'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default FarmDialog;
