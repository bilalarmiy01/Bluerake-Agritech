import { supabase } from '../lib/supabase';

export type UserRole = 'farmer' | 'supplier' | 'admin' | 'extension_officer';

export interface SessionInfo {
  userId: string;
  email: string | undefined;
  role: UserRole | null;
}

/** The signed-in user and their role, read from the database (never from client-editable metadata). */
export async function getSessionInfo(): Promise<SessionInfo | null> {
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (!user) return null;
  const { data: role, error } = await supabase.rpc('current_app_role');
  if (error) throw new Error(`Could not read your role: ${error.message}`);
  return { userId: user.id, email: user.email, role: (role as UserRole | null) ?? null };
}
