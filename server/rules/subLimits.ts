import type { PlanCode } from '../types.js';

/**
 * Exact Clause 4.3 Cataract Sub-Limits (in paise) from actual Starr Health policies:
 * - SMART:  INR 40,000 per eye
 * - FAMILY: INR 35,000 per eye
 * - SENIOR: INR 30,000 per eye
 */
export const CATARACT_SUBLIMIT_PAISE: Record<PlanCode, number> = {
  SMART: 4_000_000,
  FAMILY: 3_500_000,
  SENIOR: 3_000_000,
};

export interface SubLimitResult {
  applied: boolean;
  subLimitPaise: number | null;
  deductionPaise: number;
  payableAfterSubLimitPaise: number;
  reason: string | null;
}

export function applyCataractSubLimit(params: {
  planCode: PlanCode;
  diagnosis: string | null | undefined;
  eligiblePaise: number;
}): SubLimitResult {
  const diag = (params.diagnosis || '').toLowerCase();
  if (!diag.includes('cataract')) {
    return {
      applied: false,
      subLimitPaise: null,
      deductionPaise: 0,
      payableAfterSubLimitPaise: params.eligiblePaise,
      reason: null,
    };
  }

  const limit = CATARACT_SUBLIMIT_PAISE[params.planCode];
  if (params.eligiblePaise <= limit) {
    return {
      applied: true,
      subLimitPaise: limit,
      deductionPaise: 0,
      payableAfterSubLimitPaise: params.eligiblePaise,
      reason: `Within cataract sub-limit INR ${(limit / 100).toLocaleString('en-IN')} (clause 4.3)`,
    };
  }

  return {
    applied: true,
    subLimitPaise: limit,
    deductionPaise: params.eligiblePaise - limit,
    payableAfterSubLimitPaise: limit,
    reason: `Cataract sub-limit INR ${(limit / 100).toLocaleString('en-IN')} (clause 4.3)`,
  };
}
