/*
# Input-supplier model: third-normal-form (3NF) schema

BlueRake rates farmers low / medium / high risk so INPUT SUPPLIERS (not banks)
can decide who to supply with seed, fertilizer and tools on credit, and tracks
supply and repayment so the record feeds back into the rating.

## What this migration does
1. Retires the old bank-shaped tables by renaming them `legacy_*`, removing
   every open policy on them and revoking access. NOTHING is dropped; drop the
   `legacy_*` tables in a later migration once the backfill is verified.
2. Creates the normalised schema (every non-key column depends on the key, the
   whole key, and nothing but the key):
   - lookups:      regions, districts, agro_zones, crops, seasons, risk_bands,
                   risk_factors, input_products, extension_officers, cooperatives
   - people:       user_roles, farmers, suppliers
   - farm facts:   farms, farm_previous_crops, farmer_cooperatives,
                   field_boundaries, soil_tests (+ crop suitability, fertilizer
                   plan), satellite_observations, farm_reviews
   - benchmarks:   demo_plots, demo_plot_fertilizers
   - rating:       risk_assessments, risk_assessment_factors,
                   risk_assessment_recommendations
   - supply:       supplies, supply_items, repayments, supplier_views
3. Stores NO derived values. Computed on read instead: risk band (from score),
   repayment status and balance, farmer age, performance ratio, field area and
   centroid (from the boundary geometry), farmer-facing GHFA id (from ghfa_number).
4. Replaces "USING (true)" policies with role-based row level security
   (farmer / supplier / admin). Suppliers must be approved by an admin before
   they can see any farmer.
5. Backfills farmers, farms, boundaries, soil tests, satellite observations,
   reviews, assessments and demo plots from the legacy tables. Data that only
   ever lived in a browser's localStorage cannot be recovered here.

## Roles
- A new auth user picks `farmer` or `supplier` at sign-up (raw_user_meta_data.role);
  `admin` can only be granted by inserting into user_roles by hand.
- A supplier is created with approved = false.
*/

-- ============================================================
-- 0. RETIRE LEGACY TABLES
-- ============================================================
DO $$
DECLARE
  t text;
  p text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'farmers', 'farmsense_soil_data', 'demo_plots', 'risk_assessments',
    'bank_intelligence', 'production_plans', 'extension_guidance',
    'loan_applications', 'financial_records', 'field_boundaries'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I RENAME TO %I', t, 'legacy_' || t);
      IF to_regclass('public.' || t || '_pkey') IS NOT NULL THEN
        EXECUTE format('ALTER INDEX public.%I RENAME TO %I', t || '_pkey', 'legacy_' || t || '_pkey');
      END IF;
      FOR p IN SELECT policyname FROM pg_policies
               WHERE schemaname = 'public' AND tablename = 'legacy_' || t LOOP
        EXECUTE format('DROP POLICY %I ON public.%I', p, 'legacy_' || t);
      END LOOP;
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', 'legacy_' || t);
    END IF;
  END LOOP;
END $$;

-- ============================================================
-- 1. LOOKUP TABLES
-- ============================================================
CREATE TABLE regions (
  id   smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE districts (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  region_id smallint NOT NULL REFERENCES regions(id),
  name      text NOT NULL,
  UNIQUE (region_id, name)
);

CREATE TABLE agro_zones (
  id   smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE crops (
  id   smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE seasons (
  id   smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (name IN ('Main', 'Minor')),
  year smallint NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  UNIQUE (name, year)
);

-- Rating bands. A score belongs to the band with the highest min_score <= score.
CREATE TABLE risk_bands (
  name      text PRIMARY KEY CHECK (name IN ('Low', 'Medium', 'High')),
  min_score numeric NOT NULL UNIQUE
);

CREATE TABLE risk_factors (
  code  text PRIMARY KEY,
  label text NOT NULL
);

CREATE TABLE extension_officers (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE cooperatives (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE input_products (
  id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name     text NOT NULL UNIQUE,
  category text NOT NULL CHECK (category IN ('seed', 'fertilizer', 'agrochemical', 'tool', 'other')),
  unit     text NOT NULL
);

INSERT INTO regions (name) VALUES
  ('Ahafo'), ('Ashanti'), ('Bono'), ('Bono East'), ('Central'), ('Eastern'),
  ('Greater Accra'), ('North East'), ('Northern'), ('Oti'), ('Savannah'),
  ('Upper East'), ('Upper West'), ('Volta'), ('Western'), ('Western North');

INSERT INTO agro_zones (name) VALUES
  ('Forest Zone'), ('Coastal Savanna'), ('Guinea Savanna'), ('Sudan Savanna'), ('Transition Zone');

INSERT INTO crops (name) VALUES
  ('Cocoa'), ('Maize'), ('Rice'), ('Cassava'), ('Yam'), ('Plantain'),
  ('Groundnuts'), ('Oil Palm'), ('Sorghum'), ('Cowpea'), ('Tomato');

INSERT INTO seasons (name, year)
SELECT s.name, y FROM (VALUES ('Main'), ('Minor')) AS s(name), generate_series(2024, 2030) AS y;

INSERT INTO risk_bands (name, min_score) VALUES ('Low', 70), ('Medium', 50), ('High', 0);

INSERT INTO risk_factors (code, label) VALUES
  ('soil_fertility', 'Soil fertility'),
  ('ndvi_health', 'Crop health (satellite)'),
  ('climate_risk', 'Climate risk'),
  ('pest_history', 'Pest and disease control'),
  ('market_access', 'Market access'),
  ('infrastructure', 'Infrastructure'),
  ('land_tenure', 'Land tenure'),
  ('farmer_performance', 'Extension compliance'),
  ('demo_plot_comparison', 'Yield vs demo plot'),
  ('repayment_record', 'Repayment record');

INSERT INTO input_products (name, category, unit) VALUES
  ('Maize seed (certified)', 'seed', 'kg'),
  ('Rice seed (certified)', 'seed', 'kg'),
  ('NPK 15-15-15', 'fertilizer', '50kg bag'),
  ('Urea', 'fertilizer', '50kg bag'),
  ('Herbicide', 'agrochemical', 'litre'),
  ('Insecticide', 'agrochemical', 'litre'),
  ('Knapsack sprayer', 'tool', 'each'),
  ('Cutlass and hoe set', 'tool', 'set');

-- ============================================================
-- 2. ROLES AND PEOPLE
-- ============================================================
CREATE TYPE user_role AS ENUM ('farmer', 'supplier', 'admin');

CREATE TABLE user_roles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role    user_role NOT NULL
);

CREATE TABLE farmers (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ghfa_number              integer GENERATED ALWAYS AS IDENTITY UNIQUE,
  user_id                  uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name                text NOT NULL,
  gender                   text NOT NULL DEFAULT 'male' CHECK (gender IN ('male', 'female', 'other')),
  birth_year               smallint CHECK (birth_year BETWEEN 1900 AND 2100),
  education_level          text NOT NULL DEFAULT 'primary' CHECK (education_level IN ('none', 'primary', 'secondary', 'tertiary')),
  farming_experience_years smallint NOT NULL DEFAULT 0 CHECK (farming_experience_years >= 0),
  phone                    text NOT NULL DEFAULT '',
  email                    text,
  ghana_card_id            text UNIQUE,
  language                 text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'tw', 'ee', 'ha', 'da')),
  photo_url                text,
  vsla_member              boolean NOT NULL DEFAULT false,
  off_farm_income          boolean NOT NULL DEFAULT false,
  has_savings              boolean NOT NULL DEFAULT false,
  family_support           boolean NOT NULL DEFAULT false,
  created_at               timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE suppliers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  name          text NOT NULL,
  contact_phone text,
  contact_email text,
  approved      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE farmer_cooperatives (
  farmer_id      uuid NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
  cooperative_id integer NOT NULL REFERENCES cooperatives(id),
  PRIMARY KEY (farmer_id, cooperative_id)
);

-- ============================================================
-- 3. FARM FACTS
-- ============================================================
-- One farm per farmer today (UNIQUE farmer_id). Drop that constraint to allow more.
CREATE TABLE farms (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id               uuid NOT NULL UNIQUE REFERENCES farmers(id) ON DELETE CASCADE,
  district_id             integer REFERENCES districts(id),
  agro_zone_id            smallint REFERENCES agro_zones(id),
  community               text,
  latitude                numeric(9, 6) CHECK (latitude BETWEEN -90 AND 90),
  longitude               numeric(9, 6) CHECK (longitude BETWEEN -180 AND 180),
  size_ha                 numeric(8, 2) NOT NULL DEFAULT 0 CHECK (size_ha >= 0),
  land_tenure             text NOT NULL DEFAULT 'owned' CHECK (land_tenure IN ('owned', 'lease', 'sharecrop')),
  primary_crop_id         smallint REFERENCES crops(id),
  irrigation_access       boolean NOT NULL DEFAULT false,
  mechanisation_access    boolean NOT NULL DEFAULT false,
  practices_crop_rotation boolean NOT NULL DEFAULT false,
  has_quality_seeds       boolean NOT NULL DEFAULT false,
  has_fertilizer_access   boolean NOT NULL DEFAULT false,
  has_tools               boolean NOT NULL DEFAULT false,
  has_subsidies           boolean NOT NULL DEFAULT false,
  road_access             boolean NOT NULL DEFAULT false,
  storage_facilities      boolean NOT NULL DEFAULT false,
  created_at              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE farm_previous_crops (
  farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  crop_id smallint NOT NULL REFERENCES crops(id),
  PRIMARY KEY (farm_id, crop_id)
);

-- Area and centroid are derived from the geometry by the app, never stored.
CREATE TABLE field_boundaries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id      uuid NOT NULL UNIQUE REFERENCES farms(id) ON DELETE CASCADE,
  geometry     jsonb NOT NULL,
  source       text NOT NULL DEFAULT 'kml' CHECK (source IN ('kml', 'drawn', 'edited')),
  kml_filename text,
  kml_name     text,
  updated_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE soil_tests (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id                   uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  tested_on                 date NOT NULL DEFAULT current_date,
  source                    text NOT NULL DEFAULT 'manual' CHECK (source IN ('pdf', 'csv', 'photo', 'manual')),
  report_url                text,
  ph                        numeric(4, 2) CHECK (ph BETWEEN 0 AND 14),
  nitrogen                  numeric,
  phosphorus                numeric,
  potassium                 numeric,
  organic_matter            numeric,
  moisture                  numeric,
  texture                   text CHECK (texture IN ('clay', 'sandy', 'loamy', 'silt', 'peat')),
  depth                     text CHECK (depth IN ('shallow', 'medium', 'deep')),
  fertility_score           numeric CHECK (fertility_score BETWEEN 0 AND 100),
  fertilizer_recommendation text,
  created_at                timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE soil_test_crop_suitability (
  soil_test_id uuid NOT NULL REFERENCES soil_tests(id) ON DELETE CASCADE,
  crop_id      smallint NOT NULL REFERENCES crops(id),
  score        numeric NOT NULL CHECK (score BETWEEN 0 AND 100),
  PRIMARY KEY (soil_test_id, crop_id)
);

CREATE TABLE soil_test_fertilizer_plan (
  soil_test_id uuid NOT NULL REFERENCES soil_tests(id) ON DELETE CASCADE,
  line_no      smallint NOT NULL,
  product      text NOT NULL,
  quantity     numeric NOT NULL DEFAULT 0,
  timing       text,
  cost_ghs     numeric NOT NULL DEFAULT 0,
  PRIMARY KEY (soil_test_id, line_no)
);

CREATE TABLE satellite_observations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id             uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  observed_on         date NOT NULL DEFAULT current_date,
  ndvi                numeric(4, 3) CHECK (ndvi BETWEEN -1 AND 1),
  vhi_drought_status  text CHECK (vhi_drought_status IN ('normal', 'mild', 'moderate', 'severe')),
  soil_moisture_index numeric,
  rainfall_pattern    text CHECK (rainfall_pattern IN ('bimodal', 'unimodal', 'irregular')),
  annual_rainfall_mm  numeric,
  drought_risk        text CHECK (drought_risk IN ('low', 'medium', 'high')),
  flood_risk          text CHECK (flood_risk IN ('low', 'medium', 'high')),
  imagery_source      text,
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- Extension / demo-plot review of a farm. performance ratio = expected / benchmark (derived).
CREATE TABLE farm_reviews (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id                    uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  reviewed_on                date NOT NULL DEFAULT current_date,
  extension_officer_id       integer REFERENCES extension_officers(id),
  expected_yield_t_ha        numeric NOT NULL CHECK (expected_yield_t_ha >= 0),
  benchmark_yield_t_ha       numeric NOT NULL CHECK (benchmark_yield_t_ha > 0),
  extension_compliance_score numeric NOT NULL CHECK (extension_compliance_score BETWEEN 0 AND 100),
  pest_control_capacity      text NOT NULL CHECK (pest_control_capacity IN ('high', 'medium', 'low')),
  field_notes                text,
  created_at                 timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- 4. DEMO PLOT BENCHMARKS
-- ============================================================
CREATE TABLE demo_plots (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agro_zone_id         smallint NOT NULL REFERENCES agro_zones(id),
  crop_id              smallint NOT NULL REFERENCES crops(id),
  variety              text NOT NULL,
  season_id            smallint NOT NULL REFERENCES seasons(id),
  extension_officer_id integer REFERENCES extension_officers(id),
  soil_ph              numeric(4, 2),
  soil_nitrogen        numeric,
  soil_phosphorus      numeric,
  soil_potassium       numeric,
  soil_fertility_score numeric,
  rainfall_mm          numeric,
  temperature_c        numeric,
  humidity_pct         numeric,
  yield_t_ha           numeric NOT NULL DEFAULT 0 CHECK (yield_t_ha >= 0),
  production_cost_ghs  numeric NOT NULL DEFAULT 0 CHECK (production_cost_ghs >= 0),
  market_price_ghs     numeric NOT NULL DEFAULT 0 CHECK (market_price_ghs >= 0),
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE demo_plot_fertilizers (
  demo_plot_id uuid NOT NULL REFERENCES demo_plots(id) ON DELETE CASCADE,
  line_no      smallint NOT NULL,
  product      text NOT NULL,
  quantity     numeric NOT NULL DEFAULT 0,
  cost_ghs     numeric NOT NULL DEFAULT 0,
  PRIMARY KEY (demo_plot_id, line_no)
);

-- ============================================================
-- 5. RATINGS
-- ============================================================
-- Risk band, default risk and the GHFA id are derived on read, not stored.
CREATE TABLE risk_assessments (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id                   uuid NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
  season_id                   smallint NOT NULL REFERENCES seasons(id),
  assessed_at                 timestamptz NOT NULL DEFAULT now(),
  score                       numeric(5, 2) NOT NULL CHECK (score BETWEEN 0 AND 100),
  profit_capacity_ghs         numeric NOT NULL DEFAULT 0,
  recommended_credit_limit_ghs numeric NOT NULL DEFAULT 0,
  repayment_period_months     smallint NOT NULL DEFAULT 12 CHECK (repayment_period_months > 0),
  model_version               text NOT NULL,
  assessed_by                 uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE TABLE risk_assessment_factors (
  assessment_id uuid NOT NULL REFERENCES risk_assessments(id) ON DELETE CASCADE,
  factor_code   text NOT NULL REFERENCES risk_factors(code),
  value         numeric NOT NULL CHECK (value BETWEEN 0 AND 1),
  PRIMARY KEY (assessment_id, factor_code)
);

CREATE TABLE risk_assessment_recommendations (
  assessment_id uuid NOT NULL REFERENCES risk_assessments(id) ON DELETE CASCADE,
  line_no       smallint NOT NULL,
  text          text NOT NULL,
  PRIMARY KEY (assessment_id, line_no)
);

-- ============================================================
-- 6. SUPPLY, REPAYMENT AND AUDIT
-- ============================================================
-- An offer and a delivered supply are the same record at different states.
CREATE TABLE supplies (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES suppliers(id),
  farmer_id   uuid NOT NULL REFERENCES farmers(id),
  season_id   smallint NOT NULL REFERENCES seasons(id),
  state       text NOT NULL DEFAULT 'offered' CHECK (state IN ('offered', 'accepted', 'declined', 'delivered', 'cancelled')),
  offered_on  date NOT NULL DEFAULT current_date,
  delivered_on date,
  due_on      date,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (state <> 'delivered' OR (delivered_on IS NOT NULL AND due_on IS NOT NULL))
);

CREATE TABLE supply_items (
  supply_id      uuid NOT NULL REFERENCES supplies(id) ON DELETE CASCADE,
  product_id     integer NOT NULL REFERENCES input_products(id),
  quantity       numeric NOT NULL CHECK (quantity > 0),
  unit_price_ghs numeric NOT NULL CHECK (unit_price_ghs >= 0),
  PRIMARY KEY (supply_id, product_id)
);

CREATE TABLE repayments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supply_id   uuid NOT NULL REFERENCES supplies(id) ON DELETE CASCADE,
  paid_on     date NOT NULL DEFAULT current_date,
  amount_ghs  numeric NOT NULL CHECK (amount_ghs > 0),
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE supplier_views (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  farmer_id   uuid NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
  action      text NOT NULL CHECK (action IN ('viewed', 'report_downloaded')),
  occurred_at timestamptz NOT NULL DEFAULT now()
);

-- Foreign-key indexes
CREATE INDEX ix_districts_region        ON districts(region_id);
CREATE INDEX ix_farms_district          ON farms(district_id);
CREATE INDEX ix_farms_primary_crop      ON farms(primary_crop_id);
CREATE INDEX ix_soil_tests_farm         ON soil_tests(farm_id, tested_on DESC);
CREATE INDEX ix_satellite_farm          ON satellite_observations(farm_id, observed_on DESC);
CREATE INDEX ix_reviews_farm            ON farm_reviews(farm_id, reviewed_on DESC);
CREATE INDEX ix_assessments_farmer      ON risk_assessments(farmer_id, assessed_at DESC);
CREATE INDEX ix_supplies_farmer         ON supplies(farmer_id);
CREATE INDEX ix_supplies_supplier       ON supplies(supplier_id);
CREATE INDEX ix_repayments_supply       ON repayments(supply_id);
CREATE INDEX ix_supplier_views_farmer   ON supplier_views(farmer_id, occurred_at DESC);
CREATE INDEX ix_supplier_views_supplier ON supplier_views(supplier_id);

-- ============================================================
-- 7. ROLE HELPERS
-- ============================================================
CREATE FUNCTION current_app_role() RETURNS user_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT role FROM public.user_roles WHERE user_id = auth.uid() $$;

CREATE FUNCTION my_farmer_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT id FROM public.farmers WHERE user_id = auth.uid() $$;

CREATE FUNCTION my_supplier_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT id FROM public.suppliers WHERE user_id = auth.uid() $$;

CREATE FUNCTION is_approved_supplier() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT COALESCE((SELECT approved FROM public.suppliers WHERE user_id = auth.uid()), false) $$;

CREATE FUNCTION is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT COALESCE(public.current_app_role() = 'admin', false) $$;

CREATE FUNCTION owns_farm(p_farm_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.farms f JOIN public.farmers m ON m.id = f.farmer_id
                     WHERE f.id = p_farm_id AND m.user_id = auth.uid()) $$;

CREATE FUNCTION risk_band_for(p_score numeric) RETURNS text
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT name FROM public.risk_bands WHERE min_score <= p_score ORDER BY min_score DESC LIMIT 1 $$;

-- ============================================================
-- 8. ROW LEVEL SECURITY
-- ============================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'regions', 'districts', 'agro_zones', 'crops', 'seasons', 'risk_bands', 'risk_factors',
    'extension_officers', 'cooperatives', 'input_products', 'user_roles', 'farmers', 'suppliers',
    'farmer_cooperatives', 'farms', 'farm_previous_crops', 'field_boundaries', 'soil_tests',
    'soil_test_crop_suitability', 'soil_test_fertilizer_plan', 'satellite_observations',
    'farm_reviews', 'demo_plots', 'demo_plot_fertilizers', 'risk_assessments',
    'risk_assessment_factors', 'risk_assessment_recommendations', 'supplies', 'supply_items',
    'repayments', 'supplier_views'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- Lookups: any signed-in user reads; only admins write.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'regions', 'districts', 'agro_zones', 'crops', 'seasons', 'risk_bands', 'risk_factors',
    'extension_officers', 'cooperatives', 'input_products', 'demo_plots', 'demo_plot_fertilizers'
  ] LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (true)', t || '_read', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())', t || '_admin_write', t);
  END LOOP;
END $$;

-- user_roles
CREATE POLICY user_roles_own_read ON user_roles FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY user_roles_admin_write ON user_roles FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- farmers
CREATE POLICY farmers_read ON farmers FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY farmers_self_insert ON farmers FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() OR (user_id = auth.uid() AND public.current_app_role() = 'farmer'));
CREATE POLICY farmers_self_update ON farmers FOR UPDATE TO authenticated
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid() OR public.is_admin());
CREATE POLICY farmers_admin_delete ON farmers FOR DELETE TO authenticated
  USING (public.is_admin());

-- suppliers
CREATE POLICY suppliers_read ON suppliers FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY suppliers_admin_write ON suppliers FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());
-- A supplier may edit its own contact details but never its approval flag.
CREATE POLICY suppliers_self_update ON suppliers FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND approved = (SELECT s.approved FROM public.suppliers s WHERE s.user_id = auth.uid()));

-- farmer-owned child tables keyed by farmer_id
CREATE POLICY farmer_cooperatives_rw ON farmer_cooperatives FOR ALL TO authenticated
  USING (farmer_id = public.my_farmer_id() OR public.is_admin())
  WITH CHECK (farmer_id = public.my_farmer_id() OR public.is_admin());

-- farms
CREATE POLICY farms_read ON farms FOR SELECT TO authenticated
  USING (farmer_id = public.my_farmer_id() OR public.is_admin());
CREATE POLICY farms_rw ON farms FOR ALL TO authenticated
  USING (farmer_id = public.my_farmer_id() OR public.is_admin())
  WITH CHECK (farmer_id = public.my_farmer_id() OR public.is_admin());

CREATE POLICY farm_previous_crops_rw ON farm_previous_crops FOR ALL TO authenticated
  USING (public.owns_farm(farm_id) OR public.is_admin())
  WITH CHECK (public.owns_farm(farm_id) OR public.is_admin());

-- Evidence about a farm: the farmer can read it, only admins verify/write it.
-- (Soil tests may also be added by the farmer, as manual entries.)
CREATE POLICY field_boundaries_read ON field_boundaries FOR SELECT TO authenticated
  USING (public.owns_farm(farm_id) OR public.is_admin());
CREATE POLICY field_boundaries_admin_write ON field_boundaries FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY soil_tests_read ON soil_tests FOR SELECT TO authenticated
  USING (public.owns_farm(farm_id) OR public.is_admin());
CREATE POLICY soil_tests_write ON soil_tests FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() OR (public.owns_farm(farm_id) AND source = 'manual'));
CREATE POLICY soil_tests_admin_modify ON soil_tests FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY soil_tests_admin_delete ON soil_tests FOR DELETE TO authenticated
  USING (public.is_admin());

CREATE POLICY soil_suitability_read ON soil_test_crop_suitability FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.soil_tests s WHERE s.id = soil_test_id AND (public.owns_farm(s.farm_id) OR public.is_admin())));
CREATE POLICY soil_suitability_write ON soil_test_crop_suitability FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.soil_tests s WHERE s.id = soil_test_id AND (public.is_admin() OR (public.owns_farm(s.farm_id) AND s.source = 'manual'))));
CREATE POLICY soil_suitability_admin ON soil_test_crop_suitability FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY soil_plan_read ON soil_test_fertilizer_plan FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.soil_tests s WHERE s.id = soil_test_id AND (public.owns_farm(s.farm_id) OR public.is_admin())));
CREATE POLICY soil_plan_write ON soil_test_fertilizer_plan FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.soil_tests s WHERE s.id = soil_test_id AND (public.is_admin() OR (public.owns_farm(s.farm_id) AND s.source = 'manual'))));
CREATE POLICY soil_plan_admin ON soil_test_fertilizer_plan FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY satellite_read ON satellite_observations FOR SELECT TO authenticated
  USING (public.owns_farm(farm_id) OR public.is_admin());
CREATE POLICY satellite_admin_write ON satellite_observations FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY farm_reviews_read ON farm_reviews FOR SELECT TO authenticated
  USING (public.owns_farm(farm_id) OR public.is_admin());
CREATE POLICY farm_reviews_admin_write ON farm_reviews FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ratings: farmer reads own; only admins issue them.
CREATE POLICY assessments_read ON risk_assessments FOR SELECT TO authenticated
  USING (farmer_id = public.my_farmer_id() OR public.is_admin());
CREATE POLICY assessments_admin_write ON risk_assessments FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY assessment_factors_read ON risk_assessment_factors FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.risk_assessments a WHERE a.id = assessment_id AND (a.farmer_id = public.my_farmer_id() OR public.is_admin())));
CREATE POLICY assessment_factors_admin_write ON risk_assessment_factors FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY assessment_recs_read ON risk_assessment_recommendations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.risk_assessments a WHERE a.id = assessment_id AND (a.farmer_id = public.my_farmer_id() OR public.is_admin())));
CREATE POLICY assessment_recs_admin_write ON risk_assessment_recommendations FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- supplies: supplier owns the offer; the farmer sees it and answers via respond_to_supply().
CREATE POLICY supplies_read ON supplies FOR SELECT TO authenticated
  USING (supplier_id = public.my_supplier_id() OR farmer_id = public.my_farmer_id() OR public.is_admin());
CREATE POLICY supplies_supplier_insert ON supplies FOR INSERT TO authenticated
  WITH CHECK (supplier_id = public.my_supplier_id() AND public.is_approved_supplier() AND state = 'offered');
CREATE POLICY supplies_supplier_update ON supplies FOR UPDATE TO authenticated
  USING (supplier_id = public.my_supplier_id() AND public.is_approved_supplier())
  WITH CHECK (supplier_id = public.my_supplier_id() AND state IN ('delivered', 'cancelled', 'offered', 'accepted'));
CREATE POLICY supplies_admin_write ON supplies FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY supply_items_read ON supply_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.supplies s WHERE s.id = supply_id AND (s.supplier_id = public.my_supplier_id() OR s.farmer_id = public.my_farmer_id() OR public.is_admin())));
CREATE POLICY supply_items_supplier_write ON supply_items FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.supplies s WHERE s.id = supply_id AND s.supplier_id = public.my_supplier_id() AND s.state = 'offered'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.supplies s WHERE s.id = supply_id AND s.supplier_id = public.my_supplier_id() AND s.state = 'offered'));
CREATE POLICY supply_items_admin_write ON supply_items FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY repayments_read ON repayments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.supplies s WHERE s.id = supply_id AND (s.supplier_id = public.my_supplier_id() OR s.farmer_id = public.my_farmer_id() OR public.is_admin())));
CREATE POLICY repayments_supplier_insert ON repayments FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.supplies s WHERE s.id = supply_id AND s.supplier_id = public.my_supplier_id() AND s.state = 'delivered'));
CREATE POLICY repayments_admin_write ON repayments FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY supplier_views_read ON supplier_views FOR SELECT TO authenticated
  USING (supplier_id = public.my_supplier_id() OR public.is_admin());
-- rows are written only by supplier_farm_report(); there is no insert policy.

-- Supply life cycle. RLS cannot compare old and new rows, so a trigger enforces it:
--   supplier: offered -> cancelled, accepted -> delivered | cancelled
--   farmer (via respond_to_supply): offered -> accepted | declined
--   parties and the season can never change after creation.
CREATE FUNCTION enforce_supply_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF public.is_admin() THEN RETURN new; END IF;
  IF new.supplier_id <> old.supplier_id OR new.farmer_id <> old.farmer_id OR new.season_id <> old.season_id THEN
    RAISE EXCEPTION 'A supply cannot change supplier, farmer or season';
  END IF;
  IF new.state = old.state THEN
    IF old.state IN ('declined', 'cancelled') THEN RAISE EXCEPTION 'This supply is closed'; END IF;
    RETURN new;
  END IF;
  IF public.current_app_role() = 'farmer' AND old.state = 'offered' AND new.state IN ('accepted', 'declined') THEN
    RETURN new;
  END IF;
  IF public.current_app_role() = 'supplier'
     AND ((old.state = 'offered' AND new.state = 'cancelled')
       OR (old.state = 'accepted' AND new.state IN ('delivered', 'cancelled'))) THEN
    RETURN new;
  END IF;
  RAISE EXCEPTION 'Invalid supply state change: % to %', old.state, new.state;
END $$;

CREATE TRIGGER supplies_transition
  BEFORE UPDATE ON supplies
  FOR EACH ROW EXECUTE FUNCTION enforce_supply_transition();

-- ============================================================
-- 9. VIEWS (derived values live here)
-- ============================================================
-- Supply balance and repayment status. Runs with the caller's rights, so RLS applies.
CREATE VIEW supply_balances WITH (security_invoker = true) AS
SELECT
  s.id AS supply_id, s.supplier_id, s.farmer_id, s.season_id, s.state,
  s.delivered_on, s.due_on,
  COALESCE(i.total, 0) AS total_due_ghs,
  COALESCE(r.total, 0) AS total_paid_ghs,
  COALESCE(i.total, 0) - COALESCE(r.total, 0) AS balance_ghs,
  CASE
    WHEN s.state <> 'delivered' THEN NULL
    WHEN COALESCE(i.total, 0) - COALESCE(r.total, 0) <= 0 THEN 'complete'
    WHEN s.due_on < current_date THEN 'defaulted'
    WHEN COALESCE(r.total, 0) > 0 THEN 'partial'
    ELSE 'pending'
  END AS repayment_status
FROM supplies s
LEFT JOIN (SELECT supply_id, SUM(quantity * unit_price_ghs) AS total FROM supply_items GROUP BY supply_id) i ON i.supply_id = s.id
LEFT JOIN (SELECT supply_id, SUM(amount_ghs) AS total FROM repayments GROUP BY supply_id) r ON r.supply_id = s.id;

-- Per-farmer repayment record across ALL suppliers (aggregates only). Admin and approved suppliers.
CREATE VIEW farmer_repayment_record AS
SELECT
  sb.farmer_id,
  COUNT(*) FILTER (WHERE sb.state = 'delivered') AS supplies_delivered,
  COUNT(*) FILTER (WHERE sb.repayment_status = 'complete') AS supplies_repaid,
  COUNT(*) FILTER (WHERE sb.repayment_status = 'defaulted') AS supplies_defaulted,
  COALESCE(SUM(sb.total_due_ghs) FILTER (WHERE sb.state = 'delivered'), 0) AS total_supplied_ghs,
  COALESCE(SUM(sb.balance_ghs) FILTER (WHERE sb.state = 'delivered'), 0) AS outstanding_ghs
FROM supply_balances sb
WHERE public.is_admin() OR public.is_approved_supplier()
GROUP BY sb.farmer_id;

-- The supplier's browsing list: rated farmers only, with their latest rating.
CREATE VIEW supplier_farmer_directory AS
SELECT
  f.id AS farmer_id, f.ghfa_number, f.full_name, f.gender, f.farming_experience_years,
  fm.size_ha, c.name AS primary_crop, d.name AS district, r.name AS region, z.name AS agro_zone,
  ra.score, public.risk_band_for(ra.score) AS risk_band, ra.assessed_at,
  ra.recommended_credit_limit_ghs, ra.repayment_period_months,
  COALESCE(rr.supplies_delivered, 0) AS supplies_delivered,
  COALESCE(rr.supplies_repaid, 0) AS supplies_repaid,
  COALESCE(rr.supplies_defaulted, 0) AS supplies_defaulted,
  COALESCE(rr.outstanding_ghs, 0) AS outstanding_ghs
FROM farmers f
JOIN LATERAL (SELECT * FROM public.risk_assessments x WHERE x.farmer_id = f.id ORDER BY x.assessed_at DESC LIMIT 1) ra ON true
LEFT JOIN farms fm ON fm.farmer_id = f.id
LEFT JOIN crops c ON c.id = fm.primary_crop_id
LEFT JOIN districts d ON d.id = fm.district_id
LEFT JOIN regions r ON r.id = d.region_id
LEFT JOIN agro_zones z ON z.id = fm.agro_zone_id
LEFT JOIN farmer_repayment_record rr ON rr.farmer_id = f.id
WHERE public.is_admin() OR public.is_approved_supplier();

-- The supplier's own offers and supplies, with the farmer's name and repayment status.
CREATE VIEW supplier_supply_list AS
SELECT
  sb.supply_id, sb.farmer_id, f.ghfa_number, f.full_name AS farmer_name, s.state, s.offered_on,
  s.delivered_on, s.due_on, s.note, sb.total_due_ghs, sb.total_paid_ghs, sb.balance_ghs, sb.repayment_status,
  (SELECT jsonb_agg(jsonb_build_object('product', p.name, 'unit', p.unit, 'quantity', i.quantity,
                                       'unitPriceGhs', i.unit_price_ghs) ORDER BY p.name)
     FROM supply_items i JOIN input_products p ON p.id = i.product_id WHERE i.supply_id = sb.supply_id) AS items
FROM supply_balances sb
JOIN supplies s ON s.id = sb.supply_id
JOIN farmers f ON f.id = sb.farmer_id
WHERE s.supplier_id = public.my_supplier_id() OR public.is_admin();

-- What the farmer sees: offers and supplies addressed to them.
CREATE VIEW farmer_supply_offers AS
SELECT
  sb.supply_id, sup.name AS supplier_name, s.state, s.offered_on, s.delivered_on, s.due_on, s.note,
  sb.total_due_ghs, sb.total_paid_ghs, sb.balance_ghs, sb.repayment_status,
  (SELECT jsonb_agg(jsonb_build_object('product', p.name, 'unit', p.unit, 'quantity', i.quantity,
                                       'unitPriceGhs', i.unit_price_ghs) ORDER BY p.name)
     FROM supply_items i JOIN input_products p ON p.id = i.product_id WHERE i.supply_id = sb.supply_id) AS items
FROM supply_balances sb
JOIN supplies s ON s.id = sb.supply_id
JOIN suppliers sup ON sup.id = s.supplier_id
WHERE s.farmer_id = public.my_farmer_id();

-- Who has looked at me.
CREATE VIEW farmer_viewers AS
SELECT v.id, sup.name AS supplier_name, v.action, v.occurred_at
FROM supplier_views v
JOIN suppliers sup ON sup.id = v.supplier_id
WHERE v.farmer_id = public.my_farmer_id();

-- ============================================================
-- 10. RPCs
-- ============================================================
CREATE FUNCTION respond_to_supply(p_supply_id uuid, p_accept boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.supplies
     SET state = CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END
   WHERE id = p_supply_id AND farmer_id = public.my_farmer_id() AND state = 'offered';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No open offer found';
  END IF;
END $$;

-- Full farm report for a supplier (or admin). Logs the view. Never includes the
-- Ghana Card number; the phone is included only once the farmer has accepted
-- or received a supply from the calling supplier.
CREATE FUNCTION supplier_farm_report(p_farmer_id uuid, p_action text DEFAULT 'viewed') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_supplier uuid := public.my_supplier_id();
  v_farm uuid;
  v_assessment uuid;
  v_share_contact boolean := false;
  v_result jsonb;
BEGIN
  IF NOT (public.is_admin() OR public.is_approved_supplier()) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;
  IF p_action NOT IN ('viewed', 'report_downloaded') THEN
    RAISE EXCEPTION 'Invalid action';
  END IF;

  SELECT id INTO v_farm FROM public.farms WHERE farmer_id = p_farmer_id;
  SELECT id INTO v_assessment FROM public.risk_assessments
   WHERE farmer_id = p_farmer_id ORDER BY assessed_at DESC LIMIT 1;
  IF v_assessment IS NULL THEN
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
    'farm', (SELECT jsonb_build_object(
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
        'boundary', (SELECT b.geometry FROM public.field_boundaries b WHERE b.farm_id = fm.id))
      FROM public.farms fm
      LEFT JOIN public.crops c ON c.id = fm.primary_crop_id
      LEFT JOIN public.districts d ON d.id = fm.district_id
      LEFT JOIN public.regions r ON r.id = d.region_id
      LEFT JOIN public.agro_zones z ON z.id = fm.agro_zone_id
      WHERE fm.id = v_farm),
    'soilTest', (SELECT to_jsonb(s) - 'id' - 'farm_id' - 'created_at' FROM (
        SELECT * FROM public.soil_tests WHERE farm_id = v_farm ORDER BY tested_on DESC, created_at DESC LIMIT 1) s),
    'satellite', (SELECT to_jsonb(o) - 'id' - 'farm_id' - 'created_at' FROM (
        SELECT * FROM public.satellite_observations WHERE farm_id = v_farm ORDER BY observed_on DESC, created_at DESC LIMIT 1) o),
    'review', (SELECT jsonb_build_object(
        'reviewedOn', rv.reviewed_on, 'expectedYieldTHa', rv.expected_yield_t_ha,
        'benchmarkYieldTHa', rv.benchmark_yield_t_ha,
        'performanceRatio', round(rv.expected_yield_t_ha / rv.benchmark_yield_t_ha, 2),
        'extensionComplianceScore', rv.extension_compliance_score,
        'pestControlCapacity', rv.pest_control_capacity, 'fieldNotes', rv.field_notes,
        'extensionOfficer', eo.name)
      FROM (SELECT * FROM public.farm_reviews WHERE farm_id = v_farm ORDER BY reviewed_on DESC, created_at DESC LIMIT 1) rv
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
      FROM public.risk_assessments a WHERE a.id = v_assessment),
    'repaymentRecord', (SELECT jsonb_build_object(
        'suppliesDelivered', COALESCE(rr.supplies_delivered, 0), 'suppliesRepaid', COALESCE(rr.supplies_repaid, 0),
        'suppliesDefaulted', COALESCE(rr.supplies_defaulted, 0), 'totalSuppliedGhs', COALESCE(rr.total_supplied_ghs, 0),
        'outstandingGhs', COALESCE(rr.outstanding_ghs, 0))
      FROM (SELECT 1) one LEFT JOIN public.farmer_repayment_record rr ON rr.farmer_id = f.id)
  ) INTO v_result
  FROM public.farmers f WHERE f.id = p_farmer_id;

  RETURN v_result;
END $$;

-- A supplier offers inputs to a rated farmer: the offer and its items in one transaction.
-- p_items: [{ productId, quantity, unitPriceGhs }]
CREATE FUNCTION create_supply_offer(p_farmer_id uuid, p_due_on date, p_note text, p_items jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_season smallint;
  e jsonb;
BEGIN
  IF NOT public.is_approved_supplier() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.risk_assessments WHERE farmer_id = p_farmer_id) THEN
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

-- Lookup helpers: farmers and admins may add a place, crop, cooperative or season by name.
CREATE FUNCTION ensure_district(p_region text, p_district text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_region smallint; v_id integer;
BEGIN
  IF public.current_app_role() NOT IN ('farmer', 'admin') THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT id INTO v_region FROM public.regions WHERE lower(name) = lower(trim(p_region));
  IF v_region IS NULL THEN RAISE EXCEPTION 'Unknown region %', p_region; END IF;
  INSERT INTO public.districts (region_id, name) VALUES (v_region, trim(p_district))
  ON CONFLICT (region_id, name) DO NOTHING;
  SELECT id INTO v_id FROM public.districts WHERE region_id = v_region AND name = trim(p_district);
  RETURN v_id;
END $$;

CREATE FUNCTION ensure_crop(p_name text) RETURNS smallint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_id smallint;
BEGIN
  IF public.current_app_role() NOT IN ('farmer', 'admin') THEN RAISE EXCEPTION 'Not authorised'; END IF;
  INSERT INTO public.crops (name) VALUES (trim(p_name)) ON CONFLICT (name) DO NOTHING;
  SELECT id INTO v_id FROM public.crops WHERE name = trim(p_name);
  RETURN v_id;
END $$;

CREATE FUNCTION ensure_cooperative(p_name text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_id integer;
BEGIN
  IF public.current_app_role() NOT IN ('farmer', 'admin') THEN RAISE EXCEPTION 'Not authorised'; END IF;
  INSERT INTO public.cooperatives (name) VALUES (trim(p_name)) ON CONFLICT (name) DO NOTHING;
  SELECT id INTO v_id FROM public.cooperatives WHERE name = trim(p_name);
  RETURN v_id;
END $$;

CREATE FUNCTION ensure_extension_officer(p_name text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_id integer;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  INSERT INTO public.extension_officers (name) VALUES (trim(p_name)) ON CONFLICT (name) DO NOTHING;
  SELECT id INTO v_id FROM public.extension_officers WHERE name = trim(p_name);
  RETURN v_id;
END $$;

CREATE FUNCTION ensure_season(p_name text, p_year integer) RETURNS smallint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_id smallint;
BEGIN
  IF public.current_app_role() IS NULL THEN RAISE EXCEPTION 'Not authorised'; END IF;
  INSERT INTO public.seasons (name, year) VALUES (p_name, p_year) ON CONFLICT (name, year) DO NOTHING;
  SELECT id INTO v_id FROM public.seasons WHERE name = p_name AND year = p_year;
  RETURN v_id;
END $$;

-- Issue a rating together with the evidence it rests on, in ONE transaction.
-- payload: { season:{name,year}, soilTest?, observation?, review?, assessment:{...} }
CREATE FUNCTION admin_save_rating(p_farmer_id uuid, p_payload jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_farm uuid;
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
  SELECT id INTO v_farm FROM public.farms WHERE farmer_id = p_farmer_id;
  IF v_farm IS NULL THEN RAISE EXCEPTION 'Farmer has no farm record'; END IF;
  v_season := public.ensure_season(p_payload #>> '{season,name}', (p_payload #>> '{season,year}')::int);

  IF v_s IS NOT NULL THEN
    INSERT INTO public.soil_tests (farm_id, tested_on, source, report_url, ph, nitrogen, phosphorus, potassium,
                                   organic_matter, moisture, texture, depth, fertility_score, fertilizer_recommendation)
    VALUES (v_farm, COALESCE((v_s ->> 'testedOn')::date, current_date), COALESCE(v_s ->> 'source', 'manual'),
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
    VALUES (v_farm, COALESCE((v_o ->> 'observedOn')::date, current_date), (v_o ->> 'ndvi')::numeric,
            v_o ->> 'vhiDroughtStatus', (v_o ->> 'soilMoistureIndex')::numeric, v_o ->> 'rainfallPattern',
            (v_o ->> 'annualRainfallMm')::numeric, v_o ->> 'droughtRisk', v_o ->> 'floodRisk', v_o ->> 'imagerySource');
  END IF;

  IF v_r IS NOT NULL THEN
    IF COALESCE(v_r ->> 'extensionOfficer', '') <> '' THEN
      v_officer := public.ensure_extension_officer(v_r ->> 'extensionOfficer');
    END IF;
    INSERT INTO public.farm_reviews (farm_id, reviewed_on, extension_officer_id, expected_yield_t_ha, benchmark_yield_t_ha,
                                     extension_compliance_score, pest_control_capacity, field_notes)
    VALUES (v_farm, COALESCE((v_r ->> 'reviewedOn')::date, current_date), v_officer,
            (v_r ->> 'expectedYieldTHa')::numeric, (v_r ->> 'benchmarkYieldTHa')::numeric,
            (v_r ->> 'extensionComplianceScore')::numeric, v_r ->> 'pestControlCapacity', NULLIF(v_r ->> 'fieldNotes', ''));
  END IF;

  INSERT INTO public.risk_assessments (farmer_id, season_id, score, profit_capacity_ghs, recommended_credit_limit_ghs,
                                       repayment_period_months, model_version, assessed_by)
  VALUES (p_farmer_id, v_season, (v_a ->> 'score')::numeric, COALESCE((v_a ->> 'profitCapacityGhs')::numeric, 0),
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

-- Add a demo-plot benchmark with its fertilizer lines, in one transaction. Admin only.
CREATE FUNCTION admin_add_demo_plot(p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_officer integer;
  v_zone smallint;
  e jsonb;
  i integer := 0;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  INSERT INTO public.agro_zones (name) VALUES (trim(p ->> 'agroZone')) ON CONFLICT (name) DO NOTHING;
  SELECT id INTO v_zone FROM public.agro_zones WHERE name = trim(p ->> 'agroZone');
  IF COALESCE(p ->> 'extensionOfficer', '') <> '' THEN
    v_officer := public.ensure_extension_officer(p ->> 'extensionOfficer');
  END IF;
  INSERT INTO public.demo_plots (agro_zone_id, crop_id, variety, season_id, extension_officer_id, soil_ph, soil_nitrogen,
                                 soil_phosphorus, soil_potassium, soil_fertility_score, rainfall_mm, temperature_c,
                                 humidity_pct, yield_t_ha, production_cost_ghs, market_price_ghs)
  VALUES (v_zone, public.ensure_crop(p ->> 'crop'), COALESCE(NULLIF(p ->> 'variety', ''), 'Unspecified'),
          public.ensure_season(COALESCE(p ->> 'seasonName', 'Main'), COALESCE((p ->> 'year')::int, extract(year FROM now())::int)),
          v_officer, (p ->> 'soilPh')::numeric, (p ->> 'soilNitrogen')::numeric, (p ->> 'soilPhosphorus')::numeric,
          (p ->> 'soilPotassium')::numeric, (p ->> 'soilFertilityScore')::numeric, (p ->> 'rainfallMm')::numeric,
          (p ->> 'temperatureC')::numeric, (p ->> 'humidityPct')::numeric, COALESCE((p ->> 'yieldTHa')::numeric, 0),
          COALESCE((p ->> 'productionCostGhs')::numeric, 0), COALESCE((p ->> 'marketPriceGhs')::numeric, 0))
  RETURNING id INTO v_id;
  FOR e IN SELECT value FROM jsonb_array_elements(COALESCE(p -> 'fertilizers', '[]'::jsonb)) LOOP
    i := i + 1;
    INSERT INTO public.demo_plot_fertilizers (demo_plot_id, line_no, product, quantity, cost_ghs)
    VALUES (v_id, i, COALESCE(NULLIF(e ->> 'product', ''), 'Unspecified'),
            COALESCE((e ->> 'quantity')::numeric, 0), COALESCE((e ->> 'cost')::numeric, 0));
  END LOOP;
  RETURN v_id;
END $$;

-- ============================================================
-- 11. SIGN-UP TRIGGER
-- ============================================================
CREATE FUNCTION handle_new_user() RETURNS trigger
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
  END IF;
  RETURN new;
END $$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- ============================================================
-- 12. BACKFILL FROM LEGACY TABLES
-- ============================================================
CREATE FUNCTION pg_temp.to_num(t text) RETURNS numeric LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE WHEN t ~ '^-?[0-9]+(\.[0-9]+)?$' THEN t::numeric END $$;

CREATE FUNCTION pg_temp.to_bool(t text) RETURNS boolean LANGUAGE sql IMMUTABLE
AS $$ SELECT COALESCE(t = 'true', false) $$;

CREATE FUNCTION pg_temp.to_date(t text) RETURNS date LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE WHEN t ~ '^\d{4}-\d{2}-\d{2}' THEN left(t, 10)::date END $$;

DO $backfill$
BEGIN
  IF to_regclass('public.legacy_farmers') IS NULL THEN
    RETURN;
  END IF;

  -- lookups discovered in the legacy data
  INSERT INTO regions (name)
  SELECT DISTINCT trim(location ->> 'region') FROM legacy_farmers
   WHERE COALESCE(trim(location ->> 'region'), '') <> '' ON CONFLICT DO NOTHING;

  -- a farmer with a region but no district keeps the region via an 'Unspecified' district
  INSERT INTO districts (region_id, name)
  SELECT DISTINCT r.id, COALESCE(NULLIF(trim(l.location ->> 'district'), ''), 'Unspecified')
    FROM legacy_farmers l JOIN regions r ON r.name = trim(l.location ->> 'region')
  ON CONFLICT DO NOTHING;

  INSERT INTO agro_zones (name)
  SELECT DISTINCT trim(location ->> 'agroEcologicalZone') FROM legacy_farmers
   WHERE COALESCE(trim(location ->> 'agroEcologicalZone'), '') <> '' ON CONFLICT DO NOTHING;

  INSERT INTO crops (name)
  SELECT DISTINCT trim(extended_data ->> 'primaryCrop') FROM legacy_farmers
   WHERE COALESCE(trim(extended_data ->> 'primaryCrop'), '') <> '' ON CONFLICT DO NOTHING;

  -- stable GHFA numbers: keep each farmer's existing number, repair duplicates / gaps
  CREATE TEMP TABLE _fm AS
  WITH x AS (
    SELECT l.*,
           COALESCE(
             NULLIF(regexp_replace(COALESCE(l.extended_data ->> 'ghfaId', ''), '\D', '', 'g'), '')::int,
             CASE WHEN l.id::text LIKE '00000000-0000-4000-8000-%' THEN right(l.id::text, 12)::int END
           ) AS g
      FROM legacy_farmers l),
  y AS (
    SELECT x.*,
           CASE WHEN g IS NOT NULL AND row_number() OVER (PARTITION BY g ORDER BY created_at, id) = 1 THEN g END AS g_ok,
           CASE WHEN COALESCE(ghana_card_id, '') <> ''
                 AND row_number() OVER (PARTITION BY ghana_card_id ORDER BY created_at, id) = 1
                THEN ghana_card_id END AS card_ok
      FROM x)
  SELECT y.*,
         COALESCE(g_ok, (SELECT COALESCE(max(g_ok), 0) FROM y y2)
                        + row_number() OVER (PARTITION BY (g_ok IS NULL) ORDER BY created_at, id)) AS final_g
    FROM y;

  INSERT INTO farmers (id, ghfa_number, full_name, gender, birth_year, education_level,
                       farming_experience_years, phone, email, ghana_card_id, language, photo_url,
                       vsla_member, off_farm_income, has_savings, family_support, created_at)
  OVERRIDING SYSTEM VALUE
  SELECT id, final_g, COALESCE(NULLIF(full_name, ''), 'Unnamed Farmer'),
         CASE WHEN gender IN ('male', 'female', 'other') THEN gender ELSE 'male' END,
         CASE WHEN COALESCE(age, 0) > 0 THEN (extract(year FROM created_at)::int - age) END,
         CASE WHEN education IN ('none', 'primary', 'secondary', 'tertiary') THEN education ELSE 'primary' END,
         GREATEST(COALESCE(farming_experience, 0), 0),
         COALESCE(phone, ''), NULLIF(email, ''), card_ok,
         CASE WHEN language IN ('en', 'tw', 'ee', 'ha', 'da') THEN language ELSE 'en' END,
         photo_url,
         pg_temp.to_bool(extended_data -> 'socialFinancial' ->> 'vslaMember'),
         pg_temp.to_bool(extended_data -> 'socialFinancial' ->> 'offFarmIncome'),
         pg_temp.to_bool(extended_data -> 'socialFinancial' ->> 'hasSavings'),
         pg_temp.to_bool(extended_data -> 'socialFinancial' ->> 'familySupport'),
         created_at
    FROM _fm;

  PERFORM setval(pg_get_serial_sequence('public.farmers', 'ghfa_number'),
                 COALESCE((SELECT max(ghfa_number) FROM farmers), 0) + 1, false);

  INSERT INTO farms (farmer_id, district_id, agro_zone_id, community, latitude, longitude, size_ha,
                     land_tenure, primary_crop_id, irrigation_access, mechanisation_access,
                     practices_crop_rotation, has_quality_seeds, has_fertilizer_access, has_tools,
                     has_subsidies, road_access, storage_facilities, created_at)
  SELECT l.id, d.id, z.id, NULLIF(l.location ->> 'community', ''),
         CASE WHEN pg_temp.to_num(l.location ->> 'latitude') BETWEEN -90 AND 90 THEN NULLIF(pg_temp.to_num(l.location ->> 'latitude'), 0) END,
         CASE WHEN pg_temp.to_num(l.location ->> 'longitude') BETWEEN -180 AND 180 THEN NULLIF(pg_temp.to_num(l.location ->> 'longitude'), 0) END,
         GREATEST(COALESCE(l.farm_size, 0), 0),
         CASE WHEN l.extended_data ->> 'landTenure' IN ('owned', 'lease', 'sharecrop') THEN l.extended_data ->> 'landTenure' ELSE 'owned' END,
         c.id,
         COALESCE(l.irrigation_access, false), COALESCE(l.mechanisation_access, false),
         pg_temp.to_bool(l.extended_data -> 'cropManagement' ->> 'practicesCropRotation'),
         pg_temp.to_bool(l.extended_data -> 'inputAccess' ->> 'qualitySeeds'),
         pg_temp.to_bool(l.extended_data -> 'inputAccess' ->> 'fertilizer'),
         pg_temp.to_bool(l.extended_data -> 'inputAccess' ->> 'tools'),
         pg_temp.to_bool(l.extended_data -> 'inputAccess' ->> 'subsidies'),
         pg_temp.to_bool(l.extended_data -> 'infrastructure' ->> 'roadAccess'),
         pg_temp.to_bool(l.extended_data -> 'infrastructure' ->> 'storageFacilities'),
         l.created_at
    FROM _fm l
    LEFT JOIN regions r ON r.name = trim(l.location ->> 'region')
    LEFT JOIN districts d ON d.region_id = r.id AND d.name = COALESCE(NULLIF(trim(l.location ->> 'district'), ''), 'Unspecified')
    LEFT JOIN agro_zones z ON z.name = trim(l.location ->> 'agroEcologicalZone')
    LEFT JOIN crops c ON c.name = trim(l.extended_data ->> 'primaryCrop');

  INSERT INTO farm_previous_crops (farm_id, crop_id)
  SELECT fm.id, c.id
    FROM _fm l
    JOIN farms fm ON fm.farmer_id = l.id
    CROSS JOIN LATERAL jsonb_each_text(COALESCE(l.extended_data -> 'cropManagement' -> 'previousCrops', '{}'::jsonb)) AS k(key, val)
    JOIN crops c ON lower(replace(c.name, ' ', '')) = lower(k.key)
   WHERE k.val = 'true'
  ON CONFLICT DO NOTHING;

  INSERT INTO cooperatives (name)
  SELECT DISTINCT trim(extended_data -> 'socialFinancial' ->> 'cooperativeName') FROM _fm
   WHERE pg_temp.to_bool(extended_data -> 'socialFinancial' ->> 'cooperativeMember')
     AND COALESCE(trim(extended_data -> 'socialFinancial' ->> 'cooperativeName'), '') <> ''
  ON CONFLICT DO NOTHING;

  INSERT INTO farmer_cooperatives (farmer_id, cooperative_id)
  SELECT l.id, c.id FROM _fm l
    JOIN cooperatives c ON c.name = trim(l.extended_data -> 'socialFinancial' ->> 'cooperativeName')
   WHERE pg_temp.to_bool(l.extended_data -> 'socialFinancial' ->> 'cooperativeMember')
  ON CONFLICT DO NOTHING;

  IF to_regclass('public.legacy_field_boundaries') IS NOT NULL THEN
    INSERT INTO field_boundaries (farm_id, geometry, source, kml_filename, kml_name, created_at, updated_at)
    SELECT fm.id, fb.geometry,
           CASE WHEN fb.source IN ('kml', 'drawn', 'edited') THEN fb.source ELSE 'kml' END,
           fb.kml_filename, fb.kml_name, fb.created_at, fb.updated_at
      FROM legacy_field_boundaries fb JOIN farms fm ON fm.farmer_id = fb.farmer_id
    ON CONFLICT DO NOTHING;
  END IF;

  -- soil tests (+ crop suitability and fertilizer plan)
  IF to_regclass('public.legacy_farmsense_soil_data') IS NOT NULL THEN
    INSERT INTO soil_tests (id, farm_id, tested_on, source, report_url, ph, nitrogen, phosphorus,
                            potassium, organic_matter, moisture, texture, fertility_score,
                            fertilizer_recommendation, created_at)
    SELECT s.id, fm.id, COALESCE(pg_temp.to_date(s.report_date), s.created_at::date),
           CASE WHEN s.report_type IN ('pdf', 'csv', 'photo', 'manual') THEN s.report_type ELSE 'manual' END,
           s.report_url,
           CASE WHEN pg_temp.to_num(s.soil_data ->> 'pH') BETWEEN 0 AND 14 THEN pg_temp.to_num(s.soil_data ->> 'pH') END,
           pg_temp.to_num(s.soil_data ->> 'nitrogen'), pg_temp.to_num(s.soil_data ->> 'phosphorus'),
           pg_temp.to_num(s.soil_data ->> 'potassium'), pg_temp.to_num(s.soil_data ->> 'organicMatter'),
           pg_temp.to_num(s.soil_data ->> 'moisture'),
           CASE WHEN s.soil_data ->> 'soilTexture' IN ('clay', 'sandy', 'loamy', 'silt', 'peat') THEN s.soil_data ->> 'soilTexture' END,
           CASE WHEN pg_temp.to_num(s.soil_data ->> 'soilFertilityScore') BETWEEN 0 AND 100 THEN pg_temp.to_num(s.soil_data ->> 'soilFertilityScore') END,
           s.fertilizer_recommendation -> 0 ->> 'type',
           s.created_at
      FROM legacy_farmsense_soil_data s JOIN farms fm ON fm.farmer_id = s.farmer_id;

    INSERT INTO crops (name)
    SELECT DISTINCT trim(e ->> 'crop') FROM legacy_farmsense_soil_data s,
           jsonb_array_elements(CASE WHEN jsonb_typeof(s.crop_suitability) = 'array' THEN s.crop_suitability ELSE '[]'::jsonb END) e
     WHERE COALESCE(trim(e ->> 'crop'), '') <> '' ON CONFLICT DO NOTHING;

    INSERT INTO soil_test_crop_suitability (soil_test_id, crop_id, score)
    SELECT DISTINCT ON (s.id, c.id) s.id, c.id, LEAST(GREATEST(COALESCE(pg_temp.to_num(e ->> 'suitabilityScore'), 0), 0), 100)
      FROM legacy_farmsense_soil_data s
      JOIN soil_tests st ON st.id = s.id,
           jsonb_array_elements(CASE WHEN jsonb_typeof(s.crop_suitability) = 'array' THEN s.crop_suitability ELSE '[]'::jsonb END) e
      JOIN crops c ON c.name = trim(e ->> 'crop');

    INSERT INTO soil_test_fertilizer_plan (soil_test_id, line_no, product, quantity, timing, cost_ghs)
    SELECT s.id, (ord)::smallint, COALESCE(NULLIF(e ->> 'type', ''), 'Unspecified'),
           COALESCE(pg_temp.to_num(e ->> 'quantity'), 0), e ->> 'applicationTiming',
           COALESCE(pg_temp.to_num(e ->> 'cost'), 0)
      FROM legacy_farmsense_soil_data s
      JOIN soil_tests st ON st.id = s.id,
           jsonb_array_elements(CASE WHEN jsonb_typeof(s.fertilizer_recommendation) = 'array' THEN s.fertilizer_recommendation ELSE '[]'::jsonb END)
             WITH ORDINALITY AS t(e, ord);
  END IF;

  -- satellite observations from the admin augmentation payload
  INSERT INTO satellite_observations (farm_id, observed_on, ndvi, vhi_drought_status, soil_moisture_index,
                                      rainfall_pattern, annual_rainfall_mm, drought_risk, flood_risk, imagery_source)
  SELECT fm.id,
         COALESCE(pg_temp.to_date(eo ->> 'observationDate'), l.created_at::date),
         CASE WHEN pg_temp.to_num(eo ->> 'ndviScore') BETWEEN -1 AND 1 THEN round(pg_temp.to_num(eo ->> 'ndviScore'), 3) END,
         CASE WHEN eo ->> 'vhiDroughtStatus' IN ('normal', 'mild', 'moderate', 'severe') THEN eo ->> 'vhiDroughtStatus' END,
         pg_temp.to_num(eo ->> 'soilMoistureIndex'),
         CASE WHEN eo ->> 'rainfallPattern' IN ('bimodal', 'unimodal', 'irregular') THEN eo ->> 'rainfallPattern' END,
         pg_temp.to_num(eo ->> 'annualRainfallMm'),
         CASE WHEN eo ->> 'droughtRisk' IN ('low', 'medium', 'high') THEN eo ->> 'droughtRisk' END,
         CASE WHEN eo ->> 'floodRisk' IN ('low', 'medium', 'high') THEN eo ->> 'floodRisk' END,
         eo ->> 'imagerySource'
    FROM _fm l
    JOIN farms fm ON fm.farmer_id = l.id
    CROSS JOIN LATERAL (SELECT l.extended_data -> 'adminAugmentation' -> 'earthObservation' AS eo) x
   WHERE eo IS NOT NULL;

  -- extension reviews from the admin augmentation payload
  INSERT INTO extension_officers (name)
  SELECT DISTINCT trim(extended_data -> 'adminAugmentation' -> 'demoPlotData' ->> 'extensionOfficer') FROM _fm
   WHERE COALESCE(trim(extended_data -> 'adminAugmentation' -> 'demoPlotData' ->> 'extensionOfficer'), '') <> ''
  ON CONFLICT DO NOTHING;

  INSERT INTO farm_reviews (farm_id, reviewed_on, extension_officer_id, expected_yield_t_ha, benchmark_yield_t_ha,
                            extension_compliance_score, pest_control_capacity, field_notes)
  SELECT fm.id,
         COALESCE(pg_temp.to_date(l.extended_data -> 'adminAugmentation' ->> 'augmentedAt'), l.created_at::date),
         eo.id,
         GREATEST(COALESCE(pg_temp.to_num(dp ->> 'farmerExpectedYield'), 0), 0),
         CASE WHEN COALESCE(pg_temp.to_num(dp ->> 'benchmarkYield'), 0) > 0 THEN pg_temp.to_num(dp ->> 'benchmarkYield') ELSE 1 END,
         LEAST(GREATEST(COALESCE(pg_temp.to_num(dp ->> 'extensionComplianceScore'), 0), 0), 100),
         CASE WHEN dp ->> 'pestControlCapacity' IN ('high', 'medium', 'low') THEN dp ->> 'pestControlCapacity' ELSE 'medium' END,
         NULLIF(dp ->> 'fieldNotes', '')
    FROM _fm l
    JOIN farms fm ON fm.farmer_id = l.id
    CROSS JOIN LATERAL (SELECT l.extended_data -> 'adminAugmentation' -> 'demoPlotData' AS dp) x
    LEFT JOIN extension_officers eo ON eo.name = trim(dp ->> 'extensionOfficer')
   WHERE dp IS NOT NULL;

  -- ratings, keeping each legacy row's id so children can be linked
  IF to_regclass('public.legacy_risk_assessments') IS NOT NULL THEN
    INSERT INTO risk_assessments (id, farmer_id, season_id, assessed_at, score, profit_capacity_ghs,
                                  recommended_credit_limit_ghs, repayment_period_months, model_version)
    SELECT a.id, a.farmer_id,
           (SELECT s.id FROM seasons s WHERE s.name = 'Main' AND s.year = LEAST(GREATEST(extract(year FROM a.created_at)::int, 2024), 2030)),
           a.created_at, LEAST(GREATEST(a.score, 0), 100), GREATEST(a.profit_capacity, 0),
           GREATEST(a.safe_loan_amount, 0), GREATEST(a.recommended_repayment_period, 1), 'legacy-v1'
      FROM legacy_risk_assessments a JOIN farmers f ON f.id = a.farmer_id;

    INSERT INTO risk_assessment_factors (assessment_id, factor_code, value)
    SELECT a.id, lower(regexp_replace(k.key, '([A-Z])', '_\1', 'g')), LEAST(GREATEST(pg_temp.to_num(k.val), 0), 1)
      FROM legacy_risk_assessments a
      JOIN risk_assessments ra ON ra.id = a.id
      CROSS JOIN LATERAL jsonb_each_text(COALESCE(a.factors, '{}'::jsonb)) AS k(key, val)
     WHERE pg_temp.to_num(k.val) IS NOT NULL
       AND lower(regexp_replace(k.key, '([A-Z])', '_\1', 'g')) IN (SELECT code FROM risk_factors);

    INSERT INTO risk_assessment_recommendations (assessment_id, line_no, text)
    SELECT a.id, ord::smallint, e #>> '{}'
      FROM legacy_risk_assessments a
      JOIN risk_assessments ra ON ra.id = a.id,
           jsonb_array_elements(CASE WHEN jsonb_typeof(a.recommendations) = 'array' THEN a.recommendations ELSE '[]'::jsonb END)
             WITH ORDINALITY AS t(e, ord)
     WHERE jsonb_typeof(e) = 'string';
  END IF;

  -- demo plot benchmarks
  IF to_regclass('public.legacy_demo_plots') IS NOT NULL THEN
    INSERT INTO agro_zones (name)
    SELECT DISTINCT trim(agro_ecological_zone) FROM legacy_demo_plots
     WHERE COALESCE(trim(agro_ecological_zone), '') <> '' ON CONFLICT DO NOTHING;
    INSERT INTO crops (name)
    SELECT DISTINCT trim(crop_type) FROM legacy_demo_plots
     WHERE COALESCE(trim(crop_type), '') <> '' ON CONFLICT DO NOTHING;
    INSERT INTO extension_officers (name)
    SELECT DISTINCT trim(extension_officer) FROM legacy_demo_plots
     WHERE COALESCE(trim(extension_officer), '') <> '' ON CONFLICT DO NOTHING;

    INSERT INTO demo_plots (id, agro_zone_id, crop_id, variety, season_id, extension_officer_id, soil_ph,
                            soil_nitrogen, soil_phosphorus, soil_potassium, soil_fertility_score,
                            rainfall_mm, temperature_c, humidity_pct, yield_t_ha, production_cost_ghs,
                            market_price_ghs, created_at)
    SELECT d.id, z.id, c.id, COALESCE(NULLIF(d.variety, ''), 'Unspecified'),
           (SELECT s.id FROM seasons s WHERE s.name = CASE WHEN d.season ILIKE 'minor%' THEN 'Minor' ELSE 'Main' END
               AND s.year = LEAST(GREATEST(COALESCE(d.year, 2025), 2024), 2030)),
           eo.id,
           CASE WHEN pg_temp.to_num(d.soil_test_results ->> 'pH') BETWEEN 0 AND 14 THEN pg_temp.to_num(d.soil_test_results ->> 'pH') END,
           pg_temp.to_num(d.soil_test_results ->> 'nitrogen'), pg_temp.to_num(d.soil_test_results ->> 'phosphorus'),
           pg_temp.to_num(d.soil_test_results ->> 'potassium'), pg_temp.to_num(d.soil_test_results ->> 'soilFertilityScore'),
           pg_temp.to_num(d.weather_conditions ->> 'rainfall'), pg_temp.to_num(d.weather_conditions ->> 'temperature'),
           pg_temp.to_num(d.weather_conditions ->> 'humidity'),
           GREATEST(COALESCE(d.yield_achieved, 0), 0), GREATEST(COALESCE(d.production_cost, 0), 0),
           GREATEST(COALESCE(d.market_price, 0), 0), d.created_at
      FROM legacy_demo_plots d
      JOIN agro_zones z ON z.name = trim(d.agro_ecological_zone)
      JOIN crops c ON c.name = trim(d.crop_type)
      LEFT JOIN extension_officers eo ON eo.name = trim(d.extension_officer);

    INSERT INTO demo_plot_fertilizers (demo_plot_id, line_no, product, quantity, cost_ghs)
    SELECT d.id, ord::smallint, COALESCE(NULLIF(e ->> 'type', ''), 'Unspecified'),
           COALESCE(pg_temp.to_num(e ->> 'quantity'), 0), COALESCE(pg_temp.to_num(e ->> 'cost'), 0)
      FROM legacy_demo_plots d
      JOIN demo_plots dp ON dp.id = d.id,
           jsonb_array_elements(CASE WHEN jsonb_typeof(d.fertilizer_used) = 'array' THEN d.fertilizer_used ELSE '[]'::jsonb END)
             WITH ORDINALITY AS t(e, ord);
  END IF;

  DROP TABLE _fm;
END
$backfill$;

-- ============================================================
-- 13. PRIVILEGES
-- ============================================================
-- Nothing here is for anonymous visitors: every read and write needs a signed-in user.
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, PUBLIC;
GRANT SELECT ON supply_balances, farmer_repayment_record, supplier_farmer_directory,
                supplier_supply_list, farmer_supply_offers, farmer_viewers TO authenticated;
GRANT EXECUTE ON FUNCTION
  current_app_role(), my_farmer_id(), my_supplier_id(), is_approved_supplier(), is_admin(),
  owns_farm(uuid), risk_band_for(numeric), respond_to_supply(uuid, boolean), create_supply_offer(uuid, date, text, jsonb),
  supplier_farm_report(uuid, text), admin_save_rating(uuid, jsonb), admin_add_demo_plot(jsonb),
  ensure_district(text, text), ensure_crop(text),
  ensure_cooperative(text), ensure_extension_officer(text), ensure_season(text, integer)
  TO authenticated;
