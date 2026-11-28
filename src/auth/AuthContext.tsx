import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { loadRiskBands } from '../services/farmRepository';
import type { UserRole } from '../services/session';

export type { UserRole };

export interface SignUpInput {
  email: string;
  password: string;
  role: 'farmer' | 'supplier';
  fullName: string;
  phone: string;
  /** Suppliers only: the business name shown to farmers. */
  organisation?: string;
}

interface AuthState {
  loading: boolean;
  session: Session | null;
  role: UserRole | null;
  signIn: (email: string, password: string) => Promise<UserRole | null>;
  /** Returns true when the user is signed in straight away, false when they must confirm their email first. */
  signUp: (input: SignUpInput) => Promise<boolean>;
  signOut: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

export const homePathFor = (role: UserRole | null): string =>
  role === 'farmer' ? '/farmer' : role === 'supplier' ? '/supplier' : role === 'admin' ? '/admin' : '/';

async function fetchRole(): Promise<UserRole | null> {
  const { data, error } = await supabase.rpc('current_app_role');
  if (error) return null;
  return (data as UserRole | null) ?? null;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<UserRole | null>(null);

  useEffect(() => {
    let active = true;

    const apply = async (next: Session | null) => {
      if (!active) return;
      setSession(next);
      if (next) {
        const r = await fetchRole();
        if (!active) return;
        setRole(r);
        void loadRiskBands();
      } else {
        setRole(null);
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
    if (error) throw new Error(error.message);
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
    () => ({ loading, session, role, signIn, signUp, signOut, sendPasswordReset }),
    [loading, session, role, signIn, signUp, signOut, sendPasswordReset]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
