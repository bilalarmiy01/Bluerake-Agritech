// GHFA farmer IDs: the database stores a plain integer (farmers.ghfa_number);
// the human-readable "GHFA001" form is derived here and never stored.

export function formatGhfa(num: number): string {
  return `GHFA${String(num).padStart(3, '0')}`;
}

export function extractGhfaNumber(id: string): number | null {
  const cleaned = id.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const match = cleaned.match(/^GHFA(\d+)$/);
  return match ? parseInt(match[1], 10) : null;
}

export function isGhfaId(id: string): boolean {
  return extractGhfaNumber(id) !== null;
}

export function normalizeGhfaId(input: string): string {
  const num = extractGhfaNumber(input);
  return num !== null ? formatGhfa(num) : input.trim();
}
