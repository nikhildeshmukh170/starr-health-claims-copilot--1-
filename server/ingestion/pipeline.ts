import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ClaimDocumentRecord,
  ClaimLineItemRecord,
  DocumentPageRecord,
  ExtractedFieldRecord,
  PolicyRecord,
  ProcessingJobRecord,
} from '../types.js';
import { store, UPLOADS_DIR, DATASET_DIR } from '../store.js';
import { extractDocumentWithProvider } from '../providers/gemini.js';
import { runFraudChecks } from '../fraud/engine.js';
import { adjudicateClaim } from '../rules/engine.js';
import { soapClient } from '../integrations/soap/client.js';
import { normalizeIsoDate } from '../rules/version.js';

export function computeSha256(filePath: string): string {
  const data = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function normalizeBillNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return cleaned.length >= 4 ? cleaned : null;
}

export function resolveSafeDocumentPath(storagePath: string): string | null {
  const resolved = path.resolve(storagePath);
  const allowedRoots = [UPLOADS_DIR, DATASET_DIR];
  for (const root of allowedRoots) {
    if (resolved.startsWith(root + path.sep)) {
      return resolved;
    }
  }
  return null;
}

export function inferMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

function upsertExtractedField(params: {
  claimId: string;
  fieldKey: string;
  label: string;
  value: string | null;
  sourceDocId: string | null;
  sourceFilename: string | null;
  sourcePage: number | null;
  confidence: number | null;
  uncertain: boolean;
}): void {
  const db = store.get();
  const existing = db.extracted_fields.find(
    (f) => f.claim_id === params.claimId && f.field_key === params.fieldKey
  );
  const now = new Date().toISOString();
  if (existing) {
    // Preserve officer manual corrections if already made
    if (existing.corrected_by) return;
    existing.original_value = params.value;
    existing.current_value = params.value;
    existing.source_document_id = params.sourceDocId;
    existing.source_filename = params.sourceFilename;
    existing.source_page = params.sourcePage;
    existing.confidence = params.confidence;
    existing.uncertain = params.uncertain;
    existing.updated_at = now;
  } else {
    const rec: ExtractedFieldRecord = {
      id: crypto.randomUUID(),
      claim_id: params.claimId,
      field_key: params.fieldKey,
      label: params.label,
      original_value: params.value,
      current_value: params.value,
      source_document_id: params.sourceDocId,
      source_filename: params.sourceFilename,
      source_page: params.sourcePage,
      confidence: params.confidence,
      uncertain: params.uncertain,
      corrected_by: null,
      correction_reason: null,
      updated_at: now,
    };
    db.extracted_fields.push(rec);
  }
}

export async function processClaimPipeline(
  claimId: string,
  job: ProcessingJobRecord,
  onProgress: (pct: number, stage: string, checkpointPatch?: Record<string, unknown>) => void
): Promise<void> {
  const db = store.get();
  const claim = db.claims.find((c) => c.id === claimId);
  if (!claim) {
    throw new Error(`Claim ${claimId} not found`);
  }

  const previousStatus = claim.status;
  claim.status = 'processing';
  claim.updated_at = new Date().toISOString();
  store.persist();

  onProgress(10, 'loading_documents');

  const docs = db.claim_documents.filter((d) => d.claim_id === claimId);
  const extractionNeeded = docs.filter((d) => d.ocr_status === 'pending' || d.ocr_status === 'failed');

  // Stage 1: OCR / Classification / Structured Extraction
  if (extractionNeeded.length > 0 && !job.checkpoint.extraction_done) {
    onProgress(25, 'ocr_and_extraction');
    const summaryParts: string[] = [];
    let anyNeedsReview = false;
    let totalExtractedLines: ClaimLineItemRecord[] = [];

    for (let i = 0; i < extractionNeeded.length; i++) {
      const doc = extractionNeeded[i];
      const safePath = resolveSafeDocumentPath(doc.storage_path);
      if (!safePath || !fs.existsSync(safePath)) {
        doc.ocr_status = 'needs_review';
        anyNeedsReview = true;
        continue;
      }

      const result = await extractDocumentWithProvider({
        filePath: safePath,
        mimeType: doc.mime_type,
        filename: doc.filename,
      });

      const pageRecord: DocumentPageRecord = {
        id: crypto.randomUUID(),
        document_id: doc.id,
        claim_id: claimId,
        page_number: 1,
        classification: result.page_classification,
        ocr_text: result.raw_text,
        confidence: result.confidence,
        requires_review: result.requires_manual_review,
        created_at: new Date().toISOString(),
      };

      const existingPageIdx = db.document_pages.findIndex(
        (p) => p.document_id === doc.id && p.page_number === 1
      );
      if (existingPageIdx >= 0) {
        db.document_pages[existingPageIdx] = pageRecord;
      } else {
        db.document_pages.push(pageRecord);
      }

      if (result.provider === 'unavailable') {
        doc.ocr_status = 'needs_review';
        anyNeedsReview = true;
      } else {
        doc.ocr_status = 'completed';
        const f = result.fields;
        const uncertain = result.requires_manual_review || (result.confidence ?? 0) < 0.75;

        if (f.bill_number) {
          doc.bill_number_normalized = normalizeBillNumber(f.bill_number);
        }
        if (f.patient_name && !claim.patient_name) {
          claim.patient_name = f.patient_name;
          upsertExtractedField({
            claimId,
            fieldKey: 'patient_name',
            label: 'Patient Name',
            value: f.patient_name,
            sourceDocId: doc.id,
            sourceFilename: doc.filename,
            sourcePage: 1,
            confidence: result.confidence,
            uncertain,
          });
        }
        if (typeof f.patient_age === 'number' && claim.patient_age === null) {
          claim.patient_age = f.patient_age;
          upsertExtractedField({
            claimId,
            fieldKey: 'patient_age',
            label: 'Patient Age',
            value: String(f.patient_age),
            sourceDocId: doc.id,
            sourceFilename: doc.filename,
            sourcePage: 1,
            confidence: result.confidence,
            uncertain,
          });
        }
        if (f.patient_gender && !claim.patient_gender) claim.patient_gender = f.patient_gender;
        if (f.patient_dob && !claim.patient_dob) claim.patient_dob = normalizeIsoDate(f.patient_dob) ?? f.patient_dob;
        if (f.hospital_name && !claim.hospital_name) {
          claim.hospital_name = f.hospital_name;
          upsertExtractedField({
            claimId,
            fieldKey: 'hospital_name',
            label: 'Hospital Name',
            value: f.hospital_name,
            sourceDocId: doc.id,
            sourceFilename: doc.filename,
            sourcePage: 1,
            confidence: result.confidence,
            uncertain,
          });
        }
        if (f.hospital_reg_no && !claim.hospital_reg_no) claim.hospital_reg_no = f.hospital_reg_no;
        if (f.admission_date && !claim.admission_date) {
          claim.admission_date = normalizeIsoDate(f.admission_date) ?? f.admission_date;
          upsertExtractedField({
            claimId,
            fieldKey: 'admission_date',
            label: 'Admission Date',
            value: claim.admission_date,
            sourceDocId: doc.id,
            sourceFilename: doc.filename,
            sourcePage: 1,
            confidence: result.confidence,
            uncertain,
          });
        }
        if (f.discharge_date && !claim.discharge_date) {
          claim.discharge_date = normalizeIsoDate(f.discharge_date) ?? f.discharge_date;
          upsertExtractedField({
            claimId,
            fieldKey: 'discharge_date',
            label: 'Discharge Date',
            value: claim.discharge_date,
            sourceDocId: doc.id,
            sourceFilename: doc.filename,
            sourcePage: 1,
            confidence: result.confidence,
            uncertain,
          });
        }
        if (f.diagnosis && !claim.diagnosis) {
          claim.diagnosis = f.diagnosis;
          upsertExtractedField({
            claimId,
            fieldKey: 'diagnosis',
            label: 'Diagnosis',
            value: f.diagnosis,
            sourceDocId: doc.id,
            sourceFilename: doc.filename,
            sourcePage: 1,
            confidence: result.confidence,
            uncertain,
          });
        }
        if (typeof f.total_billed_inr === 'number' && f.total_billed_inr > 0 && claim.total_billed_paise === null) {
          claim.total_billed_paise = Math.round(f.total_billed_inr * 100);
          upsertExtractedField({
            claimId,
            fieldKey: 'total_billed',
            label: 'Total Billed (INR)',
            value: String(f.total_billed_inr),
            sourceDocId: doc.id,
            sourceFilename: doc.filename,
            sourcePage: 1,
            confidence: result.confidence,
            uncertain,
          });
        }
        if (typeof f.room_days === 'number') claim.room_days = f.room_days;
        if (typeof f.icu_days === 'number') claim.icu_days = f.icu_days;
        if (typeof f.room_rent_per_day_inr === 'number') {
          claim.room_rent_per_day_paise = Math.round(f.room_rent_per_day_inr * 100);
        }
        if (typeof f.icu_rent_per_day_inr === 'number') {
          claim.icu_rent_per_day_paise = Math.round(f.icu_rent_per_day_inr * 100);
        }
        if (f.discharge_summary_excerpt) {
          summaryParts.push(f.discharge_summary_excerpt);
        } else if (result.page_classification === 'discharge' && result.raw_text) {
          summaryParts.push(result.raw_text.slice(0, 1200));
        }

        for (const li of result.line_items) {
          totalExtractedLines.push({
            id: crypto.randomUUID(),
            claim_id: claimId,
            description: li.description,
            category: li.category,
            quantity: li.quantity ?? null,
            unit_price_paise: li.unit_price_inr ? Math.round(li.unit_price_inr * 100) : null,
            total_paise: Math.round(li.total_inr * 100),
            source_document_id: doc.id,
            source_filename: doc.filename,
            source_page: 1,
            confidence: li.confidence,
          });
        }
      }

      const pct = 25 + Math.round(((i + 1) / extractionNeeded.length) * 30);
      onProgress(pct, 'ocr_and_extraction');
    }

    if (summaryParts.length > 0 && !claim.discharge_summary_text) {
      claim.discharge_summary_text = summaryParts.join('\n\n');
    }
    if (totalExtractedLines.length > 0) {
      const existingLines = db.claim_line_items.filter((li) => li.claim_id === claimId);
      if (existingLines.length === 0) {
        db.claim_line_items.push(...totalExtractedLines);
      }
    }

    store.appendAudit({
      claim_id: claimId,
      actor: 'worker:ingestion',
      event_type: anyNeedsReview ? 'extraction_requires_review' : 'extraction_completed',
      details: {
        documents_processed: extractionNeeded.length,
        line_items_extracted: totalExtractedLines.length,
        requires_manual_review: anyNeedsReview,
      },
    });
    onProgress(58, 'policy_lookup', { extraction_done: true });
  }

  // Stage 2: Fetch policy from SOAP Core if missing and configured
  let policy: PolicyRecord | null =
    db.policies.find((p) => p.policy_number === claim.policy_number) ?? null;

  if (!policy && soapClient.isConfigured()) {
    onProgress(65, 'policy_lookup');
    try {
      const { policy: fetched } = await soapClient.getPolicy(claim.policy_number);
      db.policies.push(fetched);
      policy = fetched;
      store.appendAudit({
        claim_id: claimId,
        actor: 'integration:soap',
        event_type: 'policy_fetched_from_core',
        details: {
          policy_number: fetched.policy_number,
          plan_code: fetched.plan_code,
          sum_insured_inr: fetched.sum_insured_paise ? fetched.sum_insured_paise / 100 : null,
        },
      });
    } catch (err: any) {
      store.appendAudit({
        claim_id: claimId,
        actor: 'integration:soap',
        event_type: 'policy_lookup_failed',
        details: {
          policy_number: claim.policy_number,
          error: err?.message || 'SOAP policy lookup error',
        },
      });
    }
  }

  // Stage 3: Deterministic Fraud & Quality checks
  onProgress(78, 'fraud_checks');
  const claimDocs = db.claim_documents.filter((d) => d.claim_id === claimId);
  const lineItems = db.claim_line_items.filter((li) => li.claim_id === claimId);

  const freshSignals = runFraudChecks({
    claim,
    policy,
    claimDocuments: claimDocs,
    allDocuments: db.claim_documents,
    allClaims: db.claims,
    lineItems,
    totalMismatchToleranceInr: db.settings.total_mismatch_tolerance_inr,
  });

  // Replace previous unresolved automated signals while keeping resolved history
  const resolvedHistory = db.fraud_signals.filter((s) => s.claim_id === claimId && s.resolved);
  db.fraud_signals = db.fraud_signals.filter((s) => s.claim_id !== claimId);
  db.fraud_signals.push(...resolvedHistory, ...freshSignals);
  claim.fraud_flags = Array.from(
    new Set(freshSignals.map((s) => s.flag_type))
  );

  store.appendAudit({
    claim_id: claimId,
    actor: 'engine:fraud',
    event_type: 'fraud_checks_completed',
    details: {
      signals_count: freshSignals.length,
      flags: claim.fraud_flags,
    },
  });

  // Stage 4: Deterministic Adjudication Engine (zero LLM math)
  onProgress(90, 'adjudication');
  const adjudication = adjudicateClaim({
    claim,
    policy,
    lineItems,
    fraudSignals: freshSignals,
  });

  db.adjudications.push(adjudication);

  claim.rules_version = adjudication.rules_version;
  claim.claim_type = adjudication.claim_type;
  claim.automated_decision = adjudication.decision;
  claim.automated_payable_paise = adjudication.final_payable_paise;
  if (!claim.final_decision || (previousStatus !== 'submitted' && previousStatus !== 'reviewed')) {
    claim.final_decision = adjudication.decision;
    claim.final_payable_paise = adjudication.final_payable_paise;
  }
  claim.status = previousStatus === 'submitted' ? 'submitted' : previousStatus === 'reviewed' ? 'reviewed' : 'ready';
  claim.processed_at = new Date().toISOString();
  claim.updated_at = new Date().toISOString();

  store.appendAudit({
    claim_id: claimId,
    actor: 'engine:adjudication',
    event_type: 'automated_decision_produced',
    details: {
      rules_version: adjudication.rules_version,
      claim_type: adjudication.claim_type,
      decision: adjudication.decision,
      payable_inr: adjudication.final_payable_paise / 100,
      copay_pct: adjudication.total_copay_pct,
      clauses: adjudication.policy_clauses,
    },
  });

  store.persist();
  onProgress(100, 'completed', { extraction_done: true, adjudication_id: adjudication.id });
}
