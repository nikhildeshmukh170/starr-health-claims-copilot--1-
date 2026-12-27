import type { ClaimType, RulesVersion } from '../types.js';
import { normalizeIsoDate } from './version.js';

export interface ClaimTypeClassificationResult {
  claimType: ClaimType;
  reason: string;
}

/**
 * M7 Day-Care Classification:
 * - For v1: preserves legacy classification ('inpatient').
 * - For v2 (admission_date >= 2027-01-01):
 *   1. Discharge summary contains "day care" or "day-care" (case-insensitive), OR
 *   2. Admission date and discharge date are the same calendar date.
 *   Otherwise 'inpatient'.
 */
export function classifyClaimType(params: {
  rulesVersion: RulesVersion;
  admissionDate: string | null | undefined;
  dischargeDate: string | null | undefined;
  dischargeSummaryText: string | null | undefined;
}): ClaimTypeClassificationResult {
  if (params.rulesVersion === 'v1') {
    return {
      claimType: 'inpatient',
      reason: 'v1 rules retain legacy inpatient classification',
    };
  }

  const summary = (params.dischargeSummaryText || '').toLowerCase();
  if (/\bday[\s-]care\b/i.test(summary)) {
    return {
      claimType: 'daycare',
      reason: 'Discharge summary explicitly indicates day-care procedure (M7 v2)',
    };
  }

  const adm = normalizeIsoDate(params.admissionDate);
  const dis = normalizeIsoDate(params.dischargeDate);
  if (adm && dis && adm === dis) {
    return {
      claimType: 'daycare',
      reason: `Same-day admission and discharge (${adm}) classified as day-care (M7 v2)`,
    };
  }

  return {
    claimType: 'inpatient',
    reason: 'Multi-day admission without day-care indicator classified as inpatient (M7 v2)',
  };
}
