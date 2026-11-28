// Field boundary service — KML parsing, geometry maths and persistence for the
// Earth Observation & Geospatial Metrics map. Mirrors the app's dual-persistence
// pattern (Supabase first, LocalStorage fallback) used in centralIntelligence.ts.

import { supabase } from '../lib/supabase';
import { ghfaToUuid, uuidToGhfa } from './centralIntelligence';

/** [longitude, latitude] — GeoJSON order. */
export type LonLat = [number, number];

export interface FieldBoundary {
  farmerId: string;
  /** Closed outer ring, [lon, lat] */
  ring: LonLat[];
  areaHa: number;
  centroid: { lat: number; lon: number };
  source: 'kml' | 'drawn' | 'edited';
  kmlFilename?: string;
  kmlName?: string;
  updatedAt: string;
}

export interface KmlPlacemark {
  name: string;
  ring: LonLat[] | null; // null => Point-only placemark
  point?: LonLat;
}

const LS_KEY = 'bluerake_field_boundaries_v1';

// ── Geometry ────────────────────────────────────────────────────────────────

export function closeRing(ring: LonLat[]): LonLat[] {
  if (ring.length < 3) return ring;
  const [a, b] = [ring[0], ring[ring.length - 1]];
  return a[0] === b[0] && a[1] === b[1] ? ring : [...ring, a];
}

/** Planar area on a local equirectangular projection — accurate to well under 1% for farm-sized polygons. */
export function ringAreaHa(ring: LonLat[]): number {
  if (ring.length < 4) return 0;
  const lat0 = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  const mPerDegLat = 111_320;
  const mPerDegLon = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const x1 = ring[i][0] * mPerDegLon, y1 = ring[i][1] * mPerDegLat;
    const x2 = ring[i + 1][0] * mPerDegLon, y2 = ring[i + 1][1] * mPerDegLat;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum / 2) / 10_000;
}

export function ringCentroid(ring: LonLat[]): { lat: number; lon: number } {
  const pts = ring.length > 1 ? ring.slice(0, -1) : ring;
  const n = Math.max(pts.length, 1);
  return {
    lon: pts.reduce((s, p) => s + p[0], 0) / n,
    lat: pts.reduce((s, p) => s + p[1], 0) / n,
  };
}

// ── KML parsing ─────────────────────────────────────────────────────────────

function parseCoordText(text: string): LonLat[] {
  return text
    .trim()
    .split(/\s+/)
    .map((tuple) => tuple.split(',').map(Number))
    .filter((c) => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))
    .map((c) => [c[0], c[1]] as LonLat);
}

/** Parse a Google Earth / QGIS KML string into placemarks (Polygon and Point geometries). */
export function parseKml(content: string): KmlPlacemark[] {
  const doc = new DOMParser().parseFromString((content.charCodeAt(0) === 0xfeff ? content.slice(1) : content), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    throw new Error('Invalid KML: the file is not well-formed XML.');
  }

  const byLocal = (el: Element | Document, local: string) =>
    Array.from(el.getElementsByTagName('*')).filter((n) => n.localName === local);

  const result: KmlPlacemark[] = [];
  for (const pm of byLocal(doc, 'Placemark')) {
    const name = byLocal(pm, 'name')[0]?.textContent?.trim() || '';
    const polygon = byLocal(pm, 'Polygon')[0];
    if (polygon) {
      const outer = byLocal(polygon, 'outerBoundaryIs')[0] ?? polygon;
      const coords = byLocal(outer, 'coordinates')[0]?.textContent ?? '';
      const ring = closeRing(parseCoordText(coords));
      if (ring.length >= 4) {
        result.push({ name, ring });
        continue;
      }
    }
    const pointCoords = byLocal(pm, 'Point')[0] && byLocal(pm, 'coordinates')[0]?.textContent;
    if (pointCoords) {
      const pt = parseCoordText(pointCoords)[0];
      if (pt) result.push({ name, ring: null, point: pt });
    }
  }
  return result;
}

export function buildBoundary(
  farmerId: string,
  ring: LonLat[],
  source: FieldBoundary['source'],
  extra: Pick<FieldBoundary, 'kmlFilename' | 'kmlName'> = {}
): FieldBoundary {
  const closed = closeRing(ring);
  return {
    farmerId,
    ring: closed,
    areaHa: Math.round(ringAreaHa(closed) * 100) / 100,
    centroid: ringCentroid(closed),
    source,
    ...extra,
    updatedAt: new Date().toISOString(),
  };
}

// ── Persistence ─────────────────────────────────────────────────────────────

function readLocal(): Record<string, FieldBoundary> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeLocal(all: Record<string, FieldBoundary>) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable */
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fromRow(row: any): FieldBoundary | null {
  const ring = row?.geometry?.coordinates?.[0] as LonLat[] | undefined;
  if (!ring || ring.length < 4) return null;
  return {
    farmerId: uuidToGhfa(row.farmer_id),
    ring,
    areaHa: Number(row.area_ha) || 0,
    centroid: { lat: Number(row.centroid_lat), lon: Number(row.centroid_lon) },
    source: row.source,
    kmlFilename: row.kml_filename ?? undefined,
    kmlName: row.kml_name ?? undefined,
    updatedAt: row.updated_at,
  };
}

export const fieldBoundaryService = {
  /** All boundaries keyed by farmer id. Supabase wins; LocalStorage fills gaps / offline. */
  async getAll(): Promise<Record<string, FieldBoundary>> {
    const local = readLocal();
    try {
      const { data, error } = await supabase.from('field_boundaries').select('*');
      if (error) throw error;
      const merged = { ...local };
      for (const row of data || []) {
        const b = fromRow(row);
        if (b) merged[b.farmerId] = b;
      }
      return merged;
    } catch (err) {
      console.warn('field_boundaries unavailable, using local cache:', err);
      return local;
    }
  },

  async save(boundary: FieldBoundary, updatedBy = 'Central System Admin'): Promise<{ remote: boolean }> {
    const all = readLocal();
    all[boundary.farmerId] = boundary;
    writeLocal(all);
    try {
      const { error } = await supabase.from('field_boundaries').upsert(
        {
          farmer_id: ghfaToUuid(boundary.farmerId),
          geometry: { type: 'Polygon', coordinates: [boundary.ring] },
          area_ha: boundary.areaHa,
          centroid_lat: boundary.centroid.lat,
          centroid_lon: boundary.centroid.lon,
          source: boundary.source,
          kml_filename: boundary.kmlFilename ?? null,
          kml_name: boundary.kmlName ?? null,
          updated_by: updatedBy,
          updated_at: boundary.updatedAt,
        },
        { onConflict: 'farmer_id' }
      );
      if (error) throw error;
      return { remote: true };
    } catch (err) {
      console.warn('Boundary saved locally only (Supabase write failed):', err);
      return { remote: false };
    }
  },

  async remove(farmerId: string): Promise<void> {
    const all = readLocal();
    delete all[farmerId];
    writeLocal(all);
    try {
      await supabase.from('field_boundaries').delete().eq('farmer_id', ghfaToUuid(farmerId));
    } catch (err) {
      console.warn('Boundary delete failed remotely:', err);
    }
  },
};
