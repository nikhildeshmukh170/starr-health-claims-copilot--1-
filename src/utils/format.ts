export function formatInrFromPaise(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  return `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
}

export function formatInr(amount: number | null | undefined): string {
  if (amount === null || amount === undefined) return '—';
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatFlagLabel(flag: string): string {
  switch (flag) {
    case 'duplicate_bill':
      return 'Duplicate bill';
    case 'impossible_dates':
      return 'Impossible dates';
    case 'total_mismatch':
      return 'Total mismatch';
    case 'name_age_mismatch':
      return 'Name/age mismatch';
    default:
      return flag.replace(/_/g, ' ');
  }
}

export function initialsFromName(name: string | null | undefined): string {
  if (!name) return 'OP';
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

export function relativeAgeDays(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const days = Math.max(0, diffMs / 86_400_000);
  if (days < 1) return `${Math.max(1, Math.round(diffMs / 3_600_000))}h`;
  return `${days.toFixed(1)}d`;
}
