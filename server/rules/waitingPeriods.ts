import type { PlanCode } from '../types.js';
import { daysBetween, monthsBetween, normalizeIsoDate } from './version.js';

export interface WaitingPeriodCheckResult {
  eligible: boolean;
  clause: string | null;
  reason: string | null;
}

const SPECIFIC_24_MONTH_CONDITIONS = [
  'cataract',
  'inguinal hernia',
  'hernia',
  'knee replacement',
  'hysterectomy',
  'kidney stone',
  'renal calcul',
  'nephrolithiasis',
];

export function checkWaitingPeriods(params: {
  planCode: PlanCode;
  firstPolicyStartDate: string | null | undefined;
  admissionDate: string | null | undefined;
  diagnosis: string | null | undefined;
  isAccident: boolean;
}): WaitingPeriodCheckResult {
  const start = normalizeIsoDate(params.firstPolicyStartDate);
  const adm = normalizeIsoDate(params.admissionDate);
  if (!start || !adm) {
    return { eligible: true, clause: null, reason: null };
  }

  // Clause 3.1: 30-day initial waiting period (does not apply to accidents)
  if (!params.isAccident) {
    const daysSinceStart = daysBetween(start, adm);
    if (daysSinceStart >= 0 && daysSinceStart < 30) {
      return {
        eligible: false,
        clause: '3.1',
        reason: `Initial 30-day waiting period not completed (${daysSinceStart} days from policy start ${start})`,
      };
    }
  }

  // Clause 3.2: 24-month specific waiting period
  const diagLower = (params.diagnosis || '').toLowerCase();
  const matchedCondition = SPECIFIC_24_MONTH_CONDITIONS.find((kw) => diagLower.includes(kw));
  if (matchedCondition) {
    const monthsSinceStart = monthsBetween(start, adm);
    if (monthsSinceStart >= 0 && monthsSinceStart < 24) {
      return {
        eligible: false,
        clause: '3.2',
        reason: `Specific 24-month waiting period for "${matchedCondition}" not completed (${monthsSinceStart} months from policy start ${start})`,
      };
    }
  }

  return { eligible: true, clause: null, reason: null };
}
