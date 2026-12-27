import type { RulesVersion } from '../types.js';

export const M7_EFFECTIVE_DATE = '2027-01-01';

/**
 * Selects the applicable policy rules version strictly based on the claim's
 * admission date (NOT processing date or deployment date).
 *
 * - admission_date < 2027-01-01  => 'v1'
 * - admission_date >= 2027-01-01 => 'v2' (M7 change request)
 */
export function selectRulesVersion(admissionDate: string | null | undefined): RulesVersion {
  if (!admissionDate) {
    return 'v1';
  }
  const normalized = normalizeIsoDate(admissionDate);
  if (!normalized) {
    return 'v1';
  }
  return normalized >= M7_EFFECTIVE_DATE ? 'v2' : 'v1';
}

export function normalizeIsoDate(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const year = Number(y);
    const month = Number(m);
    const day = Number(d);
    if (!isValidCalendarDate(year, month, day)) return null;
    return `${y}-${m}-${d}`;
  }
  const dmyMatch = trimmed.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    const year = Number(y);
    const month = Number(m);
    const day = Number(d);
    if (!isValidCalendarDate(year, month, day)) return null;
    return `${y}-${m}-${d}`;
  }
  return null;
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

export function daysBetween(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00Z`).getTime();
  const e = new Date(`${endIso}T00:00:00Z`).getTime();
  return Math.round((e - s) / 86_400_000);
}

export function monthsBetween(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00Z`);
  const e = new Date(`${endIso}T00:00:00Z`);
  let months = (e.getUTCFullYear() - s.getUTCFullYear()) * 12 + (e.getUTCMonth() - s.getUTCMonth());
  if (e.getUTCDate() < s.getUTCDate()) {
    months -= 1;
  }
  return months;
}
