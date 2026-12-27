import type { PlanCode, PolicyClauseRecord } from '../types.js';

export interface PolicyMetadata {
  plan_code: PlanCode;
  plan_name: string;
  uin: string;
  document_filename: string;
  page_count: number;
  summary: string;
}

export const POLICY_DOCUMENTS: PolicyMetadata[] = [
  {
    plan_code: 'SMART',
    plan_name: 'Starr Smart Health',
    uin: 'STHHLIP26001V05',
    document_filename: 'smart_policy_wording.pdf',
    page_count: 1,
    summary: 'Room rent 1% SI/day (2% ICU). Cataract sub-limit INR 40,000. Co-pay 10% at age 61+.',
  },
  {
    plan_code: 'FAMILY',
    plan_name: 'Starr Family Floater',
    uin: 'STHHLIP26001V06',
    document_filename: 'family_policy_wording.pdf',
    page_count: 1,
    summary: 'Room rent INR 6,000/day (INR 12,000 ICU). Cataract sub-limit INR 35,000. No base co-pay.',
  },
  {
    plan_code: 'SENIOR',
    plan_name: 'Starr Senior Care',
    uin: 'STHHLIP26001V06',
    document_filename: 'senior_policy_wording.pdf',
    page_count: 1,
    summary: 'Room rent INR 5,000/day (INR 10,000 ICU). Cataract sub-limit INR 30,000. Co-pay 20% all claims.',
  },
];

const SHARED_CLAUSES: Array<{ clause_id: string; section_title: string; clause_text: string }> = [
  {
    clause_id: '1.1',
    section_title: 'Definitions — Hospitalisation',
    clause_text:
      'Hospitalisation means admission for at least 24 consecutive hours, except day care procedures listed in Annexure II.',
  },
  {
    clause_id: '1.2',
    section_title: 'Definitions — Network Hospital',
    clause_text: 'Network hospital means a hospital empanelled with Starr Health.',
  },
  {
    clause_id: '1.3',
    section_title: 'Definitions — Sum Insured',
    clause_text: 'Sum insured is the maximum amount payable in a policy year.',
  },
  {
    clause_id: '2.1',
    section_title: 'Coverage — In-patient Treatment',
    clause_text:
      'In-patient treatment: room rent, nursing, doctor and surgeon fees, OT charges, medicines, implants, consumables and diagnostics incurred during hospitalisation, subject to the limits in Section 4.',
  },
  {
    clause_id: '3.1',
    section_title: 'Waiting Periods — Initial 30 Days',
    clause_text:
      'Initial waiting period. Expenses for any illness contracted within 30 days of the first policy start date are not payable. This does not apply to accidents.',
  },
  {
    clause_id: '3.2',
    section_title: 'Waiting Periods — Specific 24 Months',
    clause_text:
      'Specific waiting period. Treatment of cataract, inguinal hernia, knee replacement, hysterectomy and kidney stones is payable only after 24 months of continuous coverage from the first policy start date.',
  },
  {
    clause_id: '4.2',
    section_title: 'Limits — Proportionate Deduction',
    clause_text:
      'Proportionate deduction. If the insured stays in a room with rent above the limit in 4.1, room rent is paid up to the limit, and nursing charges, doctor visit charges, surgeon fees, anaesthetist fees and OT charges are paid in the same proportion as the room rent limit bears to the room rent actually charged. Pharmacy, implants, consumables and diagnostics are not reduced.',
  },
  {
    clause_id: '5.1',
    section_title: 'Exclusions — Non-Payable Items',
    clause_text:
      'Non-payable items. The following are not payable: admission kit, toiletries, attendant charges, documentation charges, gloves, diet charges for attendant, telephone charges, cosmetic charges.',
  },
  {
    clause_id: '5.2',
    section_title: 'Exclusions — General',
    clause_text: 'Cosmetic treatment, self-inflicted injury and treatment outside India are excluded.',
  },
  {
    clause_id: '7.1',
    section_title: 'Claims — Submission Requirements',
    clause_text:
      'Submit the final bill, discharge summary, prescriptions, investigation reports and the member ID within 30 days of discharge.',
  },
  {
    clause_id: '7.2',
    section_title: 'Claims — Further Documents',
    clause_text: 'The company may seek further documents.',
  },
  {
    clause_id: '7.3',
    section_title: 'Claims — Settlement Timeline',
    clause_text: 'Payment is made within 30 days of the last document.',
  },
  {
    clause_id: '7.4',
    section_title: 'Claims — Fraud and Misrepresentation',
    clause_text:
      'Fraud and misrepresentation. Claims supported by duplicate, altered or inconsistent documents will be investigated and may be denied.',
  },
];

const PLAN_SPECIFIC_CLAUSES: Record<
  PlanCode,
  Array<{ clause_id: string; section_title: string; clause_text: string }>
> = {
  SMART: [
    {
      clause_id: '4.1',
      section_title: 'Limits — Room Rent Limit',
      clause_text:
        'Room rent limit. Room rent is payable up to 1% of the sum insured per day for a normal room and 2% of the sum insured per day for ICU.',
    },
    {
      clause_id: '4.3',
      section_title: 'Limits — Cataract Sub-Limit',
      clause_text:
        'Cataract sub-limit. Cataract surgery is paid up to INR 40,000 per eye, inclusive of all charges, after other deductions.',
    },
    {
      clause_id: '6.1',
      section_title: 'Cost Sharing — Co-payment',
      clause_text:
        'A co-payment of 10% applies when the insured person is aged 61 or above at admission, after all other deductions and sub-limits.',
    },
  ],
  FAMILY: [
    {
      clause_id: '4.1',
      section_title: 'Limits — Room Rent Limit',
      clause_text:
        'Room rent limit. Room rent is payable up to INR 6,000 per day for a normal room and INR 12,000 per day for ICU.',
    },
    {
      clause_id: '4.3',
      section_title: 'Limits — Cataract Sub-Limit',
      clause_text:
        'Cataract sub-limit. Cataract surgery is paid up to INR 35,000 per eye, inclusive of all charges, after other deductions.',
    },
    {
      clause_id: '6.1',
      section_title: 'Cost Sharing — Co-payment',
      clause_text: 'No co-payment applies.',
    },
  ],
  SENIOR: [
    {
      clause_id: '4.1',
      section_title: 'Limits — Room Rent Limit',
      clause_text:
        'Room rent limit. Room rent is payable up to INR 5,000 per day for a normal room and INR 10,000 per day for ICU.',
    },
    {
      clause_id: '4.3',
      section_title: 'Limits — Cataract Sub-Limit',
      clause_text:
        'Cataract sub-limit. Cataract surgery is paid up to INR 30,000 per eye, inclusive of all charges, after other deductions.',
    },
    {
      clause_id: '6.1',
      section_title: 'Cost Sharing — Co-payment',
      clause_text:
        'A co-payment of 20% applies to every admissible claim, after all other deductions and sub-limits.',
    },
  ],
};

/**
 * Generates verbatim policy clause records extracted from the three actual
 * Starr Health policy wording PDFs in storage/dataset/extracted/policies/.
 */
export function buildInitialPolicyClauses(): PolicyClauseRecord[] {
  const clauses: PolicyClauseRecord[] = [];

  for (const meta of POLICY_DOCUMENTS) {
    const combined = [...SHARED_CLAUSES, ...PLAN_SPECIFIC_CLAUSES[meta.plan_code]].sort((a, b) =>
      a.clause_id.localeCompare(b.clause_id, undefined, { numeric: true })
    );
    for (const c of combined) {
      clauses.push({
        id: `${meta.plan_code}-${c.clause_id}-v1`,
        plan_code: meta.plan_code,
        document_name: meta.document_filename,
        clause_id: c.clause_id,
        section_title: c.section_title,
        page_number: 1,
        clause_text: c.clause_text,
        version: 'v1',
      });
    }
    // M7 v2 policy addendum clauses (effective 2027-01-01)
    clauses.push({
      id: `${meta.plan_code}-M7-DAYCARE-v2`,
      plan_code: meta.plan_code,
      document_name: meta.document_filename,
      clause_id: 'M7-DC',
      section_title: 'M7 Addendum (eff. 2027-01-01) — Day-Care Classification',
      page_number: 1,
      clause_text:
        'For admissions on or after 2027-01-01, claims marked "day care"/"day-care" or with same-day admission and discharge are classified as day-care. Room-rent capping and proportionate deductions do not apply to day-care claims; non-payables (5.1), waiting periods (3.1/3.2), cataract sub-limits (4.3), and co-pays still apply.',
      version: 'v2',
    });
    clauses.push({
      id: `${meta.plan_code}-M7-NONNET-v2`,
      plan_code: meta.plan_code,
      document_name: meta.document_filename,
      clause_id: 'M7-NN',
      section_title: 'M7 Addendum (eff. 2027-01-01) — Non-Network Co-pay',
      page_number: 1,
      clause_text:
        'For admissions on or after 2027-01-01, non-network hospital admissions attract an additional 15% co-pay added to any plan/age co-pay (clause 6.1), capped at a maximum total co-pay of 30%. Formula: totalCopay = Math.min(ageCopay + networkCopay, 30).',
      version: 'v2',
    });
  }

  return clauses;
}

export function retrieveClauses(
  clauses: PolicyClauseRecord[],
  query: string,
  planCode?: PlanCode
): PolicyClauseRecord[] {
  const q = query.trim().toLowerCase();
  const pool = planCode ? clauses.filter((c) => c.plan_code === planCode) : clauses;
  if (!q) return pool;
  const terms = q.split(/\s+/).filter(Boolean);
  return pool
    .map((c) => {
      const hay = `${c.clause_id} ${c.section_title} ${c.clause_text} ${c.document_name} ${c.version}`.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (hay.includes(term)) score += 1;
        if (c.clause_id.toLowerCase() === term) score += 5;
      }
      return { clause: c, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.clause);
}
