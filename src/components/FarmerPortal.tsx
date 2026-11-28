import React, { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { centralIntelligence, type FarmerIntelligenceProfile } from '../services/centralIntelligence';
import FarmerRegistration from './farmer/FarmerRegistration';
import FarmerDashboard from './farmer/FarmerDashboard';

/**
 * The farmer's own space. A new farmer sees one thing, a short form about their
 * farm. A registered farmer sees how ready their farm is, plus offers and repayments.
 */
const FarmerPortal: React.FC = () => {
  const [profile, setProfile] = useState<FarmerIntelligenceProfile | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const location = useLocation();

  // "BlueRake" in the header means home: back to the top of the dashboard.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.key]);

  const load = useCallback(async () => {
    try {
      setError(null);
      setProfile((await centralIntelligence.getMyProfile()) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not load your profile.');
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (profile === undefined) {
    return <div className="min-h-[60vh] flex items-center justify-center text-gray-500">Loading…</div>;
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 via-emerald-50/60 to-slate-100 pb-16">
      {error && (
        <div className="max-w-3xl mx-auto px-4 pt-6">
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
            {error}{' '}
            <button className="underline font-medium" onClick={() => void load()}>
              Try again
            </button>
          </div>
        </div>
      )}
      {profile ? <FarmerDashboard profile={profile} onChanged={() => void load()} /> : !error && <FarmerRegistration onRegistered={() => void load()} />}
    </div>
  );
};

export default FarmerPortal;
