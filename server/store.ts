import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppDatabase, AuditEventRecord } from './types.js';
import { buildInitialPolicyClauses } from './policy/library.js';

export const STORAGE_ROOT = path.resolve(process.cwd(), 'storage');
export const DB_PATH = path.resolve(STORAGE_ROOT, 'db.json');
export const UPLOADS_DIR = path.resolve(STORAGE_ROOT, 'uploads');
export const DATASET_DIR = path.resolve(STORAGE_ROOT, 'dataset', 'extracted');

function createEmptyDb(): AppDatabase {
  return {
    users: [],
    policies: [],
    policy_clauses: buildInitialPolicyClauses(),
    claims: [],
    claim_documents: [],
    document_pages: [],
    extracted_fields: [],
    claim_line_items: [],
    adjudications: [],
    fraud_signals: [],
    processing_jobs: [],
    officer_actions: [],
    audit_events: [],
    soap_submissions: [],
    evaluation_runs: [],
    settings: {
      total_mismatch_tolerance_inr: Number(process.env.TOTAL_MISMATCH_TOLERANCE_INR || '50'),
      ocr_provider: (process.env.OCR_PROVIDER === 'disabled' ? 'disabled' : 'gemini'),
      llm_provider: (process.env.LLM_PROVIDER === 'disabled' ? 'disabled' : 'gemini'),
      default_rules_mode: 'auto_by_admission_date',
      soap_base_url: process.env.SOAP_BASE_URL || 'https://d1zpa9eaxy19y4.cloudfront.net',
      soap_endpoint_path: process.env.SOAP_ENDPOINT_PATH || '/core',
    },
  };
}

class DataStore {
  private db: AppDatabase | null = null;
  private saveTimer: NodeJS.Timeout | null = null;

  public ensureDirs(): void {
    fs.mkdirSync(STORAGE_ROOT, { recursive: true });
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }

  public get(): AppDatabase {
    if (this.db) return this.db;
    this.ensureDirs();
    if (fs.existsSync(DB_PATH)) {
      try {
        const raw = fs.readFileSync(DB_PATH, 'utf8');
        const parsed = JSON.parse(raw) as AppDatabase;
        if (!parsed.policy_clauses || parsed.policy_clauses.length === 0) {
          parsed.policy_clauses = buildInitialPolicyClauses();
        }
        this.db = parsed;
        return this.db;
      } catch {
        this.db = createEmptyDb();
        this.persistSync();
        return this.db;
      }
    }
    this.db = createEmptyDb();
    this.persistSync();
    return this.db;
  }

  public persist(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.persistSync();
    }, 60);
  }

  public persistSync(): void {
    if (!this.db) return;
    this.ensureDirs();
    const tmpPath = `${DB_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.db, null, 2), 'utf8');
    fs.renameSync(tmpPath, DB_PATH);
  }

  /**
   * Append-only audit logger (G2). Events cannot be deleted or mutated via app APIs.
   */
  public appendAudit(
    event: Omit<AuditEventRecord, 'id' | 'created_at'>
  ): AuditEventRecord {
    const db = this.get();
    const record: AuditEventRecord = {
      id: crypto.randomUUID(),
      claim_id: event.claim_id,
      actor: event.actor,
      event_type: event.event_type,
      details: event.details,
      created_at: new Date().toISOString(),
    };
    db.audit_events.push(record);
    this.persist();
    return record;
  }
}

export const store = new DataStore();
