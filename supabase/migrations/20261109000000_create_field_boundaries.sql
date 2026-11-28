/*
# Field Boundaries (Earth Observation & Geospatial Metrics)

Stores the mapped field polygon for each farmer. Boundaries are created by
KML upload in the Admin Secondary Data Augmentation Module and can be edited
(vertex drag / redraw) by the admin on the map.

## New table
- **field_boundaries** — one row per farmer (UNIQUE farmer_id).
  - geometry: GeoJSON Polygon (WGS84, [lon, lat] order) as JSONB
  - area_ha / centroid_lat / centroid_lon: derived on save by the client
  - source: 'kml' | 'drawn' | 'edited'
  - kml_filename, kml_name: provenance of the original upload
  - updated_by: admin label

## Security
RLS enabled. Follows the existing project convention (anon + authenticated,
USING (true)) until auth is wired to Supabase. Tighten alongside the other tables.
*/

CREATE TABLE IF NOT EXISTS field_boundaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id uuid NOT NULL UNIQUE REFERENCES farmers(id) ON DELETE CASCADE,
  geometry jsonb NOT NULL,
  area_ha numeric NOT NULL DEFAULT 0,
  centroid_lat numeric,
  centroid_lon numeric,
  source text NOT NULL DEFAULT 'kml',
  kml_filename text,
  kml_name text,
  updated_by text NOT NULL DEFAULT 'Central System Admin',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE field_boundaries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_field_boundaries" ON field_boundaries;
CREATE POLICY "anon_select_field_boundaries" ON field_boundaries FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_field_boundaries" ON field_boundaries;
CREATE POLICY "anon_insert_field_boundaries" ON field_boundaries FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_field_boundaries" ON field_boundaries;
CREATE POLICY "anon_update_field_boundaries" ON field_boundaries FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_field_boundaries" ON field_boundaries;
CREATE POLICY "anon_delete_field_boundaries" ON field_boundaries FOR DELETE
  TO anon, authenticated USING (true);

CREATE INDEX IF NOT EXISTS idx_field_boundaries_farmer_id ON field_boundaries(farmer_id);
