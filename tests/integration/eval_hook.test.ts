import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiRouter } from '../../server/api/routes.js';
import { store } from '../../server/store.js';

let server: http.Server;
let baseUrl: string;
const origEnableEval = process.env.ENABLE_EVAL_API;
let initialAuditCount = 0;
const createdClaimIds = new Set<string>();
const createdFiles = new Set<string>();

describe('Evaluation Hook API Contract (POST /api/eval/claims)', () => {
  beforeAll(async () => {
    process.env.ENABLE_EVAL_API = 'true';
    initialAuditCount = store.get().audit_events.length;
    const app = express();
    app.use(express.json());
    app.use('/api', apiRouter);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    process.env.ENABLE_EVAL_API = origEnableEval;
    const db = store.get();
    db.claims = db.claims.filter((c) => !createdClaimIds.has(c.id));
    db.claim_documents = db.claim_documents.filter((d) => !createdClaimIds.has(d.claim_id));
    db.processing_jobs = db.processing_jobs.filter((j) => !createdClaimIds.has(j.claim_id));
    if (db.audit_events.length > initialAuditCount) {
      db.audit_events = db.audit_events.slice(0, initialAuditCount);
    }
    for (const f of createdFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // ignore cleanup errors
      }
    }
    store.persistSync();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vi.restoreAllMocks();
  });

  it('rejects requests when ENABLE_EVAL_API is not true', async () => {
    process.env.ENABLE_EVAL_API = 'false';
    const res = await fetch(`${baseUrl}/api/eval/claims`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        claim_id: 'DISABLED-001',
        policy_number: 'STH2400074',
        files: ['https://d2ufls9ug2ki79.cloudfront.net/sample.pdf'],
        network: true,
      }),
    });
    expect(res.status).toBe(404);
    process.env.ENABLE_EVAL_API = 'true';
  });

  it('blocks SSRF targets without polluting claims storage', async () => {
    const blockedUrls = [
      'http://127.0.0.1/secret.pdf',
      'http://localhost:3000/api/health',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::ffff:127.0.0.1]/internal.pdf',
      'file:///etc/passwd',
    ];
    for (const url of blockedUrls) {
      const id = `SSRF-TEST-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const res = await fetch(`${baseUrl}/api/eval/claims`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          claim_id: id,
          policy_number: 'STH2400074',
          files: [url],
          network: false,
        }),
      });
      expect(res.status).toBe(400);
      expect(store.get().claims.find((c) => c.id === id)).toBeUndefined();
    }
  });

  it('accepts exact payload contract, returns status_url, and serves exact ready/failed schema with claim_type', async () => {
    const testId = `CLM-INT-${Date.now()}`;
    createdClaimIds.add(testId);
    const db = store.get();
    // Seed a real processed claim fixture via store (keeping pipeline untouched)
    db.claims.push({
      id: testId,
      policy_number: 'STH2400074',
      status: 'ready',
      priority: 'high',
      network: false,
      patient_name: 'Geeta Menon',
      patient_age: 52,
      patient_gender: 'F',
      patient_dob: '1974-03-09',
      hospital_name: 'Apex Hospital',
      hospital_reg_no: null,
      admission_date: '2027-01-01',
      discharge_date: '2027-01-01',
      diagnosis: 'Cataract',
      discharge_summary_text: 'Day-care procedure.',
      is_accident: false,
      total_billed_paise: 5_000_000,
      room_days: 1,
      icu_days: null,
      room_rent_per_day_paise: null,
      icu_rent_per_day_paise: null,
      claim_type: 'daycare',
      rules_version: 'v2',
      automated_decision: 'partial',
      automated_payable_paise: 3_400_000,
      final_decision: 'partial',
      final_payable_paise: 3_400_000,
      assignee_name: 'Automated Eval',
      data_source: 'eval_hook',
      fraud_flags: [],
      submitted_at: new Date().toISOString(),
      processed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    const jobRecord = {
      id: `job-${testId}`,
      claim_id: testId,
      idempotency_key: `${testId}:test`,
      status: 'ready' as 'ready' | 'failed',
      progress_pct: 100,
      current_stage: 'ready',
      attempt_count: 1,
      max_attempts: 3,
      last_error: null,
      checkpoint: {},
      next_retry_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    db.processing_jobs.unshift(jobRecord);

    const statusRes = await fetch(`${baseUrl}/api/eval/claims/${encodeURIComponent(testId)}/status`);
    expect(statusRes.status).toBe(200);
    const body = await statusRes.json();

    expect(body.status).toBe('ready');
    expect(Object.keys(body.result).sort()).toEqual([
      'claim_type',
      'decision',
      'fields',
      'fraud_flags',
      'payable_amount',
    ]);
    expect(['inpatient', 'daycare']).toContain(body.result.claim_type);
    expect(body.result.claim_type).toBe('daycare');
    expect(['approve', 'partial', 'reject', 'query']).toContain(body.result.decision);
    expect(body.result.payable_amount).toBe(34000);
    expect(Object.keys(body.result.fields).sort()).toEqual([
      'admission_date',
      'diagnosis',
      'discharge_date',
      'patient_name',
      'total_billed',
    ]);
    expect(Array.isArray(body.result.fraud_flags)).toBe(true);

    // dead_letter stage uses JobStatus "failed" and returns contract status "failed"
    jobRecord.status = 'failed';
    jobRecord.current_stage = 'dead_letter';
    const dlRes = await fetch(`${baseUrl}/api/eval/claims/${encodeURIComponent(testId)}/status`);
    const dlBody = await dlRes.json();
    expect(dlBody.status).toBe('failed');
  });

  it('queues valid remote claim downloads asynchronously and returns status_url', async () => {
    const origFetch = globalThis.fetch;
    const testId = `CLM-ASYNC-${Date.now()}`;
    createdClaimIds.add(testId);
    const mockPdf = Buffer.from('%PDF-1.4 minimal test');

    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      const urlStr = String(input);
      if (urlStr.startsWith(baseUrl)) {
        return origFetch(input, init);
      }
      if (urlStr.startsWith('https://d2ufls9ug2ki79.cloudfront.net/')) {
        return new Response(mockPdf, {
          status: 200,
          headers: { 'content-type': 'application/pdf', 'content-length': String(mockPdf.length) },
        });
      }
      return origFetch(input, init);
    }) as any;

    const postRes = await origFetch(`${baseUrl}/api/eval/claims`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        claim_id: testId,
        policy_number: 'STH2400074',
        files: ['https://d2ufls9ug2ki79.cloudfront.net/fixtures/sample_bill.pdf'],
        network: false,
      }),
    });

    expect(postRes.status).toBe(202);
    const postBody = await postRes.json();
    expect(postBody.status_url).toBe(`/api/eval/claims/${testId}/status`);

    for (const d of store.get().claim_documents.filter((x) => x.claim_id === testId)) {
      createdFiles.add(d.storage_path);
    }

    const queuedRes = await origFetch(`${baseUrl}/api/eval/claims/${encodeURIComponent(testId)}/status`);
    expect(queuedRes.status).toBe(200);
    const queuedBody = await queuedRes.json();
    expect(['queued', 'processing', 'ready', 'failed']).toContain(queuedBody.status);
  });
});
