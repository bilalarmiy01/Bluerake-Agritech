export const ghs = (n: number): string => `GH₵${Math.round(n).toLocaleString('en-GH')}`;

export const dateText = (iso: string | null | undefined): string => {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

export const firstName = (fullName: string): string => fullName.trim().split(/\s+/)[0] || fullName;
