/*
  # Extension officer role

  A fourth kind of account. An extension officer works in the field with farmers. They see
  the same farmers, farms, evidence and ratings as the BlueRake team, but they only read:

    can   read farmers, farms, soil tests, satellite observations, field reviews, boundaries
          and ratings; read model farms; record a field visit (a farm review and, optionally,
          a soil test) through record_field_visit()
    cannot rate a farm, change a farmer or farm, verify field boundaries, approve suppliers,
          see supplies or repayments, add model farms, or change anyone's role

  Like admin, the role is never self-assigned: it is granted by inserting into user_roles by
  hand (see the README). Sign-up metadata cannot create it.

  Nothing here edits an existing policy. Officers get extra SELECT policies that sit beside
  the existing ones, and one function for the only thing they may write.
*/

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'extension_officer';

-- Optional link from a login to the officer's name in the extension_officers list, so a
-- field visit can say who made it.
ALTER TABLE extension_officers
  ADD COLUMN user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;

-- ============================================================
-- Role helpers
-- (Compared as text: a value added to an enum in this transaction cannot be used as a literal.)
-- ============================================================
CREATE FUNCTION is_extension_officer() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT COALESCE(public.current_app_role()::text = 'extension_officer', false) $$;

CREATE FUNCTION is_staff() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT public.is_admin() OR public.is_extension_officer() $$;

CREATE FUNCTION my_extension_officer_id() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT id FROM public.extension_officers WHERE user_id = auth.uid() $$;

-- ============================================================
-- Read access
-- ============================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'farmers', 'farmer_cooperatives', 'farms', 'farm_previous_crops', 'field_boundaries',
    'soil_tests', 'soil_test_crop_suitability', 'soil_test_fertilizer_plan',
    'satellite_observations', 'farm_reviews',
    'risk_assessments', 'risk_assessment_factors', 'risk_assessment_recommendations'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_extension_officer())',
      t || '_officer_read', t);
  END LOOP;
END $$;

-- Overall rating: the farmer, the team, officers and approved suppliers.
CREATE OR REPLACE VIEW farmer_overall_rating AS
SELECT c.*
  FROM farmer_overall_rating_calc c
 WHERE c.farmer_id = public.my_farmer_id() OR public.is_staff() OR public.is_approved_supplier();

-- ============================================================
-- Recording a field visit (the only thing an officer writes)
-- ============================================================
-- One transaction: the review, and a soil test when the officer took a sample.
-- p_review: reviewed_on?, expected_yield_t_ha, benchmark_yield_t_ha,
--           extension_compliance_score, pest_control_capacity, field_notes?
-- p_soil:   tested_on?, ph?, nitrogen?, phosphorus?, potassium?, organic_matter?, moisture?,
--           texture?, depth?, fertilizer_recommendation?
CREATE FUNCTION record_field_visit(p_farm_id uuid, p_review jsonb, p_soil jsonb DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_review uuid;
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.farms WHERE id = p_farm_id) THEN
    RAISE EXCEPTION 'That farm does not exist';
  END IF;

  INSERT INTO public.farm_reviews
    (farm_id, reviewed_on, extension_officer_id, expected_yield_t_ha, benchmark_yield_t_ha,
     extension_compliance_score, pest_control_capacity, field_notes)
  VALUES
    (p_farm_id,
     COALESCE(NULLIF(p_review->>'reviewed_on', '')::date, current_date),
     public.my_extension_officer_id(),
     (p_review->>'expected_yield_t_ha')::numeric,
     (p_review->>'benchmark_yield_t_ha')::numeric,
     (p_review->>'extension_compliance_score')::numeric,
     p_review->>'pest_control_capacity',
     NULLIF(btrim(p_review->>'field_notes'), ''))
  RETURNING id INTO v_review;

  IF p_soil IS NOT NULL AND p_soil <> '{}'::jsonb THEN
    INSERT INTO public.soil_tests
      (farm_id, tested_on, source, ph, nitrogen, phosphorus, potassium, organic_matter, moisture,
       texture, depth, fertilizer_recommendation)
    VALUES
      (p_farm_id,
       COALESCE(NULLIF(p_soil->>'tested_on', '')::date, current_date),
       'manual',
       NULLIF(p_soil->>'ph', '')::numeric,
       NULLIF(p_soil->>'nitrogen', '')::numeric,
       NULLIF(p_soil->>'phosphorus', '')::numeric,
       NULLIF(p_soil->>'potassium', '')::numeric,
       NULLIF(p_soil->>'organic_matter', '')::numeric,
       NULLIF(p_soil->>'moisture', '')::numeric,
       NULLIF(p_soil->>'texture', ''),
       NULLIF(p_soil->>'depth', ''),
       NULLIF(btrim(p_soil->>'fertilizer_recommendation'), ''));
  END IF;

  RETURN v_review;
END $$;

-- ============================================================
-- Privileges
-- ============================================================
REVOKE ALL ON FUNCTION is_extension_officer(), is_staff(), my_extension_officer_id(),
  record_field_visit(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_extension_officer(), is_staff(), my_extension_officer_id(),
  record_field_visit(uuid, jsonb, jsonb) TO authenticated;
