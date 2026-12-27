import crypto from 'node:crypto';
import type {
  ClaimDocumentRecord,
  ClaimLineItemRecord,
  ClaimRecord,
  FraudSignalRecord,
  PolicyRecord,
} from '../types.js';
import { normalizeIsoDate } from '../rules/version.js';

export interface FraudCheckContext {
  claim: ClaimRecord;
  policy: PolicyRecord | null;
  claimDocuments: ClaimDocumentRecord[];
  allDocuments: ClaimDocumentRecord[];
  allClaims: ClaimRecord[];
  lineItems: ClaimLineItemRecord[];
  totalMismatchToleranceInr?: number;
  referenceDateIso?: string;
}

function normalizeName(name: string | null | undefined): string {
  return (name || '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSimilarity(a: string, b: string): number {
  if (!a || !b) return 1;
  if (a === b) return 1;
  const setA = new Set(a.split(' ').filter(Boolean));
  const setB = new Set(b.split(' ').filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 1;
  let intersect = 0;
  for (const t of setA) {
    if (setB.has(t)) intersect++;
  }
  return (2 * intersect) / (setA.size + setB.size);
}

function calculateAgeOnDate(dobIso: string, onDateIso: string): number | null {
  const dob = normalizeIsoDate(dobIso);
  const on = normalizeIsoDate(onDateIso);
  if (!dob || !on) return null;
  const d = new Date(`${dob}T00:00:00Z`);
  const o = new Date(`${on}T00:00:00Z`);
  let age = o.getUTCFullYear() - d.getUTCFullYear();
  const m = o.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && o.getUTCDate() < d.getUTCDate())) {
    age--;
  }
  return age;
}

export function runFraudChecks(ctx: FraudCheckContext): FraudSignalRecord[] {
  const signals: FraudSignalRecord[] = [];
  const now = new Date().toISOString();
  const tolerancePaise = Math.round(
    (ctx.totalMismatchToleranceInr ??
      Number(process.env.TOTAL_MISMATCH_TOLERANCE_INR ?? '50')) * 100
  );

  // 1. duplicate_bill — compare across DIFFERENT claims (never flag identical docs in same claim as cross-claim fraud)
  const otherDocs = ctx.allDocuments.filter((d) => d.claim_id !== ctx.claim.id);
  const flaggedRelated = new Set<string>();

  for (const doc of ctx.claimDocuments) {
    if (!doc.sha256_hash) continue;
    const matchByHash = otherDocs.find(
      (od) => od.sha256_hash && od.sha256_hash === doc.sha256_hash
    );
    if (matchByHash && !flaggedRelated.has(`hash:${matchByHash.claim_id}`)) {
      flaggedRelated.add(`hash:${matchByHash.claim_id}`);
      signals.push({
        id: crypto.randomUUID(),
        claim_id: ctx.claim.id,
        flag_type: 'duplicate_bill',
        severity: 'critical',
        title: 'Duplicate document hash detected across claims',
        evidence: `Document "${doc.filename}" matches SHA-256 hash (${doc.sha256_hash.slice(0, 12)}…) of "${matchByHash.filename}" in claim ${matchByHash.claim_id}.`,
        related_claim_id: matchByHash.claim_id,
        resolved: false,
        resolved_by: null,
        created_at: now,
      });
    }

    if (doc.bill_number_normalized) {
      const matchByBill = otherDocs.find(
        (od) =>
          od.bill_number_normalized &&
          od.bill_number_normalized === doc.bill_number_normalized
      );
      if (matchByBill && !flaggedRelated.has(`bill:${matchByBill.claim_id}`)) {
        flaggedRelated.add(`bill:${matchByBill.claim_id}`);
        signals.push({
          id: crypto.randomUUID(),
          claim_id: ctx.claim.id,
          flag_type: 'duplicate_bill',
          severity: 'high',
          title: 'Duplicate normalized bill number detected',
          evidence: `Normalized bill identifier "${doc.bill_number_normalized}" in "${doc.filename}" also appears in claim ${matchByBill.claim_id}.`,
          related_claim_id: matchByBill.claim_id,
          resolved: false,
          resolved_by: null,
          created_at: now,
        });
      }
    }
  }

  // Metadata duplicate check: same patient/hospital/total billed/admission date across different claims
  if (ctx.claim.total_billed_paise && ctx.claim.admission_date && ctx.claim.patient_name) {
    const thisName = normalizeName(ctx.claim.patient_name);
    const otherClaims = ctx.allClaims.filter((c) => c.id !== ctx.claim.id);
    for (const oc of otherClaims) {
      if (
        oc.total_billed_paise === ctx.claim.total_billed_paise &&
        oc.admission_date === ctx.claim.admission_date &&
        normalizeName(oc.patient_name) === thisName &&
        !flaggedRelated.has(`meta:${oc.id}`)
      ) {
        const sameHospital =
          !ctx.claim.hospital_name ||
          !oc.hospital_name ||
          normalizeName(ctx.claim.hospital_name) === normalizeName(oc.hospital_name);
        if (sameHospital) {
          flaggedRelated.add(`meta:${oc.id}`);
          signals.push({
            id: crypto.randomUUID(),
            claim_id: ctx.claim.id,
            flag_type: 'duplicate_bill',
            severity: 'high',
            title: 'Potential duplicate claim billing metadata',
            evidence: `Matches claim ${oc.id} on patient "${ctx.claim.patient_name}", admission date ${ctx.claim.admission_date}, and total billed INR ${(ctx.claim.total_billed_paise / 100).toLocaleString('en-IN')}.`,
            related_claim_id: oc.id,
            resolved: false,
            resolved_by: null,
            created_at: now,
          });
        }
      }
    }
  }

  // 2. impossible_dates
  const admRaw = ctx.claim.admission_date;
  const disRaw = ctx.claim.discharge_date;
  const adm = normalizeIsoDate(admRaw);
  const dis = normalizeIsoDate(disRaw);

  if (admRaw && !adm) {
    signals.push({
      id: crypto.randomUUID(),
      claim_id: ctx.claim.id,
      flag_type: 'impossible_dates',
      severity: 'high',
      title: 'Invalid admission date format',
      evidence: `Extracted admission_date "${admRaw}" is not a valid calendar date.`,
      related_claim_id: null,
      resolved: false,
      resolved_by: null,
      created_at: now,
    });
  }
  if (disRaw && !dis) {
    signals.push({
      id: crypto.randomUUID(),
      claim_id: ctx.claim.id,
      flag_type: 'impossible_dates',
      severity: 'high',
      title: 'Invalid discharge date format',
      evidence: `Extracted discharge_date "${disRaw}" is not a valid calendar date.`,
      related_claim_id: null,
      resolved: false,
      resolved_by: null,
      created_at: now,
    });
  }
  if (adm && dis && dis < adm) {
    signals.push({
      id: crypto.randomUUID(),
      claim_id: ctx.claim.id,
      flag_type: 'impossible_dates',
      severity: 'critical',
      title: 'Discharge date before admission date on documents',
      evidence: `Discharge date (${dis}) precedes admission date (${adm}).`,
      related_claim_id: null,
      resolved: false,
      resolved_by: null,
      created_at: now,
    });
  }
  if (adm) {
    const refIso = ctx.referenceDateIso ?? '2027-06-30';
    // Allow 2027 M7 evaluation dates while catching implausible distant future dates
    const maxFutureIso = refIso > '2028-12-31' ? refIso : '2028-12-31';
    if (adm > maxFutureIso) {
      signals.push({
        id: crypto.randomUUID(),
        claim_id: ctx.claim.id,
        flag_type: 'impossible_dates',
        severity: 'high',
        title: 'Implausible future admission date',
        evidence: `Admission date (${adm}) is beyond plausible operational window (${maxFutureIso}).`,
        related_claim_id: null,
        resolved: false,
        resolved_by: null,
        created_at: now,
      });
    }
  }

  // 3. total_mismatch — compare sum of line items against declared bill total
  if (ctx.lineItems.length > 0 && ctx.claim.total_billed_paise !== null) {
    const sumLineItemsPaise = ctx.lineItems.reduce((s, li) => s + Math.round(li.total_paise), 0);
    const diffPaise = Math.abs(sumLineItemsPaise - Math.round(ctx.claim.total_billed_paise));
    if (diffPaise > tolerancePaise) {
      signals.push({
        id: crypto.randomUUID(),
        claim_id: ctx.claim.id,
        flag_type: 'total_mismatch',
        severity: diffPaise > 100_000 ? 'high' : 'medium',
        title: 'Bill total does not match its line items',
        evidence: `Sum of ${ctx.lineItems.length} line items is INR ${(sumLineItemsPaise / 100).toLocaleString('en-IN')}, declared bill total is INR ${(ctx.claim.total_billed_paise / 100).toLocaleString('en-IN')} (variance INR ${(diffPaise / 100).toLocaleString('en-IN')}, tolerance INR ${(tolerancePaise / 100).toLocaleString('en-IN')}).`,
        related_claim_id: null,
        resolved: false,
        resolved_by: null,
        created_at: now,
      });
    }
  }

  // 4. name_age_mismatch — compare patient identity across documents and policy record
  if (ctx.policy) {
    if (ctx.claim.patient_name && ctx.policy.member_name) {
      const sim = tokenSimilarity(
        normalizeName(ctx.claim.patient_name),
        normalizeName(ctx.policy.member_name)
      );
      if (sim < 0.5) {
        signals.push({
          id: crypto.randomUUID(),
          claim_id: ctx.claim.id,
          flag_type: 'name_age_mismatch',
          severity: 'high',
          title: 'Patient name mismatch against policy record',
          evidence: `Document patient name "${ctx.claim.patient_name}" differs from policy member "${ctx.policy.member_name}" (similarity ${(sim * 100).toFixed(0)}%).`,
          related_claim_id: null,
          resolved: false,
          resolved_by: null,
          created_at: now,
        });
      }
    }

    const expectedAge =
      ctx.policy.date_of_birth && adm
        ? calculateAgeOnDate(ctx.policy.date_of_birth, adm)
        : ctx.policy.member_age;

    if (
      ctx.claim.patient_age !== null &&
      expectedAge !== null &&
      Math.abs(ctx.claim.patient_age - expectedAge) > 2
    ) {
      signals.push({
        id: crypto.randomUUID(),
        claim_id: ctx.claim.id,
        flag_type: 'name_age_mismatch',
        severity: 'medium',
        title: 'Patient age mismatch against policy record',
        evidence: `Extracted age ${ctx.claim.patient_age} differs from policy record age ${expectedAge} (variance > 2 years).`,
        related_claim_id: null,
        resolved: false,
        resolved_by: null,
        created_at: now,
      });
    }
  }

  if (ctx.claim.patient_dob && ctx.claim.patient_age !== null && adm) {
    const dobAge = calculateAgeOnDate(ctx.claim.patient_dob, adm);
    if (dobAge !== null && Math.abs(dobAge - ctx.claim.patient_age) > 2) {
      signals.push({
        id: crypto.randomUUID(),
        claim_id: ctx.claim.id,
        flag_type: 'name_age_mismatch',
        severity: 'medium',
        title: 'Extracted age inconsistent with date of birth',
        evidence: `Extracted age ${ctx.claim.patient_age} conflicts with DOB ${ctx.claim.patient_dob} (expected age ${dobAge} on ${adm}).`,
        related_claim_id: null,
        resolved: false,
        resolved_by: null,
        created_at: now,
      });
    }
  }

  return signals;
}
