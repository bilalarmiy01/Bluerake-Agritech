// Field boundary map for the "Earth Observation & Geospatial Metrics" module.
// Adapted from the FieldSight webapp (FieldMap + FieldPreview): Street/Satellite base
// layers, labelled polygons, point fallback, and fill colour driven by the risk level
// produced by the assessment engine. Adds KML upload + admin boundary editing.

/* eslint-disable @typescript-eslint/no-explicit-any -- Geoman augments Leaflet at runtime (`.pm`) with partial typings */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@geoman-io/leaflet-geoman-free';
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css';
import toast from 'react-hot-toast';
import { Upload, Pencil, Save, X, Trash2, Maximize2, Layers as LayersIcon } from 'lucide-react';
import type { FarmerIntelligenceProfile } from '../services/centralIntelligence';
import {
  buildBoundary,
  fieldBoundaryService,
  parseKml,
  type FieldBoundary,
  type LonLat,
} from '../services/fieldBoundaries';
import { DEMO_KMLS } from '../services/demoKml';

type BaseName = 'Street' | 'Satellite';
type Scope = 'selected' | 'all';

const TILE_DEFS: Record<BaseName, { url: string; opts: L.TileLayerOptions }> = {
  Street: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    opts: {
      maxZoom: 21,
      maxNativeZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    },
  },
  Satellite: {
    url: 'https://mt{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
    opts: { subdomains: ['0', '1', '2', '3'], maxZoom: 21, maxNativeZoom: 20, attribution: '© Google' },
  },
};

const RISK_COLOURS = {
  Low: '#1E7A4A',
  Medium: '#C28A3A',
  High: '#B91C1C',
  none: '#6B7280',
} as const;

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const riskOf = (p: FarmerIntelligenceProfile) => p.riskAssessment?.riskLevel;
const colourOf = (p: FarmerIntelligenceProfile) => RISK_COLOURS[riskOf(p) ?? 'none'];

interface Props {
  profiles: FarmerIntelligenceProfile[];
  selectedFarmerId: string;
  onSelectFarmer?: (farmerId: string) => void;
  /** Fired after a boundary is saved/removed so the parent can use the mapped area. */
  onBoundaryChanged?: (farmerId: string, boundary: FieldBoundary | null) => void;
}

export default function FieldBoundaryMap({
  profiles,
  selectedFarmerId,
  onSelectFarmer,
  onBoundaryChanged,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayersRef = useRef<Record<string, L.TileLayer>>({});
  const groupRef = useRef<L.FeatureGroup | null>(null);
  const layerByFarmer = useRef<Map<string, L.Layer>>(new Map());
  const draftRef = useRef<L.Polygon | null>(null);
  const lastFitKey = useRef<string>('');
  const fileRef = useRef<HTMLInputElement>(null);

  const [base, setBase] = useState<BaseName>('Satellite');
  const [scope, setScope] = useState<Scope>('selected');
  const [boundaries, setBoundaries] = useState<Record<string, FieldBoundary>>({});
  const [editing, setEditing] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [busy, setBusy] = useState(false);

  const selected = useMemo(
    () => profiles.find((p) => p.farmer.id === selectedFarmerId),
    [profiles, selectedFarmerId]
  );
  const selectedBoundary = boundaries[selectedFarmerId];

  const reload = useCallback(async () => {
    try {
      setBoundaries(await fieldBoundaryService.getAll());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load field maps.');
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  // ── Map lifecycle ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, { center: [7.9, -1.0], zoom: 6, zoomControl: true });
    (Object.keys(TILE_DEFS) as BaseName[]).forEach((name) => {
      baseLayersRef.current[name] = L.tileLayer(TILE_DEFS[name].url, TILE_DEFS[name].opts);
    });
    baseLayersRef.current[base].addTo(map);
    groupRef.current = L.featureGroup().addTo(map);
    mapRef.current = map;
    const t = setTimeout(() => map.invalidateSize(), 120);
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(containerRef.current);
    return () => {
      clearTimeout(t);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    Object.entries(baseLayersRef.current).forEach(([name, layer]) => {
      if (name === base) layer.addTo(map);
      else map.removeLayer(layer);
    });
  }, [base]);

  // ── Draw polygons / point fallbacks ───────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    const group = groupRef.current;
    if (!map || !group || editing) return; // never rebuild while the admin is mid-edit

    group.clearLayers();
    layerByFarmer.current.clear();

    const visible = scope === 'all' ? profiles : profiles.filter((p) => p.farmer.id === selectedFarmerId);

    visible.forEach((p) => {
      const f = p.farmer;
      const col = colourOf(p);
      const isSel = f.id === selectedFarmerId;
      const style: L.PathOptions = {
        color: col,
        weight: isSel ? 3 : 2,
        opacity: 0.9,
        fillColor: col,
        fillOpacity: p.riskAssessment ? 0.3 : 0.15,
        dashArray: p.riskAssessment ? undefined : '6 4',
      };
      const b = boundaries[f.id];
      let layer: L.Layer | null = null;
      let tooltipDir: L.Direction = 'center';

      if (b) {
        layer = L.polygon(
          b.ring.map(([lon, lat]) => [lat, lon] as L.LatLngTuple),
          style
        );
      } else if (f.location?.latitude && f.location?.longitude) {
        // Point fallback — no boundary yet: circle of equal area to the declared farm size
        const radius = Math.sqrt(((f.farmSize || 1) * 10_000) / Math.PI);
        layer = L.circle([f.location.latitude, f.location.longitude], { ...style, radius, dashArray: '2 6' });
        tooltipDir = 'top';
      }
      if (!layer) return;

      const risk = riskOf(p);
      (layer as L.Path).bindPopup(popupHtml(p, b), { maxWidth: 260 });
      (layer as L.Path).bindTooltip(
        `<strong>${esc(f.fullName)}</strong><br/><span>${esc(f.id)}${risk ? ` · ${risk} risk` : ' · not assessed'}</span>`,
        { permanent: true, direction: tooltipDir, className: 'bluerake-field-label' }
      );
      layer.on('click', () => {
        if (f.id !== selectedFarmerId) onSelectFarmer?.(f.id);
      });
      group.addLayer(layer);
      layerByFarmer.current.set(f.id, layer);
    });

    const fitKey = `${scope}|${selectedFarmerId}|${layerByFarmer.current.size}`;
    if (fitKey !== lastFitKey.current && group.getLayers().length) {
      lastFitKey.current = fitKey;
      try {
        map.fitBounds(group.getBounds().pad(0.15), { maxZoom: 18 });
      } catch {
        /* invalid bounds */
      }
    }
  }, [profiles, boundaries, scope, selectedFarmerId, editing, onSelectFarmer]);

  const fit = () => {
    const g = groupRef.current;
    if (g && g.getLayers().length) mapRef.current?.fitBounds(g.getBounds().pad(0.15), { maxZoom: 18 });
  };

  // ── Editing ───────────────────────────────────────────────────────────────
  const cancelEdit = () => {
    const map = mapRef.current;
    (map as any)?.pm?.disableDraw();
    map?.off('pm:create');
    if (draftRef.current) {
      map?.removeLayer(draftRef.current);
      draftRef.current = null;
    }
    const existing = layerByFarmer.current.get(selectedFarmerId) as any;
    existing?.pm?.disable();
    setDrawing(false);
    setEditing(false);
    lastFitKey.current = ''; // refit after redraw
  };

  const startEdit = () => {
    const map = mapRef.current;
    if (!map || !selected) return;
    setScope('selected');
    setEditing(true);

    const existing = layerByFarmer.current.get(selectedFarmerId) as any;
    if (selectedBoundary && existing?.pm) {
      existing.closePopup?.();
      existing.pm.enable({ allowSelfIntersection: false, snappable: true });
      toast('Drag vertices or midpoints to reshape. Click Save when finished.', { icon: '✏️' });
    } else {
      setDrawing(true);
      (map as any).pm.setPathOptions({ color: colourOf(selected), fillColor: colourOf(selected) });
      (map as any).pm.enableDraw('Polygon', { allowSelfIntersection: false });
      map.once('pm:create', (e: any) => {
        draftRef.current = e.layer as L.Polygon;
        e.layer.pm.enable({ allowSelfIntersection: false });
        setDrawing(false);
      });
      toast('Click the map to outline the field; click the first point to finish.', { icon: '✏️' });
    }
  };

  const saveEdit = async () => {
    const layer = (draftRef.current ?? layerByFarmer.current.get(selectedFarmerId)) as L.Polygon | undefined;
    if (!layer || !selected) {
      toast.error('Finish drawing the boundary before saving.');
      return;
    }
    const latlngs = (layer.getLatLngs() as L.LatLng[][])[0];
    if (!latlngs || latlngs.length < 3) {
      toast.error('A boundary needs at least 3 points.');
      return;
    }
    setBusy(true);
    const ring: LonLat[] = latlngs.map((ll) => [ll.lng, ll.lat]);
    const boundary = buildBoundary(selectedFarmerId, ring, selectedBoundary ? 'edited' : 'drawn', {
      kmlFilename: selectedBoundary?.kmlFilename,
      kmlName: selectedBoundary?.kmlName,
    });
    try {
      await fieldBoundaryService.save(boundary);
    } catch (err) {
      setBusy(false);
      toast.error(err instanceof Error ? err.message : 'Could not save the field map.');
      return;
    }
    (layer as any).pm?.disable();
    if (draftRef.current) {
      mapRef.current?.removeLayer(draftRef.current);
      draftRef.current = null;
    }
    setBoundaries((prev) => ({ ...prev, [selectedFarmerId]: boundary }));
    setEditing(false);
    lastFitKey.current = '';
    setBusy(false);
    onBoundaryChanged?.(selectedFarmerId, boundary);
    toast.success(`Field map saved: ${boundary.areaHa.toFixed(2)} ha`);
  };

  const removeBoundary = async () => {
    if (!selected || !selectedBoundary) return;
    if (!window.confirm(`Remove the mapped boundary for ${selected.farmer.fullName} (${selected.farmer.id})?`)) return;
    setBusy(true);
    try {
      await fieldBoundaryService.remove(selectedFarmerId);
    } catch (err) {
      setBusy(false);
      toast.error(err instanceof Error ? err.message : 'Could not remove the field map.');
      return;
    }
    setBoundaries((prev) => {
      const next = { ...prev };
      delete next[selectedFarmerId];
      return next;
    });
    setBusy(false);
    onBoundaryChanged?.(selectedFarmerId, null);
    toast.success('Field map removed');
  };

  // ── KML upload ────────────────────────────────────────────────────────────
  /** Parse KML text and store its polygon as the boundary for one farmer. Throws on unusable KML. */
  const applyKml = async (text: string, filename: string, profile: FarmerIntelligenceProfile) => {
    const placemarks = parseKml(text);
    const polys = placemarks.filter((p) => p.ring);
    if (!polys.length) {
      throw new Error(
        placemarks.length
          ? 'This KML only contains points. A Polygon boundary is required.'
          : 'No Placemarks found in this KML.'
      );
    }
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const keys = [profile.farmer.id, profile.farmer.fullName, filename.replace(/\.kml$/i, '')].map(norm);
    const match = polys.find((p) => keys.includes(norm(p.name))) ?? polys[0];
    const boundary = buildBoundary(profile.farmer.id, match.ring!, 'kml', {
      kmlFilename: filename,
      kmlName: match.name || undefined,
    });
    await fieldBoundaryService.save(boundary);
    setBoundaries((prev) => ({ ...prev, [profile.farmer.id]: boundary }));
    lastFitKey.current = '';
    onBoundaryChanged?.(profile.farmer.id, boundary);
    const multi =
      polys.length > 1 && !keys.includes(norm(match.name))
        ? ` (${polys.length} polygons in file, none named for this farmer; used the first)`
        : '';
    return { boundary, label: match.name || filename, multi };
  };

  const handleKml = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selected) return;
    setBusy(true);
    try {
      const r = await applyKml(await file.text(), file.name, selected);
      toast.success(
        `Imported "${r.label}" — ${r.boundary.areaHa.toFixed(2)} ha${r.multi}`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not read KML file.');
    } finally {
      setBusy(false);
    }
  };

  // ── Demo KMLs (testing) ───────────────────────────────────────────────────
  const loadDemoForSelected = async (filename: string) => {
    const demo = DEMO_KMLS.find((d) => d.filename === filename);
    if (!demo || !selected) return;
    if (selectedBoundary && !window.confirm(`Replace the existing boundary for ${selected.farmer.id} with demo "${demo.label}"?`)) return;
    setBusy(true);
    try {
      const r = await applyKml(await demo.load(), demo.filename, selected);
      toast.success(`Demo "${demo.label}" loaded for ${selected.farmer.id} — ${r.boundary.areaHa.toFixed(2)} ha`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load demo KML.');
    } finally {
      setBusy(false);
    }
  };

  const loadDemoForAll = async () => {
    if (!profiles.length || !DEMO_KMLS.length) return;
    const overwrites = profiles.filter((p) => boundaries[p.farmer.id]).length;
    if (
      overwrites &&
      !window.confirm(`${overwrites} farmer(s) already have a boundary. Replace them with demo KMLs?`)
    ) {
      return;
    }
    setBusy(true);
    let ok = 0;
    for (let i = 0; i < profiles.length; i++) {
      const demo = DEMO_KMLS[i % DEMO_KMLS.length];
      try {
        await applyKml(await demo.load(), demo.filename, profiles[i]);
        ok++;
      } catch (err) {
        console.warn(`Demo KML failed for ${profiles[i].farmer.id}:`, err);
      }
    }
    setBusy(false);
    setScope('all');
    toast.success(
      `Demo boundaries assigned to ${ok} of ${profiles.length} farmers` +
        (profiles.length > DEMO_KMLS.length ? ` (${DEMO_KMLS.length} demo files, so some are reused)` : '')
    );
  };

  const mappedCount = profiles.filter((p) => boundaries[p.farmer.id]).length;
  const btn =
    'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50';
  const seg = (active: boolean) =>
    `px-3 py-1.5 text-xs font-semibold ${active ? 'bg-cyan-700 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`;

  return (
    <div className="bg-white border border-cyan-200 rounded-xl overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 p-3 border-b border-cyan-100 bg-cyan-50/60">
        <div className="inline-flex rounded-lg overflow-hidden border border-gray-300">
          {(['Street', 'Satellite'] as BaseName[]).map((n) => (
            <button key={n} type="button" onClick={() => setBase(n)} className={seg(base === n)}>
              {n}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-lg overflow-hidden border border-gray-300">
          <button type="button" onClick={() => setScope('selected')} disabled={editing} className={seg(scope === 'selected')}>
            This field
          </button>
          <button type="button" onClick={() => setScope('all')} disabled={editing} className={seg(scope === 'all')}>
            All fields ({mappedCount} mapped)
          </button>
        </div>
        <button type="button" onClick={fit} className={`${btn} bg-white border-gray-300 text-gray-700`}>
          <Maximize2 className="w-3.5 h-3.5" /> Fit
        </button>

        <div className="flex-1" />

        <input ref={fileRef} type="file" accept=".kml,application/vnd.google-earth.kml+xml" className="hidden" onChange={handleKml} />
        {!editing ? (
          <>
            <button
              type="button"
              disabled={!selected || busy}
              onClick={() => fileRef.current?.click()}
              className={`${btn} bg-white border-cyan-600 text-cyan-800 hover:bg-cyan-50`}
            >
              <Upload className="w-3.5 h-3.5" /> {selectedBoundary ? 'Replace KML' : 'Upload KML'}
            </button>
            <button
              type="button"
              disabled={!selected || busy}
              onClick={startEdit}
              className={`${btn} bg-white border-purple-600 text-purple-800 hover:bg-purple-50`}
            >
              <Pencil className="w-3.5 h-3.5" /> {selectedBoundary ? 'Edit boundary' : 'Draw boundary'}
            </button>
            {DEMO_KMLS.length > 0 && (
            <select
              aria-label="Load a demo KML for the selected farmer"
              disabled={!selected || busy}
              value=""
              onChange={(e) => e.target.value && loadDemoForSelected(e.target.value)}
              className={`${btn} bg-white border-gray-300 text-gray-700`}
            >
              <option value="">Demo KML…</option>
              {DEMO_KMLS.map((d) => (
                <option key={d.filename} value={d.filename}>
                  {d.label}
                </option>
              ))}
            </select>
            )}
            {DEMO_KMLS.length > 0 && (
            <button
              type="button"
              disabled={!profiles.length || busy}
              onClick={loadDemoForAll}
              title="Assign a different demo boundary to every registered farmer"
              className={`${btn} bg-white border-gray-300 text-gray-700 hover:bg-gray-50`}
            >
              Demo: all farmers
            </button>
            )}
            {selectedBoundary && (
              <button
                type="button"
                disabled={busy}
                onClick={removeBoundary}
                className={`${btn} bg-white border-red-300 text-red-700 hover:bg-red-50`}
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={busy || drawing}
              onClick={saveEdit}
              className={`${btn} bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700`}
            >
              <Save className="w-3.5 h-3.5" /> Save boundary
            </button>
            <button type="button" onClick={cancelEdit} className={`${btn} bg-white border-gray-300 text-gray-700`}>
              <X className="w-3.5 h-3.5" /> Cancel
            </button>
          </>
        )}
      </div>

      {/* Map */}
      <div className="relative">
        <div ref={containerRef} className="h-[26rem] w-full z-0" />

        {/* Legend */}
        <div className="absolute bottom-3 left-3 z-[500] bg-white/95 backdrop-blur rounded-lg shadow border border-gray-200 px-3 py-2 text-[11px] text-gray-700">
          <div className="flex items-center gap-1 font-semibold mb-1">
            <LayersIcon className="w-3 h-3" /> Risk (assessment engine)
          </div>
          {(['Low', 'Medium', 'High'] as const).map((k) => (
            <div key={k} className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-sm" style={{ background: RISK_COLOURS[k] }} /> {k}
            </div>
          ))}
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-sm border border-dashed" style={{ borderColor: RISK_COLOURS.none }} /> Not yet assessed
          </div>
        </div>

        {!selectedBoundary && !editing && selected && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[500] bg-amber-50 border border-amber-300 text-amber-900 text-xs rounded-lg px-3 py-1.5 shadow">
            No boundary mapped for {selected.farmer.id}. Upload a KML or draw one.
          </div>
        )}
      </div>

      {/* Footer facts */}
      <div className="px-4 py-2 border-t border-cyan-100 text-xs text-gray-600 flex flex-wrap gap-x-6 gap-y-1">
        {selectedBoundary ? (
          <>
            <span>
              Mapped area: <strong>{selectedBoundary.areaHa.toFixed(2)} ha</strong>
              {selected?.farmer.farmSize ? ` (declared ${selected.farmer.farmSize} ha)` : ''}
            </span>
            <span>
              Centroid: {selectedBoundary.centroid.lat.toFixed(5)}, {selectedBoundary.centroid.lon.toFixed(5)}
            </span>
            <span>
              Source: {selectedBoundary.source}
              {selectedBoundary.kmlFilename ? ` (${selectedBoundary.kmlFilename})` : ''}
            </span>
            <span>Updated: {new Date(selectedBoundary.updatedAt).toLocaleString()}</span>
          </>
        ) : (
          <span>Boundary data comes from KML upload and is stored in Supabase (field_boundaries).</span>
        )}
      </div>
    </div>
  );
}

function popupHtml(p: FarmerIntelligenceProfile, b?: FieldBoundary) {
  const f = p.farmer;
  const risk = p.riskAssessment;
  const col = colourOf(p);
  const area = b ? `${b.areaHa.toFixed(2)} ha` : f.farmSize ? `${f.farmSize} ha (declared)` : '–';
  return `
    <div style="font-family:inherit;min-width:190px">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div><strong>${esc(f.fullName)}</strong><div style="font-size:11px;color:#6b7280">${esc(f.id)}</div></div>
        <span style="background:${col}22;color:${col};padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;white-space:nowrap">
          ${risk ? `${esc(risk.riskLevel)} risk` : 'Not assessed'}
        </span>
      </div>
      <div style="display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin-top:8px;font-size:12px">
        <span style="color:#6b7280">Area</span><span>${esc(area)}</span>
        <span style="color:#6b7280">Crop</span><span>${esc(f.extendedData?.primaryCrop || '–')}</span>
        <span style="color:#6b7280">Location</span><span>${esc([f.location?.district, f.location?.region].filter(Boolean).join(', ') || '–')}</span>
        ${risk ? `<span style="color:#6b7280">Score</span><span>${esc(risk.score)}/100</span>` : ''}
      </div>
    </div>`;
}
