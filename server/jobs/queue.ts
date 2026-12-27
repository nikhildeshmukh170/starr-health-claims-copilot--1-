import crypto from 'node:crypto';
import { store } from '../store.js';
import type { ProcessingJobRecord } from '../types.js';
import { processClaimPipeline } from '../ingestion/pipeline.js';

let workerRunning = false;
let workerTimer: NodeJS.Timeout | null = null;

export function enqueueClaimJob(claimId: string, force = false): ProcessingJobRecord {
  const db = store.get();
  const idempotencyKey = force
    ? `${claimId}:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`
    : `${claimId}:latest`;

  const existingActive = db.processing_jobs.find(
    (j) =>
      j.claim_id === claimId &&
      (j.status === 'queued' || j.status === 'processing') &&
      !force
  );
  if (existingActive) return existingActive;

  const now = new Date().toISOString();
  const job: ProcessingJobRecord = {
    id: crypto.randomUUID(),
    claim_id: claimId,
    idempotency_key: idempotencyKey,
    status: 'queued',
    progress_pct: 0,
    current_stage: 'queued',
    attempt_count: 0,
    max_attempts: 3,
    last_error: null,
    checkpoint: {},
    next_retry_at: now,
    created_at: now,
    updated_at: now,
  };

  db.processing_jobs.unshift(job);
  const claim = db.claims.find((c) => c.id === claimId);
  if (claim) {
    claim.status = 'queued';
    claim.updated_at = now;
  }

  store.appendAudit({
    claim_id: claimId,
    actor: 'queue:system',
    event_type: 'job_queued',
    details: { job_id: job.id, idempotency_key: job.idempotency_key },
  });
  store.persist();

  // Trigger worker asynchronously without blocking HTTP request
  setImmediate(() => {
    void processNextQueuedJob();
  });

  return job;
}

export async function processNextQueuedJob(): Promise<boolean> {
  if (workerRunning) return false;
  const db = store.get();
  const nowIso = new Date().toISOString();

  const job = db.processing_jobs.find(
    (j) =>
      j.status === 'queued' &&
      (!j.next_retry_at || j.next_retry_at <= nowIso)
  );
  if (!job) return false;

  workerRunning = true;
  job.status = 'processing';
  job.attempt_count += 1;
  job.current_stage = 'starting';
  job.progress_pct = 5;
  job.updated_at = new Date().toISOString();
  store.persist();

  try {
    await processClaimPipeline(job.claim_id, job, (pct, stage, checkpointPatch) => {
      job.progress_pct = pct;
      job.current_stage = stage;
      if (checkpointPatch) {
        job.checkpoint = { ...job.checkpoint, ...checkpointPatch };
      }
      job.updated_at = new Date().toISOString();
      store.persist();
    });

    job.status = 'ready';
    job.progress_pct = 100;
    job.current_stage = 'ready';
    job.last_error = null;
    job.updated_at = new Date().toISOString();
    store.persist();
  } catch (err: any) {
    const message = err?.message || 'Processing error';
    job.last_error = message;
    job.updated_at = new Date().toISOString();

    if (job.attempt_count < job.max_attempts) {
      const backoffMs = 1500 * Math.pow(2, job.attempt_count - 1);
      job.status = 'queued';
      job.current_stage = 'retry_scheduled';
      job.next_retry_at = new Date(Date.now() + backoffMs).toISOString();
      store.appendAudit({
        claim_id: job.claim_id,
        actor: 'worker:queue',
        event_type: 'job_retry_scheduled',
        details: { job_id: job.id, attempt: job.attempt_count, error: message },
      });
    } else {
      job.status = 'failed';
      job.current_stage = 'dead_letter';
      const claim = db.claims.find((c) => c.id === job.claim_id);
      if (claim) {
        claim.status = 'failed';
        claim.updated_at = new Date().toISOString();
      }
      store.appendAudit({
        claim_id: job.claim_id,
        actor: 'worker:queue',
        event_type: 'job_failed_dead_letter',
        details: { job_id: job.id, attempts: job.attempt_count, error: message },
      });
    }
    store.persist();
  } finally {
    workerRunning = false;
  }

  return true;
}

export function startBackgroundWorker(intervalMs = 2000): void {
  if (workerTimer) return;
  workerTimer = setInterval(() => {
    void processNextQueuedJob();
  }, intervalMs);
}

export function stopBackgroundWorker(): void {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}
