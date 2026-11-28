import React, { useState } from 'react';
import { Save } from 'lucide-react';
import toast from 'react-hot-toast';
import { centralIntelligence } from '../../services/centralIntelligence';
import type { Farmer } from '../../types';
import { useAuth } from '../../auth/AuthContext';
import FarmFields, { emptyFarmForm, toFarmInput, validateFarmForm, type FarmFormState } from './FarmFields';

interface PersonState {
  fullName: string;
  age: string;
  gender: Farmer['gender'];
  phone: string;
  ghanaCardId: string;
  education: Farmer['education'];
  farmingExperience: string;
  language: Farmer['language'];
  inCooperative: boolean;
  cooperativeName: string;
  savingsGroup: boolean;
}

const input =
  'w-full px-3 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 bg-white';
const label = 'block text-sm font-medium text-gray-700 mb-1';

interface Props {
  onRegistered: () => void;
}

const FarmerRegistration: React.FC<Props> = ({ onRegistered }) => {
  const auth = useAuth();
  const meta = auth.session?.user.user_metadata as { full_name?: string; phone?: string } | undefined;
  const [person, setPerson] = useState<PersonState>(() => ({
    fullName: meta?.full_name ?? '',
    age: '',
    gender: 'male',
    phone: meta?.phone ?? '',
    ghanaCardId: '',
    education: 'primary',
    farmingExperience: '',
    language: 'en',
    inCooperative: false,
    cooperativeName: '',
    savingsGroup: false,
  }));
  const [farm, setFarm] = useState<FarmFormState>(() => emptyFarmForm('Main farm'));
  const [submitting, setSubmitting] = useState(false);

  const setP = <K extends keyof PersonState>(key: K, value: PersonState[K]) => setPerson((p) => ({ ...p, [key]: value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const age = Number(person.age);
    if (!person.fullName.trim()) return void toast.error('Please enter your full name.');
    if (!age || age < 16 || age > 110) return void toast.error('Please enter your age.');
    if (!person.phone.trim()) return void toast.error('Please enter your phone number.');
    if (!person.ghanaCardId.trim()) return void toast.error('Please enter your Ghana Card number.');
    const farmProblem = validateFarmForm(farm);
    if (farmProblem) return void toast.error(farmProblem);

    const f = toFarmInput(farm);
    setSubmitting(true);
    try {
      await centralIntelligence.registerFarmer({
        fullName: person.fullName,
        age,
        gender: person.gender,
        education: person.education,
        farmingExperience: Number(person.farmingExperience) || 0,
        phone: person.phone,
        email: auth.session?.user.email,
        ghanaCardId: person.ghanaCardId,
        language: person.language,
        farmSize: f.sizeHa,
        irrigationAccess: f.irrigationAccess,
        mechanisationAccess: f.mechanisationAccess,
        location: {
          latitude: 0,
          longitude: 0,
          region: f.region,
          district: f.district,
          community: f.community,
          agroEcologicalZone: f.agroEcologicalZone,
        },
        extendedData: {
          primaryCrop: f.primaryCrop,
          landTenure: f.landTenure,
          cropManagement: { practicesCropRotation: f.practicesCropRotation, previousCrops: f.previousCrops },
          inputAccess: { qualitySeeds: f.qualitySeeds, fertilizer: f.fertilizerAccess, tools: f.tools, subsidies: f.subsidies },
          infrastructure: { roadAccess: f.roadAccess, irrigationSystem: f.irrigationAccess, storageFacilities: f.storageFacilities },
          socialFinancial: {
            cooperativeMember: person.inCooperative,
            cooperativeName: person.inCooperative ? person.cooperativeName : '',
            vslaMember: person.savingsGroup,
            offFarmIncome: false,
            hasSavings: person.savingsGroup,
            familySupport: false,
          },
        } as Farmer['extendedData'],
      });
      toast.success('Your farm profile is saved.');
      onRegistered();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'We could not save your profile. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <h1 className="text-2xl md:text-3xl font-bold text-gray-900">Tell us about you and your farm</h1>
      <p className="mt-2 text-gray-600">
        This takes about five minutes. We use it to show suppliers a clear picture of your farm, so they can offer you
        seed, fertilizer and tools. If you have more than one farm, you can add the others once you are done.
      </p>

      <form onSubmit={handleSubmit} className="mt-8 space-y-8">
        <section className="bg-gray-50 border border-gray-200 rounded-xl p-5 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900">About you</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="fullName" className={label}>Full name</label>
              <input id="fullName" className={input} value={person.fullName} onChange={(e) => setP('fullName', e.target.value)} placeholder="e.g. Kofi Mensah" />
            </div>
            <div>
              <label htmlFor="age" className={label}>Age</label>
              <input id="age" type="number" inputMode="numeric" min={16} max={110} className={input} value={person.age} onChange={(e) => setP('age', e.target.value)} />
            </div>
            <div>
              <label htmlFor="gender" className={label}>Gender</label>
              <select id="gender" className={input} value={person.gender} onChange={(e) => setP('gender', e.target.value as Farmer['gender'])}>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label htmlFor="phone" className={label}>Phone number</label>
              <input id="phone" type="tel" className={input} value={person.phone} onChange={(e) => setP('phone', e.target.value)} placeholder="+233 XX XXX XXXX" />
            </div>
            <div>
              <label htmlFor="card" className={label}>Ghana Card number</label>
              <input id="card" className={input} value={person.ghanaCardId} onChange={(e) => setP('ghanaCardId', e.target.value)} placeholder="GHA-XXXXXXXXX-X" />
            </div>
            <div>
              <label htmlFor="education" className={label}>Education</label>
              <select id="education" className={input} value={person.education} onChange={(e) => setP('education', e.target.value as Farmer['education'])}>
                <option value="none">No formal schooling</option>
                <option value="primary">Primary / JHS</option>
                <option value="secondary">Secondary / SHS</option>
                <option value="tertiary">College or university</option>
              </select>
            </div>
            <div>
              <label htmlFor="experience" className={label}>Years of farming</label>
              <input id="experience" type="number" inputMode="numeric" min={0} className={input} value={person.farmingExperience} onChange={(e) => setP('farmingExperience', e.target.value)} />
            </div>
            <div>
              <label htmlFor="language" className={label}>Language you prefer</label>
              <select id="language" className={input} value={person.language} onChange={(e) => setP('language', e.target.value as Farmer['language'])}>
                <option value="en">English</option>
                <option value="tw">Twi</option>
                <option value="ee">Ewe</option>
                <option value="ha">Hausa</option>
                <option value="da">Dagbani</option>
              </select>
            </div>
          </div>
          <p className="text-xs text-gray-500">Your Ghana Card number confirms who you are. Suppliers never see it.</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <label className="flex items-start gap-3 p-3 bg-white border border-gray-200 rounded-lg cursor-pointer hover:border-green-400">
              <input type="checkbox" className="mt-1 h-4 w-4 text-green-600 rounded" checked={person.savingsGroup} onChange={(e) => setP('savingsGroup', e.target.checked)} />
              <span className="text-sm text-gray-800">I belong to a savings group (VSLA)</span>
            </label>
            <label className="flex items-start gap-3 p-3 bg-white border border-gray-200 rounded-lg cursor-pointer hover:border-green-400">
              <input type="checkbox" className="mt-1 h-4 w-4 text-green-600 rounded" checked={person.inCooperative} onChange={(e) => setP('inCooperative', e.target.checked)} />
              <span className="text-sm text-gray-800">I belong to a farmer group or cooperative</span>
            </label>
          </div>
          {person.inCooperative && (
            <div>
              <label htmlFor="coop" className={label}>Name of your group or cooperative</label>
              <input id="coop" className={input} value={person.cooperativeName} onChange={(e) => setP('cooperativeName', e.target.value)} />
            </div>
          )}
        </section>

        <section className="bg-gray-50 border border-gray-200 rounded-xl p-5 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900">Your farm</h2>
          <FarmFields value={farm} onChange={setFarm} idPrefix="reg" />
        </section>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 px-8 py-3.5 bg-green-600 hover:bg-green-700 text-white rounded-xl font-semibold shadow disabled:opacity-60"
          >
            <Save className="w-5 h-5" />
            {submitting ? 'Saving…' : 'Create my farm profile'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default FarmerRegistration;
