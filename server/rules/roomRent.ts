import type { ClaimLineItemRecord, ClaimType, PlanCode } from '../types.js';

export interface RoomRentLimitResult {
  normalRoomLimitPerDayPaise: number;
  icuLimitPerDayPaise: number;
  roomRentDeductionPaise: number;
  proportionateDeductionPaise: number;
  ratio: number; // 0..1
  triggered: boolean;
  reason: string | null;
}

/**
 * Exact Clause 4.1 limits from the three actual Starr Health policy wordings:
 * - SMART:  1% of Sum Insured / day normal, 2% / day ICU
 * - FAMILY: INR 6,000 / day normal, INR 12,000 / day ICU
 * - SENIOR: INR 5,000 / day normal, INR 10,000 / day ICU
 */
export function getRoomRentLimitsPerDayPaise(planCode: PlanCode, sumInsuredPaise: number | null): {
  normalRoomLimitPerDayPaise: number;
  icuLimitPerDayPaise: number;
} {
  if (planCode === 'FAMILY') {
    return {
      normalRoomLimitPerDayPaise: 600_000, // INR 6,000
      icuLimitPerDayPaise: 1_200_000, // INR 12,000
    };
  }
  if (planCode === 'SENIOR') {
    return {
      normalRoomLimitPerDayPaise: 500_000, // INR 5,000
      icuLimitPerDayPaise: 1_000_000, // INR 10,000
    };
  }
  const si = sumInsuredPaise ?? 50_000_000; // Default ₹5,00,000 if unset
  return {
    normalRoomLimitPerDayPaise: Math.round(si * 0.01),
    icuLimitPerDayPaise: Math.round(si * 0.02),
  };
}

/**
 * Clause 4.2 proportionate deduction categories:
 * - Reduced proportionally: nursing, doctor visit, surgeon, anaesthetist, OT charges.
 * - NOT reduced: pharmacy, implants, consumables, diagnostics.
 */
const PROPORTIONATE_CATEGORIES = new Set(['nursing', 'doctor', 'surgeon', 'anaesthetist', 'ot']);

export function calculateRoomRentAndProportionate(params: {
  planCode: PlanCode;
  sumInsuredPaise: number | null;
  claimType: ClaimType;
  lineItems: ClaimLineItemRecord[];
  roomDays: number | null;
  icuDays: number | null;
  roomRentPerDayPaise: number | null;
  icuRentPerDayPaise: number | null;
}): RoomRentLimitResult {
  const { normalRoomLimitPerDayPaise, icuLimitPerDayPaise } = getRoomRentLimitsPerDayPaise(
    params.planCode,
    params.sumInsuredPaise
  );

  // M7 rule: Day-care claims DO NOT apply room-rent capping or proportionate deductions
  if (params.claimType === 'daycare') {
    return {
      normalRoomLimitPerDayPaise,
      icuLimitPerDayPaise,
      roomRentDeductionPaise: 0,
      proportionateDeductionPaise: 0,
      ratio: 1,
      triggered: false,
      reason: 'Room-rent cap and proportionate deduction waived for day-care claim (M7 v2)',
    };
  }

  // Derive room rent totals from line items or explicit per-day inputs
  const roomItems = params.lineItems.filter((li) => li.category === 'room_rent');
  const icuItems = params.lineItems.filter((li) => li.category === 'icu');

  const roomTotalPaise = roomItems.reduce((s, li) => s + li.total_paise, 0);
  const icuTotalPaise = icuItems.reduce((s, li) => s + li.total_paise, 0);

  const inferredRoomDays =
    params.roomDays && params.roomDays > 0
      ? params.roomDays
      : roomItems[0]?.quantity && roomItems[0].quantity > 0
        ? roomItems[0].quantity
        : roomTotalPaise > 0
          ? 1
          : 0;

  const actualRoomPerDay =
    params.roomRentPerDayPaise && params.roomRentPerDayPaise > 0
      ? params.roomRentPerDayPaise
      : inferredRoomDays > 0
        ? Math.round(roomTotalPaise / inferredRoomDays)
        : 0;

  const inferredIcuDays =
    params.icuDays && params.icuDays > 0
      ? params.icuDays
      : icuItems[0]?.quantity && icuItems[0].quantity > 0
        ? icuItems[0].quantity
        : icuTotalPaise > 0
          ? 1
          : 0;

  const actualIcuPerDay =
    params.icuRentPerDayPaise && params.icuRentPerDayPaise > 0
      ? params.icuRentPerDayPaise
      : inferredIcuDays > 0
        ? Math.round(icuTotalPaise / inferredIcuDays)
        : 0;

  let roomRentDeductionPaise = 0;
  let ratio = 1;
  const reasons: string[] = [];

  if (actualRoomPerDay > normalRoomLimitPerDayPaise && inferredRoomDays > 0) {
    const allowedRoomTotal = normalRoomLimitPerDayPaise * inferredRoomDays;
    const chargedRoomTotal = roomTotalPaise > 0 ? roomTotalPaise : actualRoomPerDay * inferredRoomDays;
    roomRentDeductionPaise += Math.max(0, chargedRoomTotal - allowedRoomTotal);
    ratio = Math.min(ratio, normalRoomLimitPerDayPaise / actualRoomPerDay);
    reasons.push(
      `Normal room INR ${(actualRoomPerDay / 100).toLocaleString('en-IN')}/day exceeds limit INR ${(normalRoomLimitPerDayPaise / 100).toLocaleString('en-IN')}/day`
    );
  }

  if (actualIcuPerDay > icuLimitPerDayPaise && inferredIcuDays > 0) {
    const allowedIcuTotal = icuLimitPerDayPaise * inferredIcuDays;
    const chargedIcuTotal = icuTotalPaise > 0 ? icuTotalPaise : actualIcuPerDay * inferredIcuDays;
    roomRentDeductionPaise += Math.max(0, chargedIcuTotal - allowedIcuTotal);
    if (actualRoomPerDay <= normalRoomLimitPerDayPaise) {
      ratio = Math.min(ratio, icuLimitPerDayPaise / actualIcuPerDay);
    }
    reasons.push(
      `ICU INR ${(actualIcuPerDay / 100).toLocaleString('en-IN')}/day exceeds limit INR ${(icuLimitPerDayPaise / 100).toLocaleString('en-IN')}/day`
    );
  }

  if (ratio >= 1 && roomRentDeductionPaise === 0) {
    return {
      normalRoomLimitPerDayPaise,
      icuLimitPerDayPaise,
      roomRentDeductionPaise: 0,
      proportionateDeductionPaise: 0,
      ratio: 1,
      triggered: false,
      reason: null,
    };
  }

  const associatedTotalPaise = params.lineItems
    .filter((li) => PROPORTIONATE_CATEGORIES.has(li.category))
    .reduce((s, li) => s + li.total_paise, 0);

  const allowedAssociatedPaise = Math.round(associatedTotalPaise * ratio);
  const proportionateDeductionPaise = Math.max(0, associatedTotalPaise - allowedAssociatedPaise);

  return {
    normalRoomLimitPerDayPaise,
    icuLimitPerDayPaise,
    roomRentDeductionPaise,
    proportionateDeductionPaise,
    ratio,
    triggered: true,
    reason: `${reasons.join('; ')}; proportionate factor ${(ratio * 100).toFixed(2)}% applied to nursing/doctor/surgeon/anaesthetist/OT charges (clause 4.2)`,
  };
}
