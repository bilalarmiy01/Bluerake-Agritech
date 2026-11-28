// Demo KML field boundaries for testing the Earth Observation map without field data.
// Files live in src/assets/demo-kml/ (real Greater Accra / Volta plots from the FieldSight webapp)
// and are bundled lazily — each is only fetched when chosen.

const modules = import.meta.glob('../assets/demo-kml/*.kml', {
  query: '?raw',
  import: 'default',
}) as Record<string, () => Promise<string>>;

export interface DemoKml {
  /** File name, e.g. "Phase_2_Plot_1.kml" */
  filename: string;
  /** Human label, e.g. "Phase 2 Plot 1" */
  label: string;
  load: () => Promise<string>;
}

/** Test data for development builds only. Empty in production so real users never see it. */
export const DEMO_KMLS: DemoKml[] = (import.meta.env.DEV ? Object.entries(modules) : [])
  .map(([path, load]) => {
    const filename = path.split('/').pop() as string;
    return { filename, label: filename.replace(/\.kml$/i, '').replace(/_/g, ' '), load };
  })
  .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
