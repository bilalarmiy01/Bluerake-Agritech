import React from 'react';
import type { FarmInput, FarmProfile } from '../../types';

export const REGIONS = [
  'Ahafo', 'Ashanti', 'Bono', 'Bono East', 'Central', 'Eastern', 'Greater Accra', 'North East',
  'Northern', 'Oti', 'Savannah', 'Upper East', 'Upper West', 'Volta', 'Western', 'Western North',
];

export const CROPS = ['Maize', 'Cocoa', 'Rice', 'Cassava', 'Yam', 'Plantain', 'Groundnuts', 'Oil Palm', 'Sorghum', 'Cowpea', 'Tomato'];

export const ZONES = ['Forest Zone', 'Transition Zone', 'Guinea Savanna', 'Coastal Savanna', 'Sudan Savanna'];

const PREVIOUS: { key: string; label: string }[] = [
  { key: 'maize', label: 'Maize' },
  { key: 'cassava', label: 'Cassava' },
  { key: 'yam', label: 'Yam' },
  { key: 'rice', label: 'Rice' },
  { key: 'plantain', label: 'Plantain' },
  { key: 'groundnuts', label: 'Groundnuts' },
  { key: 'cocoa', label: 'Cocoa' },
  { key: 'oilPalm', label: 'Oil palm' },
];

export interface FarmFormState {
  name: string;
  region: string;
  district: string;
  community: string;
  zone: string;
  farmSize: string;
  primaryCrop: string;
  landTenure: FarmInput['landTenure'];
  previousCrops: Record<string, boolean>;
  irrigation: boolean;
  machinery: boolean;
  rotatesCrops: boolean;
  certifiedSeed: boolean;
  fertilizerAccess: boolean;
  roadAccess: boolean;
  storage: boolean;
  // Not asked on this form; carried so editing a farm never resets them.
  tools: boolean;
  subsidies: boolean;
}

export const emptyFarmForm = (name = 'Main farm'): FarmFormState => ({
  name,
  region: '',
  district: '',
  community: '',
  zone: 'Forest Zone',
  farmSize: '',
  primaryCrop: 'Maize',
  landTenure: 'owned',
  previousCrops: {},
  irrigation: false,
  machinery: false,
  rotatesCrops: false,
  certifiedSeed: false,
  fertilizerAccess: false,
  roadAccess: false,
  storage: false,
  tools: false,
  subsidies: false,
});

/** A suggested name for the farmer's next farm. */
export const nextFarmName = (existing: string[]): string => {
  for (let i = existing.length + 1; i < existing.length + 50; i++) {
    const candidate = i === 1 ? 'Main farm' : `Farm ${i}`;
    if (!existing.includes(candidate)) return candidate;
  }
  return `Farm ${existing.length + 1}`;
};

export function farmFormFromProfile(fp: FarmProfile): FarmFormState {
  const f = fp.farmer;
  const ext = f.extendedData;
  return {
    name: fp.farmName,
    region: f.location.region,
    district: f.location.district,
    community: f.location.community ?? '',
    zone: f.location.agroEcologicalZone || 'Forest Zone',
    farmSize: String(f.farmSize),
    primaryCrop: ext?.primaryCrop || 'Maize',
    landTenure: ext?.landTenure ?? 'owned',
    previousCrops: { ...(ext?.cropManagement.previousCrops ?? {}) },
    irrigation: f.irrigationAccess,
    machinery: f.mechanisationAccess,
    rotatesCrops: ext?.cropManagement.practicesCropRotation ?? false,
    certifiedSeed: ext?.inputAccess.qualitySeeds ?? false,
    fertilizerAccess: ext?.inputAccess.fertilizer ?? false,
    roadAccess: ext?.infrastructure.roadAccess ?? false,
    storage: ext?.infrastructure.storageFacilities ?? false,
    tools: ext?.inputAccess.tools ?? false,
    subsidies: ext?.inputAccess.subsidies ?? false,
  };
}

/** A sentence a farmer can act on, or null when the form is complete. */
export function validateFarmForm(f: FarmFormState): string | null {
  if (!f.name.trim()) return 'Please give this farm a name.';
  if (!f.region) return 'Please choose the region this farm is in.';
  if (!f.district.trim()) return 'Please enter the district this farm is in.';
  const size = Number(f.farmSize);
  if (!size || size <= 0) return 'Please enter the size of this farm.';
  return null;
}

export function toFarmInput(f: FarmFormState, id?: string): FarmInput {
  const flags = f.previousCrops;
  return {
    id,
    name: f.name.trim(),
    sizeHa: Number(f.farmSize),
    region: f.region,
    district: f.district.trim(),
    community: f.community.trim(),
    agroEcologicalZone: f.zone,
    landTenure: f.landTenure,
    primaryCrop: f.primaryCrop,
    irrigationAccess: f.irrigation,
    mechanisationAccess: f.machinery,
    practicesCropRotation: f.rotatesCrops,
    qualitySeeds: f.certifiedSeed,
    fertilizerAccess: f.fertilizerAccess,
    tools: f.tools,
    subsidies: f.subsidies,
    roadAccess: f.roadAccess,
    storageFacilities: f.storage,
    previousCrops: {
      cocoa: !!flags.cocoa, maize: !!flags.maize, rice: !!flags.rice, cassava: !!flags.cassava,
      yam: !!flags.yam, plantain: !!flags.plantain, groundnuts: !!flags.groundnuts, oilPalm: !!flags.oilPalm,
    },
  };
}

const input =
  'w-full px-3 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 bg-white';
const label = 'block text-sm font-medium text-gray-700 mb-1';

interface Props {
  value: FarmFormState;
  onChange: (next: FarmFormState) => void;
  /** Ask for a name. The first farm is called "Main farm" without asking. */
  showName?: boolean;
  /** Prefix so two forms on a page never share element ids. */
  idPrefix?: string;
}

/** The questions about one farm. Used for registration, adding a farm and changing a farm. */
const FarmFields: React.FC<Props> = ({ value, onChange, showName = false, idPrefix = 'farm' }) => {
  const set = <K extends keyof FarmFormState>(key: K, v: FarmFormState[K]) => onChange({ ...value, [key]: v });
  const id = (s: string) => `${idPrefix}-${s}`;

  const check = (key: keyof FarmFormState, text: string) => (
    <label className="flex items-start gap-3 p-3 bg-white border border-gray-200 rounded-lg cursor-pointer hover:border-green-400">
      <input
        type="checkbox"
        className="mt-1 h-4 w-4 text-green-600 rounded"
        checked={value[key] as boolean}
        onChange={(e) => set(key, e.target.checked as never)}
      />
      <span className="text-sm text-gray-800">{text}</span>
    </label>
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {showName && (
          <div className="sm:col-span-3">
            <label htmlFor={id('name')} className={label}>Name of this farm</label>
            <input id={id('name')} className={input} value={value.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. River field" />
            <span className="text-xs text-gray-500">A name that helps you tell your farms apart.</span>
          </div>
        )}
        <div>
          <label htmlFor={id('region')} className={label}>Region</label>
          <select id={id('region')} className={input} value={value.region} onChange={(e) => set('region', e.target.value)}>
            <option value="">Choose region</option>
            {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={id('district')} className={label}>District</label>
          <input id={id('district')} className={input} value={value.district} onChange={(e) => set('district', e.target.value)} placeholder="e.g. Ejura-Sekyedumase" />
        </div>
        <div>
          <label htmlFor={id('community')} className={label}>Village or town <span className="text-gray-400">(optional)</span></label>
          <input id={id('community')} className={input} value={value.community} onChange={(e) => set('community', e.target.value)} />
        </div>
        <div>
          <label htmlFor={id('zone')} className={label}>Farming zone</label>
          <select id={id('zone')} className={input} value={value.zone} onChange={(e) => set('zone', e.target.value)}>
            {ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={id('size')} className={label}>Farm size (hectares)</label>
          <input id={id('size')} type="number" inputMode="decimal" min={0} step="0.1" className={input} value={value.farmSize} onChange={(e) => set('farmSize', e.target.value)} />
          <span className="text-xs text-gray-500">1 hectare is about 2.5 acres.</span>
        </div>
        <div>
          <label htmlFor={id('crop')} className={label}>Main crop</label>
          <select id={id('crop')} className={input} value={value.primaryCrop} onChange={(e) => set('primaryCrop', e.target.value)}>
            {CROPS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="sm:col-span-3">
          <label htmlFor={id('tenure')} className={label}>How do you hold this land?</label>
          <select id={id('tenure')} className={input} value={value.landTenure} onChange={(e) => set('landTenure', e.target.value as FarmFormState['landTenure'])}>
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
            <label key={p.key} className={`px-3 py-1.5 rounded-full border text-sm cursor-pointer ${value.previousCrops[p.key] ? 'bg-green-600 border-green-600 text-white' : 'bg-white border-gray-300 text-gray-700 hover:border-green-400'}`}>
              <input type="checkbox" className="sr-only" checked={!!value.previousCrops[p.key]} onChange={(e) => set('previousCrops', { ...value.previousCrops, [p.key]: e.target.checked })} />
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <p className={label}>What you have on this farm</p>
        <p className="text-xs text-gray-500 mb-2">Tick everything that is true. A better-equipped farm gets a better rating.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {check('irrigation', 'I can water my crops (irrigation)')}
          {check('machinery', 'I can use a tractor or other machinery')}
          {check('rotatesCrops', 'I rotate my crops from season to season')}
          {check('certifiedSeed', 'I plant certified seed')}
          {check('fertilizerAccess', 'I can get fertilizer when I need it')}
          {check('roadAccess', 'A vehicle can reach this farm by road')}
          {check('storage', 'I have a place to store my harvest')}
        </div>
      </div>
    </div>
  );
};

export default FarmFields;
