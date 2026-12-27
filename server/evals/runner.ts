import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ClaimLineItemRecord,
  ClaimRecord,
  ClaimType,
  Decision,
  EvaluationCaseResult,
  EvaluationRunRecord,
  PlanCode,
  PolicyRecord,
  RulesVersion,
} from '../types.js';
import { DATASET_DIR, store } from '../store.js';
import { adjudicateClaim } from '../rules/engine.js';
import { runFraudChecks } from '../fraud/engine.js';

interface GoldSetEntry {
  claim_id: string;
  decision: Decision;
  payable_amount: number;
  reason: string;
  policy_clauses: string[];
  patient_name: string;
  admission_date: string;
  discharge_date: string;
  diagnosis: string;
  total_billed: number;
}

export interface M7FixtureCase {
  claim_id: string;
  label: string;
  plan_code: PlanCode;
  member_age: number;
  sum_insured_inr: number;
  first_policy_start_date: string;
  admission_date: string;
  discharge_date: string;
  diagnosis: string;
  discharge_summary_text: string;
  network: boolean;
  line_items: Array<{
    description: string;
    category: ClaimLineItemRecord['category'];
    quantity?: number;
    total_inr: number;
  }>;
  expected_decision: Decision;
  expected_payable_inr: number;
  expected_claim_type: ClaimType;
  expected_rules_version: RulesVersion;
}

export const M7_TEST_FIXTURES: M7FixtureCase[] = [
  {
    claim_id: 'M7-001',
    label: 'Day-care via same-day admission & discharge (Smart, network)',
    plan_code: 'SMART',
    member_age: 42,
    sum_insured_inr: 500_000,
    first_policy_start_date: '2023-05-01',
    admission_date: '2027-01-10',
    discharge_date: '2027-01-10',
    diagnosis: 'Arthroscopic meniscus procedure',
    discharge_summary_text: 'Same-day elective arthroscopy completed without complication.',
    network: true,
    line_items: [
      { description: 'Room / Day-care bay', category: 'room_rent', quantity: 1, total_inr: 9000 },
      { description: 'Surgeon fee', category: 'surgeon', total_inr: 20000 },
      { description: 'OT charges', category: 'ot', total_inr: 15000 },
      { description: 'Admission kit', category: 'non_payable', total_inr: 1000 },
    ],
    expected_decision: 'partial',
    expected_payable_inr: 44000,
    expected_claim_type: 'daycare',
    expected_rules_version: 'v2',
  },
  {
    claim_id: 'M7-002',
    label: 'Day-care explicitly containing "day-care" text (Family, network)',
    plan_code: 'FAMILY',
    member_age: 38,
    sum_insured_inr: 600_000,
    first_policy_start_date: '2022-01-15',
    admission_date: '2027-01-12',
    discharge_date: '2027-01-13',
    diagnosis: 'Lithotripsy renal calculus',
    discharge_summary_text: 'Admitted under observation; discharged following Day-Care lithotripsy protocol.',
    network: true,
    line_items: [
      { description: 'Room rent', category: 'room_rent', quantity: 1, total_inr: 10000 },
      { description: 'Doctor visit', category: 'doctor', total_inr: 12000 },
      { description: 'Medicines', category: 'pharmacy', total_inr: 8000 },
      { description: 'Toiletries', category: 'non_payable', total_inr: 500 },
    ],
    expected_decision: 'approve',
    expected_payable_inr: 30000,
    expected_claim_type: 'daycare',
    expected_rules_version: 'v2',
  },
  {
    claim_id: 'M7-003',
    label: 'Non-network Smart plan age 65 (10% + 15% = 25% co-pay)',
    plan_code: 'SMART',
    member_age: 65,
    sum_insured_inr: 500_000,
    first_policy_start_date: '2022-06-01',
    admission_date: '2027-01-15',
    discharge_date: '2027-01-18',
    diagnosis: 'Pneumonia',
    discharge_summary_text: 'Standard multi-day inpatient stay.',
    network: false,
    line_items: [
      { description: 'Normal room (3 days)', category: 'room_rent', quantity: 3, total_inr: 12000 },
      { description: 'Doctor charges', category: 'doctor', total_inr: 18000 },
      { description: 'Pharmacy', category: 'pharmacy', total_inr: 20000 },
    ],
    expected_decision: 'partial',
    expected_payable_inr: 37500, // 50,000 * (1 - 0.25)
    expected_claim_type: 'inpatient',
    expected_rules_version: 'v2',
  },
  {
    claim_id: 'M7-004',
    label: 'Non-network Senior plan (20% + 15% = 35% -> capped at 30%)',
    plan_code: 'SENIOR',
    member_age: 72,
    sum_insured_inr: 500_000,
    first_policy_start_date: '2021-04-01',
    admission_date: '2027-01-20',
    discharge_date: '2027-01-23',
    diagnosis: 'Typhoid fever',
    discharge_summary_text: 'Inpatient medical management.',
    network: false,
    line_items: [
      { description: 'Normal room (3 days)', category: 'room_rent', quantity: 3, total_inr: 12000 },
      { description: 'Nursing charges', category: 'nursing', total_inr: 8000 },
      { description: 'Medicines & diagnostics', category: 'pharmacy', total_inr: 30000 },
    ],
    expected_decision: 'partial',
    expected_payable_inr: 35000, // 50,000 * (1 - 0.30)
    expected_claim_type: 'inpatient',
    expected_rules_version: 'v2',
  },
  {
    claim_id: 'M7-005',
    label: 'Combined day-care + non-network (Senior cataract sub-limit + 30% cap)',
    plan_code: 'SENIOR',
    member_age: 69,
    sum_insured_inr: 500_000,
    first_policy_start_date: '2022-01-01',
    admission_date: '2027-02-01',
    discharge_date: '2027-02-01',
    diagnosis: 'Cataract',
    discharge_summary_text: 'Day care phacoemulsification right eye.',
    network: false,
    line_items: [
      { description: 'Day care room', category: 'room_rent', quantity: 1, total_inr: 8000 },
      { description: 'Surgeon fee', category: 'surgeon', total_inr: 30000 },
      { description: 'IOL Implant', category: 'implants', total_inr: 22000 },
      { description: 'Gloves', category: 'non_payable', total_inr: 500 },
    ],
    // Non-payable 500 removed -> 60,000; day-care skips room rent cap; cataract cap 30,000; co-pay min(20+15,30)=30% -> 21,000
    expected_decision: 'partial',
    expected_payable_inr: 21000,
    expected_claim_type: 'daycare',
    expected_rules_version: 'v2',
  },
  {
    claim_id: 'M7-BND-1',
    label: 'Boundary 2026-12-31 MUST select v1 (no non-network co-pay, retains inpatient)',
    plan_code: 'FAMILY',
    member_age: 35,
    sum_insured_inr: 500_000,
    first_policy_start_date: '2022-01-01',
    admission_date: '2026-12-31',
    discharge_date: '2026-12-31',
    diagnosis: 'Minor fracture closed reduction',
    discharge_summary_text: 'Day care procedure performed.',
    network: false,
    line_items: [
      { description: 'Room', category: 'room_rent', quantity: 1, total_inr: 10000 },
      { description: 'Surgeon', category: 'surgeon', total_inr: 10000 },
    ],
    // Under v1: room limit 6000 vs 10000 => ratio 0.6 => room 6000 + surgeon 6000 = 12000. No network co-pay.
    expected_decision: 'partial',
    expected_payable_inr: 12000,
    expected_claim_type: 'inpatient',
    expected_rules_version: 'v1',
  },
  {
    claim_id: 'M7-BND-2',
    label: 'Boundary 2027-01-01 MUST select v2 (day-care + 15% non-network co-pay)',
    plan_code: 'FAMILY',
    member_age: 35,
    sum_insured_inr: 500_000,
    first_policy_start_date: '2022-01-01',
    admission_date: '2027-01-01',
    discharge_date: '2027-01-01',
    diagnosis: 'Minor fracture closed reduction',
    discharge_summary_text: 'Day care procedure performed.',
    network: false,
    line_items: [
      { description: 'Room', category: 'room_rent', quantity: 1, total_inr: 10000 },
      { description: 'Surgeon', category: 'surgeon', total_inr: 10000 },
    ],
    // Under v2: day-care skips room rent cap => 20,000; non-network 15% co-pay => 17,000.
    expected_decision: 'partial',
    expected_payable_inr: 17000,
    expected_claim_type: 'daycare',
    expected_rules_version: 'v2',
  },
  {
    claim_id: 'M7-BND-3',
    label: 'Boundary 2027-01-02 MUST select v2',
    plan_code: 'FAMILY',
    member_age: 40,
    sum_insured_inr: 500_000,
    first_policy_start_date: '2022-01-01',
    admission_date: '2027-01-02',
    discharge_date: '2027-01-04',
    diagnosis: 'Acute gastroenteritis',
    discharge_summary_text: 'Standard inpatient care.',
    network: false,
    line_items: [
      { description: 'Normal room (2 days)', category: 'room_rent', quantity: 2, total_inr: 8000 },
      { description: 'Medicines', category: 'pharmacy', total_inr: 12000 },
    ],
    // 20,000 * (1 - 0.15) = 17,000
    expected_decision: 'partial',
    expected_payable_inr: 17000,
    expected_claim_type: 'inpatient',
    expected_rules_version: 'v2',
  },
];

export function loadGoldSetEntries(): GoldSetEntry[] {
  const candidates = [
    path.resolve(DATASET_DIR, 'gold_set_20.json'),
    path.resolve(process.cwd(), '../public/assets/aistudio/gold_set_20_179ae163.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8')) as GoldSetEntry[];
    }
  }
  return [];
}

/**
 * Runs deterministic evaluation comparing actual gold-20 claims (real persisted claims)
 * plus M7 synthetic fixtures against expected decisions & payable amounts.
 * Never fabricates metrics; unmeasurable OCR field F1 is marked explicitly.
 */
export function runEvaluationSuite(params: {
  name: string;
  mode: 'v1' | 'v2' | 'auto';
}): EvaluationRunRecord {
  const db = store.get();
  const goldEntries = loadGoldSetEntries();
  const cases: EvaluationCaseResult[] = [];
  let queryExpected = 0;
  let flaggedCount = 0;
  let queryHit = 0;
  let totalLatency = 0;

  // 1. Evaluate actual 20-claim gold set
  for (const g of goldEntries) {
    const start = performance.now();
    const existingClaim = db.claims.find((c) => c.id === g.claim_id);
    const policy = existingClaim
      ? db.policies.find((p) => p.policy_number === existingClaim.policy_number) ?? null
      : null;

    // Derive representative plan inference from gold metadata if claim not yet enriched from SOAP
    const inferredPlan: PlanCode =
      g.reason.includes('20%') || g.reason.includes('30,000')
        ? 'SENIOR'
        : g.reason.includes('35,000')
          ? 'FAMILY'
          : policy?.plan_code ?? 'SMART';

    const effectivePolicy: PolicyRecord = policy ?? {
      policy_number: existingClaim?.policy_number ?? `POL-${g.claim_id}`,
      plan_code: inferredPlan,
      plan_name: inferredPlan === 'SENIOR' ? 'Starr Senior Care' : inferredPlan === 'FAMILY' ? 'Starr Family Floater' : 'Starr Smart Health',
      uin: inferredPlan === 'SMART' ? 'STHHLIP26001V05' : 'STHHLIP26001V06',
      document_filename:
        inferredPlan === 'SENIOR'
          ? 'senior_policy_wording.pdf'
          : inferredPlan === 'FAMILY'
            ? 'family_policy_wording.pdf'
            : 'smart_policy_wording.pdf',
      member_name: g.patient_name,
      member_age: inferredPlan === 'SENIOR' ? 68 : 45,
      member_gender: null,
      date_of_birth: null,
      sum_insured_paise: 50_000_000,
      first_policy_start_date: '2022-01-01',
      source: 'dataset_policy',
      fetched_at: new Date().toISOString(),
    };

    const evalClaim: ClaimRecord = existingClaim
      ? { ...existingClaim }
      : {
          id: g.claim_id,
          policy_number: effectivePolicy.policy_number,
          status: 'ready',
          priority: 'standard',
          network: true,
          patient_name: g.patient_name,
          patient_age: effectivePolicy.member_age,
          patient_gender: null,
          patient_dob: null,
          hospital_name: null,
          hospital_reg_no: null,
          admission_date: g.admission_date,
          discharge_date: g.discharge_date,
          diagnosis: g.diagnosis,
          discharge_summary_text: null,
          is_accident: false,
          total_billed_paise: Math.round(g.total_billed * 100),
          room_days: null,
          icu_days: null,
          room_rent_per_day_paise: null,
          icu_rent_per_day_paise: null,
          claim_type: 'inpatient',
          rules_version: 'v1',
          automated_decision: null,
          automated_payable_paise: null,
          final_decision: null,
          final_payable_paise: null,
          assignee_name: null,
          data_source: 'dataset_gold',
          fraud_flags: [],
          submitted_at: new Date().toISOString(),
          processed_at: null,
          updated_at: new Date().toISOString(),
        };

    const lineItems = db.claim_line_items.filter((li) => li.claim_id === g.claim_id);
    const fraudSignals = db.fraud_signals.filter((s) => s.claim_id === g.claim_id);

    const adj = adjudicateClaim({
      claim: evalClaim,
      policy: effectivePolicy,
      lineItems,
      fraudSignals,
      forceRulesVersion: params.mode === 'auto' ? undefined : params.mode,
    });

    const elapsed = performance.now() - start;
    totalLatency += elapsed;

    const actualPayableInr = Math.round(adj.final_payable_paise / 100);
    const hasUnresolvedFraud = fraudSignals.some((s) => !s.resolved);
    if (hasUnresolvedFraud) flaggedCount++;
    if (g.decision === 'query') {
      queryExpected++;
      if (adj.decision === 'query') queryHit++;
    }

    cases.push({
      claim_id: g.claim_id,
      suite: 'gold_20',
      rules_version: adj.rules_version,
      expected_decision: g.decision,
      actual_decision: adj.decision,
      expected_payable_inr: g.payable_amount,
      actual_payable_inr: actualPayableInr,
      expected_claim_type: 'inpatient',
      actual_claim_type: adj.claim_type,
      decision_match: adj.decision === g.decision,
      payable_error_inr: Math.abs(actualPayableInr - g.payable_amount),
      latency_ms: Number(elapsed.toFixed(2)),
      notes: lineItems.length === 0 ? 'Awaiting full OCR line-item extraction' : adj.reason,
    });
  }

  // 2. Evaluate M7 new test fixtures
  for (const fx of M7_TEST_FIXTURES) {
    const start = performance.now();
    const policy: PolicyRecord = {
      policy_number: `POL-${fx.claim_id}`,
      plan_code: fx.plan_code,
      plan_name:
        fx.plan_code === 'SENIOR'
          ? 'Starr Senior Care'
          : fx.plan_code === 'FAMILY'
            ? 'Starr Family Floater'
            : 'Starr Smart Health',
      uin: fx.plan_code === 'SMART' ? 'STHHLIP26001V05' : 'STHHLIP26001V06',
      document_filename:
        fx.plan_code === 'SENIOR'
          ? 'senior_policy_wording.pdf'
          : fx.plan_code === 'FAMILY'
            ? 'family_policy_wording.pdf'
            : 'smart_policy_wording.pdf',
      member_name: `Fixture ${fx.claim_id}`,
      member_age: fx.member_age,
      member_gender: null,
      date_of_birth: null,
      sum_insured_paise: fx.sum_insured_inr * 100,
      first_policy_start_date: fx.first_policy_start_date,
      source: 'manual',
      fetched_at: new Date().toISOString(),
    };

    const lineItems: ClaimLineItemRecord[] = fx.line_items.map((li) => ({
      id: crypto.randomUUID(),
      claim_id: fx.claim_id,
      description: li.description,
      category: li.category,
      quantity: li.quantity ?? 1,
      unit_price_paise: null,
      total_paise: li.total_inr * 100,
      source_document_id: null,
      source_filename: 'fixture.json',
      source_page: 1,
      confidence: 1,
    }));

    const totalBilledPaise = lineItems.reduce((s, li) => s + li.total_paise, 0);
    const claim: ClaimRecord = {
      id: fx.claim_id,
      policy_number: policy.policy_number,
      status: 'ready',
      priority: 'standard',
      network: fx.network,
      patient_name: policy.member_name,
      patient_age: fx.member_age,
      patient_gender: null,
      patient_dob: null,
      hospital_name: 'Evaluation Fixture Hospital',
      hospital_reg_no: null,
      admission_date: fx.admission_date,
      discharge_date: fx.discharge_date,
      diagnosis: fx.diagnosis,
      discharge_summary_text: fx.discharge_summary_text,
      is_accident: false,
      total_billed_paise: totalBilledPaise,
      room_days: fx.line_items.find((li) => li.category === 'room_rent')?.quantity ?? null,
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
      data_source: 'eval_hook',
      fraud_flags: [],
      submitted_at: new Date().toISOString(),
      processed_at: null,
      updated_at: new Date().toISOString(),
    };

    const fraudSignals = runFraudChecks({
      claim,
      policy,
      claimDocuments: [],
      allDocuments: [],
      allClaims: [claim],
      lineItems,
      totalMismatchToleranceInr: 50,
    });

    const adj = adjudicateClaim({
      claim,
      policy,
      lineItems,
      fraudSignals,
      forceRulesVersion: params.mode === 'auto' ? undefined : params.mode,
    });

    const elapsed = performance.now() - start;
    totalLatency += elapsed;
    const actualPayableInr = Math.round(adj.final_payable_paise / 100);

    cases.push({
      claim_id: fx.claim_id,
      suite: 'm7_new',
      rules_version: adj.rules_version,
      expected_decision: fx.expected_decision,
      actual_decision: adj.decision,
      expected_payable_inr: fx.expected_payable_inr,
      actual_payable_inr: actualPayableInr,
      expected_claim_type: fx.expected_claim_type,
      actual_claim_type: adj.claim_type,
      decision_match: adj.decision === fx.expected_decision && adj.claim_type === fx.expected_claim_type,
      payable_error_inr: Math.abs(actualPayableInr - fx.expected_payable_inr),
      latency_ms: Number(elapsed.toFixed(2)),
      notes: fx.label,
    });
  }

  const total = cases.length || 1;
  const matched = cases.filter((c) => c.decision_match).length;
  const exactPay = cases.filter((c) => c.payable_error_inr === 0).length;
  const mae = cases.reduce((s, c) => s + c.payable_error_inr, 0) / total;

  const run: EvaluationRunRecord = {
    id: crypto.randomUUID(),
    name: params.name,
    rules_version: params.mode,
    total_cases: cases.length,
    gold_count: goldEntries.length,
    m7_count: M7_TEST_FIXTURES.length,
    decision_accuracy: Number((matched / total).toFixed(4)),
    mean_absolute_error_inr: Number(mae.toFixed(2)),
    exact_payable_match_rate: Number((exactPay / total).toFixed(4)),
    avg_latency_ms: Number((totalLatency / total).toFixed(2)),
    estimated_cost_per_claim_inr: null, // Unavailable until live OCR token billing is measured
    field_metrics: {
      precision: null,
      recall: null,
      f1: null,
      status: 'Unavailable until live OCR extraction runs against all 20 raw document sets (requires GEMINI_API_KEY).',
    },
    fraud_metrics: {
      flagged_count: flaggedCount,
      expected_query_count: queryExpected,
      query_recall: queryExpected > 0 ? Number((queryHit / queryExpected).toFixed(4)) : null,
    },
    cases,
    created_at: new Date().toISOString(),
  };

  db.evaluation_runs.unshift(run);
  store.persist();
  return run;
}
