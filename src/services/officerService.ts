import { supabase } from '../lib/supabase';

export interface OfficerAccount {
  userId: string;
  name: string;
  organisation: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  approved: boolean;
  createdAt: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const COLUMNS = 'user_id, name, organisation, contact_email, contact_phone, approved, created_at';

const toAccount = (r: Row): OfficerAccount => ({
  userId: r.user_id,
  name: r.name,
  organisation: r.organisation,
  contactEmail: r.contact_email,
  contactPhone: r.contact_phone,
  approved: Boolean(r.approved),
  createdAt: r.created_at,
});

/** The team's list of officers who signed up. Everyone else only ever sees their own row. */
export async function listOfficerAccounts(): Promise<OfficerAccount[]> {
  const { data, error } = await supabase
    .from('officer_accounts')
    .select(COLUMNS)
    .order('created_at', { ascending: false });
  if (error) throw new Error(`Loading officers: ${error.message}`);
  return (data ?? []).map(toAccount);
}

export async function setOfficerApproved(userId: string, approved: boolean): Promise<void> {
  const { error } = await supabase.rpc('admin_set_officer_approved', { p_user_id: userId, p_approved: approved });
  if (error) throw new Error(`Updating officer: ${error.message}`);
}

/**
 * The signed-in officer's own sign-up record. Null for an officer the team added by hand,
 * who needs no approval.
 */
export async function getMyOfficerAccount(): Promise<OfficerAccount | null> {
  const { data, error } = await supabase.from('officer_accounts').select(COLUMNS).maybeSingle();
  if (error) throw new Error(`Loading your account: ${error.message}`);
  return data ? toAccount(data) : null;
}
