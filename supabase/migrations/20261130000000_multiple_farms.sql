/*
# Several farms per farmer

A farmer can have more than one farm. Evidence (soil, satellite, extension review, field
map) already hangs off a farm. This migration moves the RATING onto the farm too, so each
farm is rated on its own evidence, and derives the farmer's overall rating from their farms.

## Changes
1. farms: drop the one-farm-per-farmer limit; add a name so a farmer can tell farms apart
   (unique per farmer).
2. risk_assessments: now belong to a farm (farm_id) instead of a farmer. The farmer is found
   through the farm, so farmer_id is dropped (keeping both would break third normal form).
   Each assessment also records the farm size it was based on, so editing a farm's size
   later cannot change an old rating's weight.
3. Overall rating (derived, never stored): the latest rating of each rated farm, averaged
   weighted by the farm size at rating time. Suggested credit limits and profit capacity add up.
   The longest period is the size-weighted average, rounded.
4. A farmer cannot delete a farm that has been rated (they could otherwise delete a weak farm
   to lift their overall rating). The team can.
5. Rewrites everything that read the old risk_assessments.farmer_id: policies, the supplier
   directory, the farm report, create_supply_offer, and admin_save_rating (now takes a farm).
*/

-- ============================================================
-- 1. FARMS
-- ============================================================
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c
    FROM pg_constraint
   WHERE conrelid = 'public.farms'::regclass AND contype = 'u'
     AND conkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = 'public.farms'::regclass AND attname = 'farmer_id')];
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.farms DROP CONSTRAINT %I', c);
  END IF;
END $$;

ALTER TABLE farms ADD COLUMN name text NOT NULL DEFAULT 'Main farm' CHECK (length(trim(name)) > 0);
ALTER TABLE farms ADD CONSTRAINT farms_farmer_id_name_key UNIQUE (farmer_id, name);
CREATE INDEX ix_farms_farmer ON farms(farmer_id);

-- ============================================================
-- 2. RATINGS BELONG TO A FARM
-- ============================================================
ALTER TABLE risk_assessments ADD COLUMN farm_id uuid REFERENCES farms(id) ON DELETE CASCADE;
ALTER TABLE risk_assessments ADD COLUMN farm_size_ha numeric(8, 2);

UPDATE risk_assessments a
   SET farm_id = f.id, farm_size_ha = f.size_ha
  FROM farms f
 WHERE f.farmer_id = a.farmer_id;

-- A rating whose farmer has no farm cannot be placed anywhere.
DELETE FROM risk_assessments WHERE farm_id IS NULL;

ALTER TABLE risk_assessments ALTER COLUMN farm_id SET NOT NULL;
ALTER TABLE risk_assessments ALTER COLUMN farm_size_ha SET NOT NULL;
ALTER TABLE risk_assessments ADD CONSTRAINT risk_assessments_farm_size_check CHECK (farm_size_ha >= 0);
CREATE INDEX ix_assessments_farm ON risk_assessments(farm_id, assessed_at DESC);

-- Everything that referenced risk_assessments.farmer_id has to go first.
DROP POLICY assessments_read ON risk_assessments;
DROP POLICY assessment_factors_read ON risk_assessment_factors;
DROP POLICY assessment_recs_read ON risk_assessment_recommendations;
DROP VIEW supplier_farmer_directory;
DROP FUNCTION supplier_farm_report(uuid, text);
DROP FUNCTION admin_save_rating(uuid, jsonb);

ALTER TABLE risk_assessments DROP COLUMN farmer_id;

CREATE FUNCTION farm_is_rated(p_farm_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.risk_assessments WHERE farm_id = p_farm_id) $$;
REVOKE ALL ON FUNCTION farm_is_rated(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION farm_is_rated(uuid) TO authenticated;

CREATE POLICY assessments_read ON risk_assessments FOR SELECT TO authenticated
  USING (public.owns_farm(farm_id) OR public.is_admin());
CREATE POLICY assessment_factors_read ON risk_assessment_factors FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.risk_assessments a WHERE a.id = assessment_id AND (public.owns_farm(a.farm_id) OR public.is_admin())));
CREATE POLICY assessment_recs_read ON risk_assessment_recommendations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.risk_assessments a WHERE a.id = assessment_id AND (public.owns_farm(a.farm_id) OR public.is_admin())));

-- A farmer may add and edit their farms, but not delete one that has been rated.
DROP POLICY farms_rw ON farms;
CREATE POLICY farms_insert ON farms FOR INSERT TO authenticated
  WITH CHECK (farmer_id = public.my_farmer_id() OR public.is_admin());
CREATE POLICY farms_update ON farms FOR UPDATE TO authenticated
  USING (farmer_id = public.my_farmer_id() OR public.is_admin())
  WITH CHECK (farmer_id = public.my_farmer_id() OR public.is_admin());
CREATE POLICY farms_delete ON farms FOR DELETE TO authenticated
  USING (public.is_admin() OR (farmer_id = public.my_farmer_id() AND NOT public.farm_is_rated(id)));

-- ============================================================
-- 3. OVERALL RATING (derived)
-- ============================================================
-- Not readable by app users; exposed only through the filtered view below.
CREATE VIEW farmer_overall_rating_calc AS
WITH latest AS (
  SELECT DISTINCT ON (a.farm_id) a.*
    FROM risk_assessments a
   ORDER BY a.farm_id, a.assessed_at DESC
),
agg AS (
  SELECT f.farmer_id,
         CASE WHEN SUM(l.farm_size_ha) > 0 THEN SUM(l.score * l.farm_size_ha) / SUM(l.farm_size_ha) ELSE AVG(l.score) END AS raw_score,
         CASE WHEN SUM(l.farm_size_ha) > 0 THEN SUM(l.repayment_period_months * l.farm_size_ha) / SUM(l.farm_size_ha)
              ELSE AVG(l.repayment_period_months) END AS raw_period,
         SUM(l.recommended_credit_limit_ghs) AS recommended_credit_limit_ghs,
         SUM(l.profit_capacity_ghs) AS profit_capacity_ghs,
         MAX(l.assessed_at) AS assessed_at,
         COUNT(*)::int AS rated_farms
    FROM latest l JOIN farms f ON f.id = l.farm_id
   GROUP BY f.farmer_id
)
SELECT a.farmer_id,
       round(a.raw_score, 2) AS score,
       public.risk_band_for(a.raw_score) AS risk_band,
       a.recommended_credit_limit_ghs,
       a.profit_capacity_ghs,
       GREATEST(round(a.raw_period)::int, 1) AS repayment_period_months,
       a.assessed_at,
       a.rated_farms,
       (SELECT COUNT(*) FROM farms x WHERE x.farmer_id = a.farmer_id)::int AS total_farms
  FROM agg a;

REVOKE ALL ON farmer_overall_rating_calc FROM PUBLIC, anon, authenticated;

-- A farmer sees their own; the team and approved suppliers see everyone's.
CREATE VIEW farmer_overall_rating AS
SELECT c.*
  FROM farmer_overall_rating_calc c
 WHERE c.farmer_id = public.my_farmer_id() OR public.is_admin() OR public.is_approved_supplier();

REVOKE ALL ON farmer_overall_rating FROM anon;
GRANT SELECT ON farmer_overall_rating TO authenticated;

-- ============================================================
-- 4. SUPPLIER DIRECTORY (one row per farmer, overall rating)
-- ============================================================
CREATE VIEW supplier_farmer_directory AS
SELECT
  f.id AS farmer_id, f.ghfa_number, f.full_name, f.gender, f.farming_experience_years,
  tot.size_ha, tot.crops AS primary_crop, tot.farms_count,
  d.name AS district, r.name AS region, z.name AS agro_zone,
  o.rated_farms, o.score, o.risk_band, o.assessed_at,
  o.recommended_credit_limit_ghs, o.repayment_period_months,
  COALESCE(rr.supplies_delivered, 0) AS supplies_delivered,
  COALESCE(rr.supplies_repaid, 0) AS supplies_repaid,
  COALESCE(rr.supplies_defaulted, 0) AS supplies_defaulted,
  COALESCE(rr.outstanding_ghs, 0) AS outstanding_ghs
FROM farmers f
JOIN farmer_overall_rating_calc o ON o.farmer_id = f.id
JOIN LATERAL (
  SELECT SUM(fm.size_ha) AS size_ha, COUNT(*)::int AS farms_count, string_agg(DISTINCT c.name, ', ') AS crops
    FROM farms fm LEFT JOIN crops c ON c.id = fm.primary_crop_id
   WHERE fm.farmer_id = f.id
) tot ON true
LEFT JOIN LATERAL (
  SELECT * FROM farms m WHERE m.farmer_id = f.id ORDER BY m.size_ha DESC, m.created_at LIMIT 1
) main ON true
LEFT JOIN districts d ON d.id = main.district_id
LEFT JOIN regions r ON r.id = d.region_id
LEFT JOIN agro_zones z ON z.id = main.agro_zone_id
LEFT JOIN farmer_repayment_record rr ON rr.farmer_id = f.id
WHERE public.is_admin() OR public.is_approved_supplier();

REVOKE ALL ON supplier_farmer_directory FROM anon;
GRANT SELECT ON supplier_farmer_directory TO authenticated;

-- ============================================================
-- 5. FARM REPORT (all of the farmer's farms)
-- ============================================================
CREATE FUNCTION supplier_farm_report(p_farmer_id uuid, p_action text DEFAULT 'viewed') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_supplier uuid := public.my_supplier_id();
  v_share_contact boolean := false;
  v_result jsonb;
BEGIN
  IF NOT (public.is_admin() OR public.is_approved_supplier()) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;
  IF p_action NOT IN ('viewed', 'report_downloaded') THEN
    RAISE EXCEPTION 'Invalid action';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.farmer_overall_rating_calc WHERE farmer_id = p_farmer_id) THEN
    RAISE EXCEPTION 'Farmer has not been rated yet';
  END IF;

  IF v_supplier IS NOT NULL THEN
    INSERT INTO public.supplier_views (supplier_id, farmer_id, action)
    VALUES (v_supplier, p_farmer_id, p_action);
    v_share_contact := EXISTS (
      SELECT 1 FROM public.supplies
       WHERE supplier_id = v_supplier AND farmer_id = p_farmer_id AND state IN ('accepted', 'delivered'));
  END IF;

  SELECT jsonb_build_object(
    'generatedAt', now(),
    'farmer', jsonb_build_object(
      'id', f.id, 'ghfaNumber', f.ghfa_number, 'fullName', f.full_name, 'gender', f.gender,
      'birthYear', f.birth_year, 'education', f.education_level,
      'farmingExperienceYears', f.farming_experience_years, 'language', f.language,
      'vslaMember', f.vsla_member, 'offFarmIncome', f.off_farm_income,
      'hasSavings', f.has_savings, 'familySupport', f.family_support,
      'contact', CASE WHEN v_share_contact OR public.is_admin()
                      THEN jsonb_build_object('phone', f.phone, 'email', f.email) END,
      'cooperatives', COALESCE((SELECT jsonb_agg(c.name ORDER BY c.name)
                                  FROM public.farmer_cooperatives fc JOIN public.cooperatives c ON c.id = fc.cooperative_id
                                 WHERE fc.farmer_id = f.id), '[]'::jsonb)),
    'rating', (SELECT jsonb_build_object(
        'score', o.score, 'riskBand', o.risk_band, 'assessedAt', o.assessed_at,
        'recommendedCreditLimitGhs', o.recommended_credit_limit_ghs, 'profitCapacityGhs', o.profit_capacity_ghs,
        'repaymentPeriodMonths', o.repayment_period_months,
        'farmsRated', o.rated_farms, 'farmsTotal', o.total_farms)
      FROM public.farmer_overall_rating_calc o WHERE o.farmer_id = f.id),
    'farms', COALESCE((
      SELECT jsonb_agg(x.obj ORDER BY x.size_ha DESC, x.created_at)
        FROM (
          SELECT fm.size_ha, fm.created_at, jsonb_build_object(
            'id', fm.id, 'name', fm.name,
            'sizeHa', fm.size_ha, 'landTenure', fm.land_tenure, 'primaryCrop', c.name,
            'district', d.name, 'region', r.name, 'agroZone', z.name, 'community', fm.community,
            'latitude', fm.latitude, 'longitude', fm.longitude,
            'irrigation', fm.irrigation_access, 'mechanisation', fm.mechanisation_access,
            'cropRotation', fm.practices_crop_rotation, 'roadAccess', fm.road_access,
            'storage', fm.storage_facilities, 'qualitySeeds', fm.has_quality_seeds,
            'fertilizerAccess', fm.has_fertilizer_access, 'tools', fm.has_tools, 'subsidies', fm.has_subsidies,
            'previousCrops', COALESCE((SELECT jsonb_agg(pc.name ORDER BY pc.name)
                                         FROM public.farm_previous_crops fpc JOIN public.crops pc ON pc.id = fpc.crop_id
                                        WHERE fpc.farm_id = fm.id), '[]'::jsonb),
            'boundary', (SELECT b.geometry FROM public.field_boundaries b WHERE b.farm_id = fm.id),
            'soilTest', (SELECT to_jsonb(s) - 'id' - 'farm_id' - 'created_at' FROM (
                SELECT * FROM public.soil_tests WHERE farm_id = fm.id ORDER BY tested_on DESC, created_at DESC LIMIT 1) s),
            'satellite', (SELECT to_jsonb(o) - 'id' - 'farm_id' - 'created_at' FROM (
                SELECT * FROM public.satellite_observations WHERE farm_id = fm.id ORDER BY observed_on DESC, created_at DESC LIMIT 1) o),
            'review', (SELECT jsonb_build_object(
                'reviewedOn', rv.reviewed_on, 'expectedYieldTHa', rv.expected_yield_t_ha,
                'benchmarkYieldTHa', rv.benchmark_yield_t_ha,
                'performanceRatio', round(rv.expected_yield_t_ha / rv.benchmark_yield_t_ha, 2),
                'extensionComplianceScore', rv.extension_compliance_score,
                'pestControlCapacity', rv.pest_control_capacity, 'fieldNotes', rv.field_notes,
                'extensionOfficer', eo.name)
              FROM (SELECT * FROM public.farm_reviews WHERE farm_id = fm.id ORDER BY reviewed_on DESC, created_at DESC LIMIT 1) rv
              LEFT JOIN public.extension_officers eo ON eo.id = rv.extension_officer_id),
            'rating', (SELECT jsonb_build_object(
                'score', a.score, 'riskBand', public.risk_band_for(a.score), 'assessedAt', a.assessed_at,
                'recommendedCreditLimitGhs', a.recommended_credit_limit_ghs,
                'profitCapacityGhs', a.profit_capacity_ghs,
                'repaymentPeriodMonths', a.repayment_period_months, 'modelVersion', a.model_version,
                'factors', COALESCE((SELECT jsonb_object_agg(af.factor_code, af.value)
                                       FROM public.risk_assessment_factors af WHERE af.assessment_id = a.id), '{}'::jsonb),
                'recommendations', COALESCE((SELECT jsonb_agg(ar.text ORDER BY ar.line_no)
                                       FROM public.risk_assessment_recommendations ar WHERE ar.assessment_id = a.id), '[]'::jsonb))
              FROM (SELECT * FROM public.risk_assessments WHERE farm_id = fm.id ORDER BY assessed_at DESC LIMIT 1) a)
          ) AS obj
            FROM public.farms fm
            LEFT JOIN public.crops c ON c.id = fm.primary_crop_id
            LEFT JOIN public.districts d ON d.id = fm.district_id
            LEFT JOIN public.regions r ON r.id = d.region_id
            LEFT JOIN public.agro_zones z ON z.id = fm.agro_zone_id
           WHERE fm.farmer_id = f.id
        ) x), '[]'::jsonb),
    'repaymentRecord', (SELECT jsonb_build_object(
        'suppliesDelivered', COALESCE(rr.supplies_delivered, 0), 'suppliesRepaid', COALESCE(rr.supplies_repaid, 0),
        'suppliesDefaulted', COALESCE(rr.supplies_defaulted, 0), 'totalSuppliedGhs', COALESCE(rr.total_supplied_ghs, 0),
        'outstandingGhs', COALESCE(rr.outstanding_ghs, 0))
      FROM (SELECT 1) one LEFT JOIN public.farmer_repayment_record rr ON rr.farmer_id = f.id)
  ) INTO v_result
  FROM public.farmers f WHERE f.id = p_farmer_id;

  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION supplier_farm_report(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION supplier_farm_report(uuid, text) TO authenticated;

-- ============================================================
-- 6. OFFERS: a farmer can be offered inputs once ANY of their farms is rated
-- ============================================================
CREATE OR REPLACE FUNCTION create_supply_offer(p_farmer_id uuid, p_due_on date, p_note text, p_items jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_season smallint;
  e jsonb;
BEGIN
  IF NOT public.is_approved_supplier() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.farmer_overall_rating_calc WHERE farmer_id = p_farmer_id) THEN
    RAISE EXCEPTION 'Farmer has not been rated yet';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one item';
  END IF;
  IF p_due_on IS NOT NULL AND p_due_on <= current_date THEN
    RAISE EXCEPTION 'The repayment due date must be in the future';
  END IF;
  v_season := public.ensure_season(
    CASE WHEN extract(month FROM current_date) BETWEEN 3 AND 8 THEN 'Main' ELSE 'Minor' END,
    extract(year FROM current_date)::int);
  INSERT INTO public.supplies (supplier_id, farmer_id, season_id, due_on, note)
  VALUES (public.my_supplier_id(), p_farmer_id, v_season, p_due_on, NULLIF(trim(p_note), ''))
  RETURNING id INTO v_id;
  FOR e IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.supply_items (supply_id, product_id, quantity, unit_price_ghs)
    VALUES (v_id, (e ->> 'productId')::int, (e ->> 'quantity')::numeric, (e ->> 'unitPriceGhs')::numeric);
  END LOOP;
  RETURN v_id;
END $$;

-- ============================================================
-- 7. RATING A FARM (evidence and rating in one transaction)
-- ============================================================
-- payload: { season:{name,year}, soilTest?, observation?, review?, assessment:{...} }
CREATE FUNCTION admin_save_rating(p_farm_id uuid, p_payload jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_size numeric;
  v_season smallint;
  v_soil uuid;
  v_assessment uuid;
  v_officer integer;
  v_s jsonb := p_payload -> 'soilTest';
  v_o jsonb := p_payload -> 'observation';
  v_r jsonb := p_payload -> 'review';
  v_a jsonb := p_payload -> 'assessment';
  e jsonb;
  i integer;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF v_a IS NULL THEN RAISE EXCEPTION 'Assessment missing'; END IF;
  SELECT size_ha INTO v_size FROM public.farms WHERE id = p_farm_id;
  IF v_size IS NULL THEN RAISE EXCEPTION 'Farm not found'; END IF;
  v_season := public.ensure_season(p_payload #>> '{season,name}', (p_payload #>> '{season,year}')::int);

  IF v_s IS NOT NULL THEN
    INSERT INTO public.soil_tests (farm_id, tested_on, source, report_url, ph, nitrogen, phosphorus, potassium,
                                   organic_matter, moisture, texture, depth, fertility_score, fertilizer_recommendation)
    VALUES (p_farm_id, COALESCE((v_s ->> 'testedOn')::date, current_date), COALESCE(v_s ->> 'source', 'manual'),
            v_s ->> 'reportUrl', (v_s ->> 'ph')::numeric, (v_s ->> 'nitrogen')::numeric, (v_s ->> 'phosphorus')::numeric,
            (v_s ->> 'potassium')::numeric, (v_s ->> 'organicMatter')::numeric, (v_s ->> 'moisture')::numeric,
            v_s ->> 'texture', v_s ->> 'depth', (v_s ->> 'fertilityScore')::numeric, v_s ->> 'fertilizerRecommendation')
    RETURNING id INTO v_soil;
    FOR e IN SELECT value FROM jsonb_array_elements(COALESCE(v_s -> 'cropSuitability', '[]'::jsonb)) LOOP
      INSERT INTO public.soil_test_crop_suitability (soil_test_id, crop_id, score)
      VALUES (v_soil, public.ensure_crop(e ->> 'crop'), (e ->> 'score')::numeric) ON CONFLICT DO NOTHING;
    END LOOP;
    i := 0;
    FOR e IN SELECT value FROM jsonb_array_elements(COALESCE(v_s -> 'fertilizerPlan', '[]'::jsonb)) LOOP
      i := i + 1;
      INSERT INTO public.soil_test_fertilizer_plan (soil_test_id, line_no, product, quantity, timing, cost_ghs)
      VALUES (v_soil, i, COALESCE(NULLIF(e ->> 'product', ''), 'Unspecified'), COALESCE((e ->> 'quantity')::numeric, 0),
              e ->> 'timing', COALESCE((e ->> 'cost')::numeric, 0));
    END LOOP;
  END IF;

  IF v_o IS NOT NULL THEN
    INSERT INTO public.satellite_observations (farm_id, observed_on, ndvi, vhi_drought_status, soil_moisture_index,
                                               rainfall_pattern, annual_rainfall_mm, drought_risk, flood_risk, imagery_source)
    VALUES (p_farm_id, COALESCE((v_o ->> 'observedOn')::date, current_date), (v_o ->> 'ndvi')::numeric,
            v_o ->> 'vhiDroughtStatus', (v_o ->> 'soilMoistureIndex')::numeric, v_o ->> 'rainfallPattern',
            (v_o ->> 'annualRainfallMm')::numeric, v_o ->> 'droughtRisk', v_o ->> 'floodRisk', v_o ->> 'imagerySource');
  END IF;

  IF v_r IS NOT NULL THEN
    IF COALESCE(v_r ->> 'extensionOfficer', '') <> '' THEN
      v_officer := public.ensure_extension_officer(v_r ->> 'extensionOfficer');
    END IF;
    INSERT INTO public.farm_reviews (farm_id, reviewed_on, extension_officer_id, expected_yield_t_ha, benchmark_yield_t_ha,
                                     extension_compliance_score, pest_control_capacity, field_notes)
    VALUES (p_farm_id, COALESCE((v_r ->> 'reviewedOn')::date, current_date), v_officer,
            (v_r ->> 'expectedYieldTHa')::numeric, (v_r ->> 'benchmarkYieldTHa')::numeric,
            (v_r ->> 'extensionComplianceScore')::numeric, v_r ->> 'pestControlCapacity', NULLIF(v_r ->> 'fieldNotes', ''));
  END IF;

  INSERT INTO public.risk_assessments (farm_id, farm_size_ha, season_id, score, profit_capacity_ghs,
                                       recommended_credit_limit_ghs, repayment_period_months, model_version, assessed_by)
  VALUES (p_farm_id, v_size, v_season, (v_a ->> 'score')::numeric, COALESCE((v_a ->> 'profitCapacityGhs')::numeric, 0),
          COALESCE((v_a ->> 'recommendedCreditLimitGhs')::numeric, 0), COALESCE((v_a ->> 'repaymentPeriodMonths')::int, 12),
          COALESCE(v_a ->> 'modelVersion', 'unknown'), auth.uid())
  RETURNING id INTO v_assessment;

  INSERT INTO public.risk_assessment_factors (assessment_id, factor_code, value)
  SELECT v_assessment, k.key, LEAST(GREATEST(k.value::numeric, 0), 1)
    FROM jsonb_each_text(COALESCE(v_a -> 'factors', '{}'::jsonb)) AS k
   WHERE k.key IN (SELECT code FROM public.risk_factors);

  INSERT INTO public.risk_assessment_recommendations (assessment_id, line_no, text)
  SELECT v_assessment, ord::smallint, t.text
    FROM jsonb_array_elements_text(COALESCE(v_a -> 'recommendations', '[]'::jsonb)) WITH ORDINALITY AS t(text, ord);

  RETURN v_assessment;
END $$;
REVOKE ALL ON FUNCTION admin_save_rating(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_save_rating(uuid, jsonb) TO authenticated;
