import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { loadRiskBands } from '../services/farmRepository';
import type { UserRole } from '../services/session';

export type { UserRole };

export interface SignUpInput {
  email: string;
  password: string;
  role: 'farmer' | 'supplier' | 'extension_officer';
  fullName: string;
  phone: string;
  /** Suppliers: the business name shown to farmers. Extension officers: their district office or employer. */
  organisation?: string;
}

interface AuthState {
  loading: boolean;
  session: Session | null;
  role: UserRole | null;
  /** Why a signed-in user has no role, in words they can act on. Null when there is no problem. */
  roleProblem: string | null;
  signIn: (email: string, password: string) => Promise<{ role: UserRole | null; problem: string | null }>;
  /** Returns true when the user is signed in straight away, false when they must confirm their email first. */
  signUp: (input: SignUpInput) => Promise<boolean>;
  signOut: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

const HOME_PATH: Record<UserRole, string> = {
  farmer: '/farmer',
  supplier: '/supplier',
  admin: '/admin',
  extension_officer: '/officer',
};

export const homePathFor = (role: UserRole | null): string => (role ? HOME_PATH[role] : '/');

interface RoleResult {
  role: UserRole | null;
  problem: string | null;
}

async function fetchRole(): Promise<RoleResult> {
  const { data, error } = await supabase.rpc('current_app_role');
  if (error) {
    const detail = `Details: ${[error.code, error.message].filter(Boolean).join(' · ')}`;
    const notFound = error.code === 'PGRST202' || /could not find the function|schema cache/i.test(error.message);
    const denied = /permission denied/i.test(error.message);
    return {
      role: null,
      problem: notFound
        ? `The database is missing the account check. Apply the latest database migration to this Supabase project, then sign in again. ${detail}`
        : denied
        ? `The database refused the account check. ${detail}`
        : `We could not check your account. ${detail}`,
    };
  }
  const role = (data as UserRole | null) ?? null;
  return {
    role,
    problem: role
      ? null
      : 'This account has no farmer or supplier profile attached. This happens when the account was created before the database was set up. Register a new account, or ask a BlueRake team member to attach a role.',
  };
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<UserRole | null>(null);
  const [roleProblem, setRoleProblem] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const apply = async (next: Session | null) => {
      if (!active) return;
      setSession(next);
      if (next) {
        setLoading(true); // hold the portals back until we know the role
        const r = await fetchRole();
        if (!active) return;
        setRole(r.role);
        setRoleProblem(r.problem);
        if (r.role) void loadRiskBands();
      } else {
        setRole(null);
        setRoleProblem(null);
      }
      setLoading(false);
    };

    supabase.auth.getSession().then(({ data }) => apply(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      // Defer: calling Supabase inside this callback can deadlock the auth client.
      setTimeout(() => void apply(next), 0);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);
    return fetchRole();
  }, []);

  const signUp = useCallback(async (input: SignUpInput) => {
    const { data, error } = await supabase.auth.signUp({
      email: input.email,
      password: input.password,
      options: {
        data: {
          role: input.role,
          full_name: input.fullName,
          phone: input.phone,
          organisation: input.organisation ?? '',
        },
      },
    });
    if (error) {
      if (/rate limit/i.test(error.message)) {
        throw new Error(
          'Too many sign-up emails have been sent in the last hour. Please wait a while and try again, or contact BlueRake.'
        );
      }
      if (/already registered|already been registered/i.test(error.message)) {
        throw new Error('There is already an account with this email. Try signing in instead.');
      }
      throw new Error(error.message);
    }
    return Boolean(data.session);
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/login`,
    });
    if (error) throw new Error(error.message);
  }, []);

  const value = useMemo(
    () => ({ loading, session, role, roleProblem, signIn, signUp, signOut, sendPasswordReset }),
    [loading, session, role, roleProblem, signIn, signUp, signOut, sendPasswordReset]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
