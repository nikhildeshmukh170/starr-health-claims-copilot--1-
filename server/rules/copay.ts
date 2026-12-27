import type { PlanCode, RulesVersion } from '../types.js';

export interface CopayResult {
  ageCopayPct: number;
  networkCopayPct: number;
  totalCopayPct: number;
  capped: boolean;
  deductionPaise: number;
  payableAfterCopayPaise: number;
  reason: string | null;
}

/**
 * Co-payment rules:
 * - Age/Plan co-pay (clause 6.1):
 *   - SMART:  10% if insured person is aged 61 or above at admission
 *   - SENIOR: 20% on every admissible claim
 *   - FAMILY: 0%
 * - Network co-pay (M7 v2 ONLY):
 *   - network === false => +15% additional co-pay
 *   - network === true  => 0%
 * - Combined total capped at 30%:
 *   totalCopay = Math.min(ageCopay + networkCopay, 30)
 */
export function calculateCopay(params: {
  planCode: PlanCode;
  rulesVersion: RulesVersion;
  memberAge: number | null | undefined;
  network: boolean | null | undefined;
  payableBeforeCopayPaise: number;
}): CopayResult {
  let ageCopayPct = 0;
  if (params.planCode === 'SENIOR') {
    ageCopayPct = 20;
  } else if (params.planCode === 'SMART' && (params.memberAge ?? 0) >= 61) {
    ageCopayPct = 10;
  }

  let networkCopayPct = 0;
  if (params.rulesVersion === 'v2' && params.network === false) {
    networkCopayPct = 15;
  }

  const rawTotal = ageCopayPct + networkCopayPct;
  const totalCopayPct = Math.min(rawTotal, 30);
  const capped = rawTotal > 30;

  const deductionPaise =
    totalCopayPct > 0 ? Math.round((params.payableBeforeCopayPaise * totalCopayPct) / 100) : 0;
  const payableAfterCopayPaise = Math.max(0, params.payableBeforeCopayPaise - deductionPaise);

  if (totalCopayPct === 0) {
    return {
      ageCopayPct,
      networkCopayPct,
      totalCopayPct,
      capped: false,
      deductionPaise: 0,
      payableAfterCopayPaise,
      reason: null,
    };
  }

  const parts: string[] = [];
  if (ageCopayPct > 0) parts.push(`${ageCopayPct}% plan/age co-pay (clause 6.1)`);
  if (networkCopayPct > 0) parts.push(`${networkCopayPct}% non-network co-pay (M7 v2)`);
  const capNote = capped ? ` — capped from ${rawTotal}% to 30%` : '';

  return {
    ageCopayPct,
    networkCopayPct,
    totalCopayPct,
    capped,
    deductionPaise,
    payableAfterCopayPaise,
    reason: `Co-pay ${totalCopayPct}% (${parts.join(' + ')}${capNote})`,
  };
}
