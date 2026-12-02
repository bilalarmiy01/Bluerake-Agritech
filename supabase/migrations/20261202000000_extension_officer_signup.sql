/*
  # Extension officers can sign up, and wait for approval

  An officer signs up at /register?as=officer. Like a supplier, they can sign in straight away
  but see nothing until a team member approves them. Officer access includes every farmer's
  contact details, so the role is never active on sign-up alone.

  - officer_accounts: one row per self-registered officer (who they are, where they work,
    whether they are approved). Only the officer and the team can read it.
  - is_extension_officer() now also requires approval. Every officer read rule and
    record_field_visit() go through it, so a pending officer reads and writes nothing.
  - An officer granted by hand (a user_roles row with no officer_accounts row) still works:
    the team did that on purpose, so no approval step applies.
  - admin_set_officer_approved(): approves or suspends an officer, and on approval links their
    login to a name in extension_officers so their visits carry it.
*/

CREATE TABLE officer_accounts (
  user_id       uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name          text NOT NULL,
  organisation  text,
  contact_email text,
  contact_phone text,
  approved      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE officer_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON officer_accounts FROM anon;

CREATE POLICY officer_accounts_read ON officer_accounts FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY officer_accounts_admin_write ON officer_accounts FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- An approved officer, or one the team granted by hand.
CREATE OR REPLACE FUNCTION is_extension_officer() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(
    public.current_app_role()::text = 'extension_officer'
    AND COALESCE((SELECT a.approved FROM public.officer_accounts a WHERE a.user_id = auth.uid()), true),
    false)
$$;

-- Sign-up: farmer, supplier or extension officer. Admin can still only be granted by hand.
CREATE OR REPLACE FUNCTION handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_role text := new.raw_user_meta_data ->> 'role';
BEGIN
  IF v_role = 'supplier' THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (new.id, 'supplier');
    INSERT INTO public.suppliers (user_id, name, contact_email, contact_phone)
    VALUES (new.id,
            COALESCE(NULLIF(new.raw_user_meta_data ->> 'organisation', ''), NULLIF(new.raw_user_meta_data ->> 'full_name', ''), 'Unnamed supplier'),
            new.email,
            new.raw_user_meta_data ->> 'phone');
  ELSIF v_role = 'farmer' THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (new.id, 'farmer');
  ELSIF v_role = 'extension_officer' THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (new.id, 'extension_officer');
    INSERT INTO public.officer_accounts (user_id, name, organisation, contact_email, contact_phone)
    VALUES (new.id,
            COALESCE(NULLIF(btrim(new.raw_user_meta_data ->> 'full_name'), ''), 'Unnamed officer'),
            NULLIF(btrim(new.raw_user_meta_data ->> 'organisation'), ''),
            new.email,
            NULLIF(btrim(new.raw_user_meta_data ->> 'phone'), ''));
  END IF;
  RETURN new;
END $$;

-- Approve or suspend an officer.
CREATE FUNCTION admin_set_officer_approved(p_user_id uuid, p_approved boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_name text;
  v_id integer;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.officer_accounts SET approved = p_approved WHERE user_id = p_user_id RETURNING name INTO v_name;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such officer'; END IF;

  IF p_approved AND NOT EXISTS (SELECT 1 FROM public.extension_officers WHERE user_id = p_user_id) THEN
    -- Take over an existing, unclaimed entry with the same name; otherwise add one.
    UPDATE public.extension_officers SET user_id = p_user_id
     WHERE name = v_name AND user_id IS NULL
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      INSERT INTO public.extension_officers (name, user_id)
      VALUES (CASE WHEN EXISTS (SELECT 1 FROM public.extension_officers WHERE name = v_name)
                   THEN v_name || ' (' || left(p_user_id::text, 8) || ')' ELSE v_name END,
              p_user_id);
    END IF;
  END IF;
END $$;

REVOKE ALL ON FUNCTION admin_set_officer_approved(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_set_officer_approved(uuid, boolean) TO authenticated;
