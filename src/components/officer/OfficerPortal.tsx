import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { getMyOfficerAccount, type OfficerAccount } from '../../services/officerService';
import CentralizedSystem from '../CentralizedSystem';

/** The extension officer's home. An officer who signed up by themselves waits here until approved. */
const OfficerPortal = () => {
  const [state, setState] = useState<{ account: OfficerAccount | null } | null>(null);

  useEffect(() => {
    getMyOfficerAccount()
      .then((account) => setState({ account }))
      .catch((e) => {
        toast.error(e instanceof Error ? e.message : 'We could not load your account.');
        setState({ account: null });
      });
  }, []);

  if (!state) {
    return <div className="min-h-[60vh] flex items-center justify-center text-gray-500">Loading your account…</div>;
  }

  if (state.account && !state.account.approved) {
    return (
      <div className="max-w-lg mx-auto my-20 bg-white rounded-xl shadow p-8 text-center">
        <h1 className="text-2xl font-bold text-gray-900">We are checking your details</h1>
        <p className="mt-3 text-gray-600">
          <strong>{state.account.name}</strong>
          {state.account.organisation ? ` of ${state.account.organisation}` : ''} is waiting for approval. We check every
          extension officer before they can see farmers, to protect the farmers who trust us with their details. You
          will be able to open the farmers list as soon as you are approved. Just sign in again.
        </p>
      </div>
    );
  }

  return <CentralizedSystem scope="officer" />;
};

export default OfficerPortal;
