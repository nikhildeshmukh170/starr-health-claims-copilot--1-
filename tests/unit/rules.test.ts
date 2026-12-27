import { describe, expect, it } from 'vitest';
import { selectRulesVersion } from '../../server/rules/version.js';
import { classifyClaimType } from '../../server/rules/daycare.js';
import { adjudicateClaim } from '../../server/rules/engine.js';
import type { ClaimLineItemRecord, ClaimRecord, PlanCode, PolicyRecord } from '../../server/types.js';

function makePolicy(planCode: PlanCode, overrides: Partial<PolicyRecord> = {}): PolicyRecord {
  return {
    policy_number: `POL-${planCode}`,
    plan_code: planCode,
    plan_name: `Starr ${planCode}`,
    uin: 'TEST-UIN',
    document_filename: `${planCode.toLowerCase()}_policy_wording.pdf`,
    member_name: 'Test Member',
    member_age: planCode === 'SENIOR' ? 68 : 45,
    member_gender: 'M',
    date_of_birth: null,
    sum_insured_paise: 50_000_000, // INR 5,00,000
    first_policy_start_date: '2022-01-01',
    source: 'manual',
    fetched_at: '2026-12-27T00:00:00Z',
    ...overrides,
  };
}

function makeClaim(overrides: Partial<ClaimRecord> = {}): ClaimRecord {
  return {
    id: 'TEST-CLM',
    policy_number: 'POL-SMART',
    status: 'ready',
    priority: 'standard',
    network: true,
    patient_name: 'Test Member',
    patient_age: 45,
    patient_gender: 'M',
    patient_dob: null,
    hospital_name: 'Starr General Hospital',
    hospital_reg_no: null,
    admission_date: '2027-01-10',
    discharge_date: '2027-01-12',
    diagnosis: 'Dengue fever',
    discharge_summary_text: 'Standard inpatient treatment.',
    is_accident: false,
    total_billed_paise: 5_000_000,
    room_days: null,
    icu_days: null,
    room_rent_per_day_paise: null,
    icu_rent_per_day_paise: null,
    claim_type: null,
    rules_version: null,
    automated_decision: null,
    automated_payable_paise: null,
    final_decision: null,
    final_payable_paise: null,
    assignee_name: null,
    data_source: 'upload',
    fraud_flags: [],
    submitted_at: '2027-01-15T00:00:00Z',
    processed_at: null,
    updated_at: '2027-01-15T00:00:00Z',
    ...overrides,
  };
}

function li(
  description: string,
  category: ClaimLineItemRecord['category'],
  totalInr: number,
  quantity = 1
): ClaimLineItemRecord {
  return {
    id: `${description}-${totalInr}`,
    claim_id: 'TEST-CLM',
    description,
    category,
    quantity,
    unit_price_paise: null,
    total_paise: Math.round(totalInr * 100),
    source_document_id: null,
    source_filename: 'bill.pdf',
    source_page: 1,
    confidence: 1,
  };
}

describe('M7 Policy Version Selection & Boundaries', () => {
  it('selects v1 on 2026-12-31 and v2 on 2027-01-01 and 2027-01-02', () => {
    expect(selectRulesVersion('2026-12-31')).toBe('v1');
    expect(selectRulesVersion('2027-01-01')).toBe('v2');
    expect(selectRulesVersion('2027-01-02')).toBe('v2');
  });

  it('defaults missing admission date safely to v1', () => {
    expect(selectRulesVersion(null)).toBe('v1');
  });
});

describe('Day-Care Classification', () => {
  it('detects day-care by text case-insensitively in v2', () => {
    expect(
      classifyClaimType({
        rulesVersion: 'v2',
        admissionDate: '2027-01-10',
        dischargeDate: '2027-01-11',
        dischargeSummaryText: 'Patient admitted for Day-Care procedure.',
      }).claimType
    ).toBe('daycare');
    expect(
      classifyClaimType({
        rulesVersion: 'v2',
        admissionDate: '2027-01-10',
        dischargeDate: '2027-01-11',
        dischargeSummaryText: 'Routine DAY CARE surgery performed.',
      }).claimType
    ).toBe('daycare');
  });

  it('detects day-care by same calendar admission and discharge date in v2', () => {
    expect(
      classifyClaimType({
        rulesVersion: 'v2',
        admissionDate: '2027-01-15',
        dischargeDate: '2027-01-15',
        dischargeSummaryText: 'Admitted and discharged after recovery.',
      }).claimType
    ).toBe('daycare');
  });

  it('retains inpatient under v1 even when same-day or text says day-care', () => {
    expect(
      classifyClaimType({
        rulesVersion: 'v1',
        admissionDate: '2026-12-31',
        dischargeDate: '2026-12-31',
        dischargeSummaryText: 'Day-care procedure.',
      }).claimType
    ).toBe('inpatient');
  });

  it('classifies multi-day stay without day-care text as inpatient in v2', () => {
    expect(
      classifyClaimType({
        rulesVersion: 'v2',
        admissionDate: '2027-01-10',
        dischargeDate: '2027-01-13',
        dischargeSummaryText: 'Standard ward admission.',
      }).claimType
    ).toBe('inpatient');
  });
});

describe('Deterministic Adjudication Rules', () => {
  it('waives room-rent cap & proportionate deductions for day-care claims in v2 while still applying non-payables', () => {
    const items = [
      li('Day care bay', 'room_rent', 10000, 1),
      li('Surgeon fee', 'surgeon', 20000),
      li('Admission kit', 'non_payable', 1000),
    ];
    const adj = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-10',
        discharge_date: '2027-01-10',
        total_billed_paise: 3_100_000,
      }),
      policy: makePolicy('FAMILY'),
      lineItems: items,
      fraudSignals: [],
    });
    expect(adj.rules_version).toBe('v2');
    expect(adj.claim_type).toBe('daycare');
    expect(adj.final_payable_paise).toBe(3_000_000); // Only ₹1,000 non-payable deducted
  });

  it('applies room-rent cap and proportionate deduction for inpatient claims exceeding limit', () => {
    const items = [
      li('Deluxe room', 'room_rent', 10000, 1), // Family limit ₹6,000 => ratio 0.6
      li('Surgeon fee', 'surgeon', 10000),
      li('Pharmacy', 'pharmacy', 5000), // NOT reduced per clause 4.2
    ];
    const adj = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-10',
        discharge_date: '2027-01-12',
        total_billed_paise: 2_500_000,
      }),
      policy: makePolicy('FAMILY'),
      lineItems: items,
      fraudSignals: [],
    });
    expect(adj.claim_type).toBe('inpatient');
    // Allowed: room 6000 + surgeon 6000 + pharmacy 5000 = 17,000
    expect(adj.final_payable_paise).toBe(1_700_000);
  });

  it('enforces 30-day initial waiting period (except accidents) and 24-month cataract waiting period', () => {
    const ill = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-20',
        diagnosis: 'Dengue fever',
        is_accident: false,
      }),
      policy: makePolicy('SMART', { first_policy_start_date: '2027-01-05' }),
      lineItems: [],
      fraudSignals: [],
    });
    expect(ill.decision).toBe('reject');
    expect(ill.final_payable_paise).toBe(0);

    const acc = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-20',
        diagnosis: 'Fracture radius',
        is_accident: true,
        total_billed_paise: 2_000_000,
      }),
      policy: makePolicy('SMART', { first_policy_start_date: '2027-01-05' }),
      lineItems: [],
      fraudSignals: [],
    });
    expect(acc.decision).toBe('approve');

    const cat = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-20',
        diagnosis: 'Cataract',
      }),
      policy: makePolicy('SMART', { first_policy_start_date: '2026-01-01' }),
      lineItems: [],
      fraudSignals: [],
    });
    expect(cat.decision).toBe('reject');
    expect(cat.policy_clauses).toContain('3.2');
  });

  it('applies exact cataract sub-limits per plan', () => {
    for (const [plan, cap] of [
      ['SMART', 40000],
      ['FAMILY', 35000],
      ['SENIOR', 30000],
    ] as const) {
      const adj = adjudicateClaim({
        claim: makeClaim({
          admission_date: '2027-01-10',
          discharge_date: '2027-01-10',
          diagnosis: 'Cataract',
          total_billed_paise: 8_000_000,
          network: true,
          patient_age: 50,
        }),
        policy: makePolicy(plan, { member_age: 50 }),
        lineItems: [],
        fraudSignals: [],
      });
      const expected = plan === 'SENIOR' ? cap * 0.8 : cap;
      expect(adj.final_payable_paise).toBe(Math.round(expected * 100));
    }
  });

  it('caps combined Senior (20%) + non-network (15%) co-pay at 30% => ₹35,000 on ₹50,000', () => {
    const adj = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-15',
        discharge_date: '2027-01-17',
        total_billed_paise: 5_000_000,
        network: false,
        patient_age: 70,
      }),
      policy: makePolicy('SENIOR', { member_age: 70 }),
      lineItems: [],
      fraudSignals: [],
    });
    expect(adj.age_copay_pct).toBe(20);
    expect(adj.network_copay_pct).toBe(15);
    expect(adj.total_copay_pct).toBe(30);
    expect(adj.final_payable_paise).toBe(3_500_000);
  });

  it('combines Smart age 61+ (10%) + non-network (15%) = 25% co-pay', () => {
    const adj = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-15',
        discharge_date: '2027-01-17',
        total_billed_paise: 5_000_000,
        network: false,
        patient_age: 62,
      }),
      policy: makePolicy('SMART', { member_age: 62 }),
      lineItems: [],
      fraudSignals: [],
    });
    expect(adj.total_copay_pct).toBe(25);
    expect(adj.final_payable_paise).toBe(3_750_000);
  });

  it('does NOT apply non-network co-pay under v1 historical claims (regression protection)', () => {
    const adj = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2026-12-31',
        discharge_date: '2026-12-31',
        total_billed_paise: 5_000_000,
        network: false,
        patient_age: 70,
      }),
      policy: makePolicy('SENIOR', { member_age: 70 }),
      lineItems: [],
      fraudSignals: [],
    });
    expect(adj.rules_version).toBe('v1');
    expect(adj.network_copay_pct).toBe(0);
    expect(adj.total_copay_pct).toBe(20);
    expect(adj.final_payable_paise).toBe(4_000_000);
  });

  it('handles missing network status without crashing or inventing a non-network penalty', () => {
    const adj = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-15',
        discharge_date: '2027-01-17',
        total_billed_paise: 5_000_000,
        network: null,
        patient_age: 40,
      }),
      policy: makePolicy('FAMILY', { member_age: 40 }),
      lineItems: [],
      fraudSignals: [],
    });
    expect(adj.network_copay_pct).toBe(0);
    expect(adj.final_payable_paise).toBe(5_000_000);
  });

  it('enforces Smart age co-pay boundary strictly at 60 (0%) vs 61 (10%), including DOB derivation', () => {
    const age60 = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-15',
        discharge_date: '2027-01-17',
        total_billed_paise: 5_000_000,
        network: true,
        patient_age: null,
        patient_dob: null,
      }),
      policy: makePolicy('SMART', { member_age: null, date_of_birth: '1966-01-16' }),
      lineItems: [],
      fraudSignals: [],
    });
    expect(age60.age_copay_pct).toBe(0);
    expect(age60.final_payable_paise).toBe(5_000_000);

    const age61 = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-15',
        discharge_date: '2027-01-17',
        total_billed_paise: 5_000_000,
        network: true,
        patient_age: null,
        patient_dob: null,
      }),
      policy: makePolicy('SMART', { member_age: null, date_of_birth: '1966-01-15' }),
      lineItems: [],
      fraudSignals: [],
    });
    expect(age61.age_copay_pct).toBe(10);
    expect(age61.final_payable_paise).toBe(4_500_000);
  });

  it('keeps other deductions (non-payables 5.1, cataract 4.3, co-pay 6.1) active on day-care claims in v2', () => {
    const adj = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-02-01',
        discharge_date: '2027-02-01',
        diagnosis: 'Cataract',
        discharge_summary_text: 'Day care surgery performed.',
        network: false,
        patient_age: 69,
        total_billed_paise: 6_050_000,
      }),
      policy: makePolicy('SENIOR', { member_age: 69 }),
      lineItems: [
        li('Day care room', 'room_rent', 8000, 1),
        li('Surgeon fee', 'surgeon', 30000),
        li('IOL implant', 'implants', 22000),
        li('Gloves', 'non_payable', 500),
      ],
      fraudSignals: [],
    });
    expect(adj.rules_version).toBe('v2');
    expect(adj.claim_type).toBe('daycare');
    expect(adj.total_copay_pct).toBe(30); // 20% + 15% capped at 30%
    // 60,500 - 500 non-payable = 60,000 -> room rent skipped -> cataract cap 30,000 -> 30% co-pay = 21,000
    expect(adj.final_payable_paise).toBe(2_100_000);
    expect(adj.is_snapshot_immutable).toBe(true);
  });

  it('classifies M7-001 (2.22% non-payable) as partial while M7-002 (1.64% non-payable) stays approve', () => {
    const m7001 = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-10',
        discharge_date: '2027-01-10',
        total_billed_paise: 4_500_000,
      }),
      policy: makePolicy('SMART'),
      lineItems: [
        li('Room', 'room_rent', 9000, 1),
        li('Surgeon', 'surgeon', 20000),
        li('OT', 'ot', 15000),
        li('Admission kit', 'non_payable', 1000),
      ],
      fraudSignals: [],
    });
    expect(m7001.decision).toBe('partial');
    expect(m7001.final_payable_paise).toBe(4_400_000);

    const m7002 = adjudicateClaim({
      claim: makeClaim({
        admission_date: '2027-01-12',
        discharge_date: '2027-01-13',
        discharge_summary_text: 'Day-Care procedure.',
        total_billed_paise: 3_050_000,
      }),
      policy: makePolicy('FAMILY'),
      lineItems: [
        li('Room', 'room_rent', 10000, 1),
        li('Doctor', 'doctor', 12000),
        li('Pharmacy', 'pharmacy', 8000),
        li('Toiletries', 'non_payable', 500),
      ],
      fraudSignals: [],
    });
    expect(m7002.decision).toBe('approve');
    expect(m7002.final_payable_paise).toBe(3_000_000);
  });

  it('evaluates unresolved fraud flags to query instead of approve', () => {
    const adj = adjudicateClaim({
      claim: makeClaim({ total_billed_paise: 1_000_000 }),
      policy: makePolicy('FAMILY'),
      lineItems: [],
      fraudSignals: [
        {
          id: 'sig-1',
          claim_id: 'TEST-CLM',
          flag_type: 'duplicate_bill',
          severity: 'critical',
          title: 'Duplicate hash',
          evidence: 'Shared hash across claims',
          related_claim_id: 'OTHER-CLM',
          resolved: false,
          resolved_by: null,
          created_at: '2027-01-15T00:00:00Z',
        },
      ],
    });
    expect(adj.decision).toBe('query');
    expect(adj.policy_clauses).toContain('7.4');
  });
});
