import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { homePathFor, useAuth, type UserRole } from './AuthContext';

/**
 * Only lets the given role through. Everyone else is sent where they belong:
 * signed-out visitors to sign in, signed-in users to their own portal.
 */
const RequireRole: React.FC<{ role: UserRole; children: React.ReactNode }> = ({ role, children }) => {
  const auth = useAuth();
  const location = useLocation();

  if (auth.loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-gray-500">Loading your account…</div>
    );
  }
  if (!auth.session) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  if (auth.role === null) {
    return (
      <div className="max-w-md mx-auto my-24 bg-white rounded-xl shadow p-8 text-center">
        <h1 className="text-xl font-bold text-gray-900">Your account is not ready yet</h1>
        <p className="mt-2 text-gray-600">
          We could not find a farmer or supplier profile for {auth.session.user.email}. Please sign out and register
          again, or contact BlueRake support.
        </p>
        <button
          onClick={() => void auth.signOut()}
          className="mt-6 px-4 py-2 rounded-lg bg-green-600 text-white font-medium hover:bg-green-700"
        >
          Sign out
        </button>
      </div>
    );
  }
  if (auth.role !== role) {
    return <Navigate to={homePathFor(auth.role)} replace />;
  }
  return <>{children}</>;
};

export default RequireRole;
