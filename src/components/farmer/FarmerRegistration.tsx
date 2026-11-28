import React, { useState } from 'react';
import { Save } from 'lucide-react';
import toast from 'react-hot-toast';
import { centralIntelligence } from '../../services/centralIntelligence';
import type { Farmer } from '../../types';
import { useAuth } from '../../auth/AuthContext';

const REGIONS = [
  'Ahafo', 'Ashanti', 'Bono', 'Bono East', 'Central', 'Eastern', 'Greater Accra', 'North East',
  'Northern', 'Oti', 'Savannah', 'Upper East', 'Upper West', 'Volta', 'Western', 'Western North',
];

const CROPS = ['Maize', 'Cocoa', 'Rice', 'Cassava', 'Yam', 'Plantain', 'Groundnuts', 'Oil Palm', 'Sorghum', 'Cowpea', 'Tomato'];

const ZONES = ['Forest Zone', 'Transition Zone', 'Guinea Savanna', 'Coastal Savanna', 'Sudan Savanna'];

const PREVIOUS: { key: keyof NonNullable<Farmer['extendedData']>['cropManagement']['previousCrops']; label: string }[] = [
  { key: 'maize', label: 'Maize' },
  { key: 'cassava', label: 'Cassava' },
  { key: 'yam', label: 'Yam' },
  { key: 'rice', label: 'Rice' },
  { key: 'plantain', label: 'Plantain' },
  { key: 'groundnuts', label: 'Groundnuts' },
  { key: 'cocoa', label: 'Cocoa' },
  { key: 'oilPalm', label: 'Oil palm' },
];

interface FormState {
  fullName: string;
  age: string;
  gender: Farmer['gender'];
  phone: string;
  ghanaCardId: string;
  education: Farmer['education'];
  farmingExperience: string;
  language: Farmer['language'];
  region: string;
  district: string;
  community: string;
  zone: string;
  farmSize: string;
  primaryCrop: string;
  landTenure: 'owned' | 'lease' | 'sharecrop';
  irrigation: boolean;
  machinery: boolean;
  rotatesCrops: boolean;
  certifiedSeed: boolean;
  fertilizerAccess: boolean;
  roadAccess: boolean;
  storage: boolean;
  inCooperative: boolean;
  cooperativeName: string;
  savingsGroup: boolean;
  previousCrops: Record<string, boolean>;
}

const initialState = (phone: string): FormState => ({
  fullName: '',
  age: '',
  gender: 'male',
  phone,
  ghanaCardId: '',
  education: 'primary',
  farmingExperience: '',
  language: 'en',
  region: '',
  district: '',
  community: '',
  zone: 'Forest Zone',
  farmSize: '',
  primaryCrop: 'Maize',
  landTenure: 'owned',
  irrigation: false,
  machinery: false,
  rotatesCrops: false,
  certifiedSeed: false,
  fertilizerAccess: false,
  roadAccess: false,
  storage: false,
  inCooperative: false,
  cooperativeName: '',
  savingsGroup: false,
  previousCrops: {},
});

const input =
  'w-full px-3 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 bg-white';
const label = 'block text-sm font-medium text-gray-700 mb-1';

interface Props {
  onRegistered: () => void;
}

const FarmerRegistration: React.FC<Props> = ({ onRegistered }) => {
  const auth = useAuth();
  const meta = auth.session?.user.user_metadata as { full_name?: string; phone?: string } | undefined;
  const [form, setForm] = useState<FormState>(() => ({
    ...initialState(meta?.phone ?? ''),
    fullName: meta?.full_name ?? '',
  }));
  const [submitting, setSubmitting] = useState(false);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const size = Number(form.farmSize);
    const age = Number(form.age);
    if (!form.fullName.trim()) return void toast.error('Please enter your full name.');
    if (!age || age < 16 || age > 110) return void toast.error('Please enter your age.');
    if (!form.phone.trim()) return void toast.error('Please enter your phone number.');
    if (!form.ghanaCardId.trim()) return void toast.error('Please enter your Ghana Card number.');
    if (!form.region) return void toast.error('Please choose the region your farm is in.');
    if (!form.district.trim()) return void toast.error('Please enter the district your farm is in.');
    if (!size || size <= 0) return void toast.error('Please enter the size of your farm.');

    setSubmitting(true);
    try {
      const flags = form.previousCrops;
      await centralIntelligence.registerFarmer({
        fullName: form.fullName,
        age,
        gender: form.gender,
        education: form.education,
        farmingExperience: Number(form.farmingExperience) || 0,
        phone: form.phone,
        email: auth.session?.user.email,
        ghanaCardId: form.ghanaCardId,
        language: form.language,
        farmSize: size,
        irrigationAccess: form.irrigation,
        mechanisationAccess: form.machinery,
        location: {
          latitude: 0,
          longitude: 0,
          region: form.region,
          district: form.district,
          community: form.community,
          agroEcologicalZone: form.zone,
        },
        extendedData: {
          primaryCrop: form.primaryCrop,
          landTenure: form.landTenure,
          cropManagement: {
            practicesCropRotation: form.rotatesCrops,
            previousCrops: {
              cocoa: !!flags.cocoa, maize: !!flags.maize, rice: !!flags.rice, cassava: !!flags.cassava,
              yam: !!flags.yam, plantain: !!flags.plantain, groundnuts: !!flags.groundnuts, oilPalm: !!flags.oilPalm,
            },
          },
          inputAccess: { qualitySeeds: form.certifiedSeed, fertilizer: form.fertilizerAccess, tools: false, subsidies: false },
          infrastructure: { roadAccess: form.roadAccess, irrigationSystem: form.irrigation, storageFacilities: form.storage },
          socialFinancial: {
            cooperativeMember: form.inCooperative,
            cooperativeName: form.inCooperative ? form.cooperativeName : '',
            vslaMember: form.savingsGroup,
            offFarmIncome: false,
            hasSavings: form.savingsGroup,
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

  const check = (key: keyof FormState, text: string, hint?: string) => (
    <label className="flex items-start gap-3 p-3 bg-white border border-gray-200 rounded-lg cursor-pointer hover:border-green-400">
      <input
        type="checkbox"
        className="mt-1 h-4 w-4 text-green-600 rounded"
        checked={form[key] as boolean}
        onChange={(e) => set(key, e.target.checked as never)}
      />
      <span>
        <span className="text-sm text-gray-800">{text}</span>
        {hint && <span className="block text-xs text-gray-500">{hint}</span>}
      </span>
    </label>
  );

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <h1 className="text-2xl md:text-3xl font-bold text-gray-900">Tell us about you and your farm</h1>
      <p className="mt-2 text-gray-600">
        This takes about five minutes. We use it to show suppliers a clear picture of your farm, so they can offer you
        seed, fertilizer and tools.
      </p>

      <form onSubmit={handleSubmit} className="mt-8 space-y-8">
        <section className="bg-gray-50 border border-gray-200 rounded-xl p-5 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900">About you</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="fullName" className={label}>Full name</label>
              <input id="fullName" className={input} value={form.fullName} onChange={(e) => set('fullName', e.target.value)} placeholder="e.g. Kofi Mensah" />
            </div>
            <div>
              <label htmlFor="age" className={label}>Age</label>
              <input id="age" type="number" inputMode="numeric" min={16} max={110} className={input} value={form.age} onChange={(e) => set('age', e.target.value)} />
            </div>
            <div>
              <label htmlFor="gender" className={label}>Gender</label>
              <select id="gender" className={input} value={form.gender} onChange={(e) => set('gender', e.target.value as Farmer['gender'])}>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label htmlFor="phone" className={label}>Phone number</label>
              <input id="phone" type="tel" className={input} value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+233 XX XXX XXXX" />
            </div>
            <div>
              <label htmlFor="card" className={label}>Ghana Card number</label>
              <input id="card" className={input} value={form.ghanaCardId} onChange={(e) => set('ghanaCardId', e.target.value)} placeholder="GHA-XXXXXXXXX-X" />
            </div>
            <div>
              <label htmlFor="education" className={label}>Education</label>
              <select id="education" className={input} value={form.education} onChange={(e) => set('education', e.target.value as Farmer['education'])}>
                <option value="none">No formal schooling</option>
                <option value="primary">Primary / JHS</option>
                <option value="secondary">Secondary / SHS</option>
                <option value="tertiary">College or university</option>
              </select>
            </div>
            <div>
              <label htmlFor="experience" className={label}>Years of farming</label>
              <input id="experience" type="number" inputMode="numeric" min={0} className={input} value={form.farmingExperience} onChange={(e) => set('farmingExperience', e.target.value)} />
            </div>
            <div>
              <label htmlFor="language" className={label}>Language you prefer</label>
              <select id="language" className={input} value={form.language} onChange={(e) => set('language', e.target.value as Farmer['language'])}>
                <option value="en">English</option>
                <option value="tw">Twi</option>
                <option value="ee">Ewe</option>
                <option value="ha">Hausa</option>
                <option value="da">Dagbani</option>
              </select>
            </div>
          </div>
          <p className="text-xs text-gray-500">
            Your Ghana Card number confirms who you are. Suppliers never see it.
          </p>
        </section>

        <section className="bg-gray-50 border border-gray-200 rounded-xl p-5 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900">Your farm</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="region" className={label}>Region</label>
              <select id="region" className={input} value={form.region} onChange={(e) => set('region', e.target.value)}>
                <option value="">Choose region</option>
                {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="district" className={label}>District</label>
              <input id="district" className={input} value={form.district} onChange={(e) => set('district', e.target.value)} placeholder="e.g. Ejura-Sekyedumase" />
            </div>
            <div>
              <label htmlFor="community" className={label}>Village or town <span className="text-gray-400">(optional)</span></label>
              <input id="community" className={input} value={form.community} onChange={(e) => set('community', e.target.value)} />
            </div>
            <div>
              <label htmlFor="zone" className={label}>Farming zone</label>
              <select id="zone" className={input} value={form.zone} onChange={(e) => set('zone', e.target.value)}>
                {ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="size" className={label}>Farm size (hectares)</label>
              <input id="size" type="number" inputMode="decimal" min={0} step="0.1" className={input} value={form.farmSize} onChange={(e) => set('farmSize', e.target.value)} />
              <span className="text-xs text-gray-500">1 hectare is about 2.5 acres.</span>
            </div>
            <div>
              <label htmlFor="crop" className={label}>Main crop</label>
              <select id="crop" className={input} value={form.primaryCrop} onChange={(e) => set('primaryCrop', e.target.value)}>
                {CROPS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="tenure" className={label}>How do you hold the land?</label>
              <select id="tenure" className={input} value={form.landTenure} onChange={(e) => set('landTenure', e.target.value as FormState['landTenure'])}>
                <option value="owned">I own it, or it is family or customary land</option>
                <option value="lease">I rent it</option>
                <option value="sharecrop">I share the harvest with the landowner</option>
              </select>
            </div>
          </div>
          <fieldset>
            <legend className={label}>Crops you have grown on this land before</legend>
            <div className="flex flex-wrap gap-2">
              {PREVIOUS.map((p) => (
                <label key={p.key} className={`px-3 py-1.5 rounded-full border text-sm cursor-pointer ${form.previousCrops[p.key] ? 'bg-green-600 border-green-600 text-white' : 'bg-white border-gray-300 text-gray-700 hover:border-green-400'}`}>
                  <input type="checkbox" className="sr-only" checked={!!form.previousCrops[p.key]} onChange={(e) => set('previousCrops', { ...form.previousCrops, [p.key]: e.target.checked })} />
                  {p.label}
                </label>
              ))}
            </div>
          </fieldset>
        </section>

        <section className="bg-gray-50 border border-gray-200 rounded-xl p-5 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900">What you have on your farm</h2>
          <p className="text-sm text-gray-600">Tick everything that is true. A better-equipped farm gets a better rating.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {check('irrigation', 'I can water my crops (irrigation)')}
            {check('machinery', 'I can use a tractor or other machinery')}
            {check('rotatesCrops', 'I rotate my crops from season to season')}
            {check('certifiedSeed', 'I plant certified seed')}
            {check('fertilizerAccess', 'I can get fertilizer when I need it')}
            {check('roadAccess', 'A vehicle can reach my farm by road')}
            {check('storage', 'I have a place to store my harvest')}
            {check('savingsGroup', 'I belong to a savings group (VSLA)')}
            {check('inCooperative', 'I belong to a farmer group or cooperative')}
          </div>
          {form.inCooperative && (
            <div>
              <label htmlFor="coop" className={label}>Name of your group or cooperative</label>
              <input id="coop" className={input} value={form.cooperativeName} onChange={(e) => set('cooperativeName', e.target.value)} />
            </div>
          )}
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
