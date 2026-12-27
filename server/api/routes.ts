import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import {
  authenticateRequest,
  createSessionToken,
  hashPassword,
  isAuthConfigured,
  requireRole,
  verifyPassword,
} from '../auth.js';
import { store, UPLOADS_DIR } from '../store.js';
import {
  computeSha256,
  inferMimeType,
  resolveSafeDocumentPath,
} from '../ingestion/pipeline.js';
import { enqueueClaimJob } from '../jobs/queue.js';
import { adjudicateClaim } from '../rules/engine.js';
import { runFraudChecks } from '../fraud/engine.js';
import { POLICY_DOCUMENTS, retrieveClauses } from '../policy/library.js';
import { explainPolicyClauses, isGeminiConfigured } from '../providers/gemini.js';
import { soapClient } from '../integrations/soap/client.js';
import { runEvaluationSuite } from '../evals/runner.js';
import type {
  ClaimDocumentRecord,
  ClaimRecord,
  Decision,
  PlanCode,
  UserRecord,
} from '../types.js';

export const apiRouter = express.Router();

const generalLimiter = rateLimit({
  windowMs: 60_000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
});

const authLimiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

apiRouter.use(generalLimiter);

// Safe multer upload configuration (15MB max per file, strict extension/MIME allowlist)
const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/jpg']);
const ALLOWED_EXT = new Set(['.pdf', '.jpg', '.jpeg', '.png']);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXT.has(ext) ? ext : '.bin';
    cb(null, `${Date.now()}-${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024, files: 12 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXT.has(ext) || !ALLOWED_MIME.has(file.mimetype.toLowerCase())) {
      cb(new Error('Only PDF, JPG, JPEG, and PNG files are permitted.'));
      return;
    }
    cb(null, true);
  },
});

// ---------------------------------------------------------------------------
// SSRF protection helpers for POST /api/eval/claims
// ---------------------------------------------------------------------------
function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 127) return true; // loopback
    if (parts[0] === 10) return true; // RFC1918
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true; // RFC1918
    if (parts[0] === 192 && parts[1] === 168) return true; // RFC1918
    if (parts[0] === 169 && parts[1] === 254) return true; // link-local / metadata
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT
    if (parts[0] === 0) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    if (norm === '::1' || norm === '::') return true;
    if (norm.startsWith('::ffff:')) {
      const mapped = norm.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) return isPrivateOrBlockedIp(mapped);
      return true;
    }
    if (norm.startsWith('fc') || norm.startsWith('fd') || norm.startsWith('fe80')) return true;
    return false;
  }
  return true;
}

async function validateSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Disallowed URL scheme: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Blocked internal hostname');
  }

  const allowlistRaw = process.env.EVAL_ALLOWED_HOSTS || '';
  const allowlist = allowlistRaw
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (allowlist.length > 0 && !allowlist.includes(host)) {
    // Allow explicit trusted AWS CloudFront hosts used by Starr Health dataset
    const isStarrTrusted = host.endsWith('.cloudfront.net') || host.endsWith('.amazonaws.com');
    if (!isStarrTrusted) {
      throw new Error(`Host "${host}" is not permitted by eval download policy`);
    }
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('Blocked private or loopback IP address');
    }
  } else {
    const lookups = await dns.lookup(host, { all: true });
    for (const addr of lookups) {
      if (isPrivateOrBlockedIp(addr.address)) {
        throw new Error('Hostname resolved to a blocked private/loopback IP');
      }
    }
  }
  return parsed;
}

async function downloadFileSafely(rawUrl: string, destDir: string): Promise<{
  filename: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}> {
  let currentUrl = await validateSafeExternalUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    let res: globalThis.Response | null = null;
    for (let hop = 0; hop <= 3; hop++) {
      res = await fetch(currentUrl.toString(), { signal: controller.signal, redirect: 'manual' });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error(`Redirect response (${res.status}) missing Location header`);
        const nextRaw = new URL(loc, currentUrl).toString();
        currentUrl = await validateSafeExternalUrl(nextRaw);
        continue;
      }
      break;
    }
    if (!res || (res.status >= 300 && res.status < 400)) {
      throw new Error('Too many redirects while downloading claim file');
    }
    if (!res.ok) {
      throw new Error(`Remote file returned HTTP ${res.status}`);
    }
    const maxBytes = 15 * 1024 * 1024;
    const contentLen = Number(res.headers.get('content-length') || '0');
    if (contentLen > maxBytes) {
      throw new Error('Remote file exceeds 15MB limit');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) {
      throw new Error('Downloaded file exceeds 15MB limit');
    }
    const urlPathName = path.basename(currentUrl.pathname) || `doc_${crypto.randomUUID()}.pdf`;
    const cleanName = urlPathName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const ext = path.extname(cleanName).toLowerCase();
    const safeExt = ALLOWED_EXT.has(ext) ? ext : '.pdf';
    const fileId = `${Date.now()}-${crypto.randomUUID()}${safeExt}`;
    fs.mkdirSync(destDir, { recursive: true });
    const storagePath = path.resolve(destDir, fileId);
    if (!storagePath.startsWith(path.resolve(destDir) + path.sep)) {
      throw new Error('Invalid destination path');
    }
    fs.writeFileSync(storagePath, buf);
    return {
      filename: cleanName,
      storagePath,
      mimeType: res.headers.get('content-type')?.split(';')[0] || inferMimeType(cleanName),
      sizeBytes: buf.length,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Public Health Check
// ---------------------------------------------------------------------------
apiRouter.get('/health', (_req: Request, res: Response) => {
  const db = store.get();
  res.json({
    status: 'ok',
    service: 'starr-health-claims-copilot',
    timestamp: new Date().toISOString(),
    claims_count: db.claims.length,
    jobs_queued: db.processing_jobs.filter((j) => j.status === 'queued').length,
    jobs_processing: db.processing_jobs.filter((j) => j.status === 'processing').length,
    ocr_provider_configured: isGeminiConfigured(),
    soap_configured: soapClient.isConfigured(),
    eval_api_enabled: process.env.ENABLE_EVAL_API === 'true',
  });
});

// ---------------------------------------------------------------------------
// EXACT TEST HOOK CONTRACT (no auth when ENABLE_EVAL_API=true)
// ---------------------------------------------------------------------------
const evalClaimSchema = z.object({
  claim_id: z.string().min(1).max(120),
  policy_number: z.string().min(1).max(120),
  files: z.array(z.string().url()).min(1).max(15),
  network: z.boolean().optional(),
});

apiRouter.post('/eval/claims', async (req: Request, res: Response) => {
  if (process.env.ENABLE_EVAL_API !== 'true') {
    res.status(404).json({ error: 'Evaluation API hook is disabled (set ENABLE_EVAL_API=true).' });
    return;
  }

  const parsed = evalClaimSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid evaluation claim payload', details: parsed.error.flatten() });
    return;
  }

  const { claim_id, policy_number, files, network } = parsed.data;
  const db = store.get();
  const now = new Date().toISOString();

  // Validate and download supplied URLs before creating/mutating any claim record.
  const downloadedFiles: Array<Awaited<ReturnType<typeof downloadFileSafely>>> = [];
  const errors: string[] = [];
  for (const fileUrl of files) {
    try {
      const info = await downloadFileSafely(fileUrl, UPLOADS_DIR);
      downloadedFiles.push(info);
    } catch (err: any) {
      errors.push(`${fileUrl}: ${err?.message || 'Download failed'}`);
    }
  }

  if (downloadedFiles.length === 0) {
    store.appendAudit({
      claim_id: null,
      actor: 'eval_hook',
      event_type: 'eval_claim_rejected',
      details: {
        requested_claim_id: claim_id,
        policy_number,
        files_requested: files.length,
        files_downloaded: 0,
        download_errors: errors,
      },
    });
    res.status(400).json({ error: 'All supplied file URLs failed safe download validation', details: errors });
    return;
  }

  let claim = db.claims.find((c) => c.id === claim_id);
  if (!claim) {
    claim = {
      id: claim_id,
      policy_number,
      status: 'queued',
      priority: 'high',
      network: typeof network === 'boolean' ? network : true,
      patient_name: null,
      patient_age: null,
      patient_gender: null,
      patient_dob: null,
      hospital_name: null,
      hospital_reg_no: null,
      admission_date: null,
      discharge_date: null,
      diagnosis: null,
      discharge_summary_text: null,
      is_accident: false,
      total_billed_paise: null,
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
      assignee_name: 'Automated Eval',
      data_source: 'eval_hook',
      fraud_flags: [],
      submitted_at: now,
      processed_at: null,
      updated_at: now,
    };
    db.claims.unshift(claim);
  } else {
    claim.policy_number = policy_number;
    if (typeof network === 'boolean') claim.network = network;
    claim.status = 'queued';
    claim.updated_at = now;
  }

  const downloadedDocs: ClaimDocumentRecord[] = [];
  for (const info of downloadedFiles) {
    const doc: ClaimDocumentRecord = {
      id: crypto.randomUUID(),
      claim_id,
      filename: info.filename,
      storage_path: info.storagePath,
      mime_type: info.mimeType,
      size_bytes: info.sizeBytes,
      sha256_hash: info.sha256,
      bill_number_normalized: null,
      page_count: 1,
      ocr_status: 'pending',
      uploaded_at: now,
    };
    db.claim_documents.push(doc);
    downloadedDocs.push(doc);
  }

  store.appendAudit({
    claim_id,
    actor: 'eval_hook',
    event_type: 'eval_claim_ingested',
    details: {
      policy_number,
      network: claim.network,
      files_requested: files.length,
      files_downloaded: downloadedDocs.length,
      download_errors: errors,
    },
  });

  enqueueClaimJob(claim_id, true);
  store.persist();

  res.status(202).json({
    status_url: `/api/eval/claims/${encodeURIComponent(claim_id)}/status`,
  });
});

apiRouter.get('/eval/claims/:claimId/status', (req: Request, res: Response) => {
  if (process.env.ENABLE_EVAL_API !== 'true') {
    res.status(404).json({ error: 'Evaluation API hook is disabled.' });
    return;
  }

  const db = store.get();
  const claimId = req.params.claimId;
  const claim = db.claims.find((c) => c.id === claimId);
  if (!claim) {
    res.status(404).json({ error: `Claim ${claimId} not found` });
    return;
  }

  const latestJob = db.processing_jobs.find((j) => j.claim_id === claimId);
  const status: 'queued' | 'processing' | 'ready' | 'failed' =
    latestJob?.status ??
    (claim.status === 'ready' || claim.status === 'reviewed' || claim.status === 'submitted'
      ? 'ready'
      : claim.status === 'processing'
        ? 'processing'
        : claim.status === 'failed'
          ? 'failed'
          : 'queued');

  const response: Record<string, unknown> = { status };
  if (status === 'ready') {
    response.result = {
      decision: claim.final_decision ?? claim.automated_decision ?? 'query',
      payable_amount: Math.round(((claim.final_payable_paise ?? claim.automated_payable_paise ?? 0) / 100)),
      claim_type: claim.claim_type ?? 'inpatient',
      fields: {
        patient_name: claim.patient_name ?? '',
        admission_date: claim.admission_date ?? '',
        discharge_date: claim.discharge_date ?? '',
        diagnosis: claim.diagnosis ?? '',
        total_billed: claim.total_billed_paise ? Math.round(claim.total_billed_paise / 100) : 0,
      },
      fraud_flags: claim.fraud_flags ?? [],
    };
  }
  res.json(response);
});

// ---------------------------------------------------------------------------
// Authentication Routes (with first-run admin claim flow)
// ---------------------------------------------------------------------------
apiRouter.get('/auth/status', (_req: Request, res: Response) => {
  res.json({
    configured: isAuthConfigured(),
    needs_setup: !isAuthConfigured(),
  });
});

const bootstrapSchema = z.object({
  email: z.string().email(),
  full_name: z.string().min(2).max(100),
  password: z.string().min(8).max(128),
});

apiRouter.post('/auth/setup', authLimiter, (req: Request, res: Response) => {
  if (isAuthConfigured()) {
    res.status(409).json({ error: 'Initial administrator account has already been configured.' });
    return;
  }
  const parsed = bootstrapSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid email, full name, and password (min 8 characters).' });
    return;
  }

  const db = store.get();
  const user: UserRecord = {
    id: crypto.randomUUID(),
    email: parsed.data.email.toLowerCase(),
    full_name: parsed.data.full_name,
    role: 'admin',
    password_hash: hashPassword(parsed.data.password),
    active: true,
    created_at: new Date().toISOString(),
  };
  db.users.push(user);
  store.appendAudit({
    claim_id: null,
    actor: user.email,
    event_type: 'admin_account_initialized',
    details: { full_name: user.full_name },
  });
  store.persistSync();

  const token = createSessionToken({
    id: user.id,
    email: user.email,
    full_name: user.full_name,
    role: user.role,
  });
  res.status(201).json({
    token,
    user: { id: user.id, email: user.email, full_name: user.full_name, role: user.role },
  });
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

apiRouter.post('/auth/login', authLimiter, (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required.' });
    return;
  }
  const db = store.get();
  const user = db.users.find((u) => u.email === parsed.data.email.toLowerCase() && u.active);
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const token = createSessionToken({
    id: user.id,
    email: user.email,
    full_name: user.full_name,
    role: user.role,
  });
  res.json({
    token,
    user: { id: user.id, email: user.email, full_name: user.full_name, role: user.role },
  });
});

apiRouter.get('/auth/me', authenticateRequest, (req: Request, res: Response) => {
  res.json({ user: req.user });
});

// ---------------------------------------------------------------------------
// All remaining operational routes require authenticated session
// ---------------------------------------------------------------------------
apiRouter.use(authenticateRequest);

// Dashboard KPIs & Charts — 100% computed from persisted data
apiRouter.get('/dashboard/summary', (_req: Request, res: Response) => {
  const db = store.get();
  const claims = db.claims;
  const total = claims.length;
  const queued = claims.filter((c) => c.status === 'queued').length;
  const processing = claims.filter((c) => c.status === 'processing').length;
  const failed = claims.filter((c) => c.status === 'failed').length;
  const readyOrDone = claims.filter((c) => c.status === 'ready' || c.status === 'reviewed' || c.status === 'submitted').length;

  const approved = claims.filter((c) => (c.final_decision ?? c.automated_decision) === 'approve').length;
  const partial = claims.filter((c) => (c.final_decision ?? c.automated_decision) === 'partial').length;
  const rejected = claims.filter((c) => (c.final_decision ?? c.automated_decision) === 'reject').length;
  const query = claims.filter((c) => (c.final_decision ?? c.automated_decision) === 'query').length;
  const manualReview = claims.filter(
    (c) => (c.final_decision ?? c.automated_decision) === 'query' || c.fraud_flags.length > 0 || c.status === 'failed'
  ).length;

  const unresolvedFraudAlerts = db.fraud_signals.filter((s) => !s.resolved).length;
  const soapFailures = db.soap_submissions.filter((s) => s.status === 'failed' || s.status === 'timeout').length;

  const durations = claims
    .filter((c) => c.processed_at && c.submitted_at)
    .map((c) => Math.max(0, (new Date(c.processed_at!).getTime() - new Date(c.submitted_at).getTime()) / 60_000));
  const avgTurnaroundMinutes =
    durations.length > 0 ? Number((durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(1)) : 0;

  const totalBilledInr = Math.round(
    claims.reduce((s, c) => s + (c.total_billed_paise ?? 0), 0) / 100
  );
  const totalPayableInr = Math.round(
    claims.reduce((s, c) => s + (c.final_payable_paise ?? c.automated_payable_paise ?? 0), 0) / 100
  );

  // Volume by diagnosis (real counts from persisted data)
  const diagCounts = new Map<string, { name: string; count: number; billed_inr: number }>();
  for (const c of claims) {
    const key = c.diagnosis || 'Unextracted';
    const cur = diagCounts.get(key) ?? { name: key, count: 0, billed_inr: 0 };
    cur.count += 1;
    cur.billed_inr += Math.round((c.total_billed_paise ?? 0) / 100);
    diagCounts.set(key, cur);
  }

  // Monthly submission series
  const monthCounts = new Map<string, { month: string; claims: number; payable_inr: number }>();
  for (const c of claims) {
    const d = (c.admission_date || c.submitted_at).slice(0, 7);
    const cur = monthCounts.get(d) ?? { month: d, claims: 0, payable_inr: 0 };
    cur.claims += 1;
    cur.payable_inr += Math.round((c.final_payable_paise ?? c.automated_payable_paise ?? 0) / 100);
    monthCounts.set(d, cur);
  }

  const agingBuckets = {
    '0-7d': 0,
    '8-14d': 0,
    '15-30d': 0,
    '30d+': 0,
  };
  const nowMs = Date.now();
  for (const c of claims) {
    const ageDays = Math.max(0, (nowMs - new Date(c.submitted_at).getTime()) / 86_400_000);
    if (ageDays <= 7) agingBuckets['0-7d'] += 1;
    else if (ageDays <= 14) agingBuckets['8-14d'] += 1;
    else if (ageDays <= 30) agingBuckets['15-30d'] += 1;
    else agingBuckets['30d+'] += 1;
  }

  res.json({
    metrics: {
      total_claims: total,
      processed_claims: readyOrDone,
      pending_claims: queued,
      processing_claims: processing,
      failed_claims: failed,
      approved_claims: approved,
      partial_claims: partial,
      rejected_claims: rejected,
      query_claims: query,
      manual_review_claims: manualReview,
      fraud_alerts: unresolvedFraudAlerts,
      avg_turnaround_minutes: avgTurnaroundMinutes,
      processing_success_rate:
        readyOrDone + failed > 0 ? Number(((readyOrDone / (readyOrDone + failed)) * 100).toFixed(1)) : 0,
      soap_failures: soapFailures,
      total_billed_inr: totalBilledInr,
      total_payable_inr: totalPayableInr,
      total_documents: db.claim_documents.length,
    },
    charts: {
      decisions: [
        { name: 'Approve', value: approved, fill: '#166550' },
        { name: 'Partial', value: partial, fill: '#c78a1e' },
        { name: 'Query', value: query, fill: '#b33d35' },
        { name: 'Reject', value: rejected, fill: '#475569' },
        { name: 'Pending', value: Math.max(0, total - approved - partial - query - rejected), fill: '#cbd5e1' },
      ],
      by_diagnosis: Array.from(diagCounts.values()).sort((a, b) => b.count - a.count).slice(0, 7),
      monthly_volume: Array.from(monthCounts.values()).sort((a, b) => a.month.localeCompare(b.month)),
      aging_buckets: Object.entries(agingBuckets).map(([label, count]) => ({ label, count })),
    },
    at_risk_claims: claims
      .filter((c) => c.fraud_flags.length > 0 || c.final_decision === 'query' || c.status === 'failed')
      .slice(0, 6),
    recent_audit: db.audit_events.slice(-8).reverse(),
    capabilities: {
      gemini_configured: isGeminiConfigured(),
      soap_configured: soapClient.isConfigured(),
      eval_api_enabled: process.env.ENABLE_EVAL_API === 'true',
    },
  });
});

// Claims Queue — Search, Filter, Sort, Pagination
apiRouter.get('/claims', (req: Request, res: Response) => {
  const db = store.get();
  const q = String(req.query.q || '').trim().toLowerCase();
  const status = String(req.query.status || '').trim();
  const decision = String(req.query.decision || '').trim();
  const fraud = String(req.query.fraud || '').trim();
  const claimType = String(req.query.claim_type || '').trim();
  const rulesVersion = String(req.query.rules_version || '').trim();
  const sortBy = String(req.query.sort || 'submitted_desc');
  const page = Math.max(1, Number(req.query.page || '1'));
  const pageSize = Math.min(100, Math.max(5, Number(req.query.page_size || '15')));

  let rows = [...db.claims];

  if (q) {
    rows = rows.filter(
      (c) =>
        c.id.toLowerCase().includes(q) ||
        c.policy_number.toLowerCase().includes(q) ||
        (c.patient_name || '').toLowerCase().includes(q) ||
        (c.diagnosis || '').toLowerCase().includes(q)
    );
  }
  if (status) rows = rows.filter((c) => c.status === status);
  if (decision) rows = rows.filter((c) => (c.final_decision ?? c.automated_decision) === decision);
  if (fraud === 'flagged') rows = rows.filter((c) => c.fraud_flags.length > 0);
  else if (fraud && fraud !== 'all') rows = rows.filter((c) => c.fraud_flags.includes(fraud as any));
  if (claimType) rows = rows.filter((c) => c.claim_type === claimType);
  if (rulesVersion) rows = rows.filter((c) => c.rules_version === rulesVersion);

  rows.sort((a, b) => {
    if (sortBy === 'priority') {
      const rank = { high: 0, standard: 1, low: 2 };
      return rank[a.priority] - rank[b.priority];
    }
    if (sortBy === 'submitted_asc') return a.submitted_at.localeCompare(b.submitted_at);
    if (sortBy === 'billed_desc') return (b.total_billed_paise ?? 0) - (a.total_billed_paise ?? 0);
    return b.submitted_at.localeCompare(a.submitted_at);
  });

  const total = rows.length;
  const start = (page - 1) * pageSize;
  const items = rows.slice(start, start + pageSize).map((c) => ({
    ...c,
    document_count: db.claim_documents.filter((d) => d.claim_id === c.id).length,
    unresolved_fraud_count: db.fraud_signals.filter((s) => s.claim_id === c.id && !s.resolved).length,
  }));

  res.json({
    items,
    total,
    page,
    page_size: pageSize,
    total_pages: Math.max(1, Math.ceil(total / pageSize)),
  });
});

// Create Claim with Multi-Document Upload & Async Queueing
apiRouter.post(
  '/claims',
  requireRole('admin', 'officer'),
  upload.array('files', 12),
  (req: Request, res: Response) => {
    const schema = z.object({
      claim_id: z.string().min(2).max(80).optional(),
      policy_number: z.string().min(3).max(80),
      network: z.enum(['true', 'false', 'unknown']).optional(),
      admission_date: z.string().optional(),
      discharge_date: z.string().optional(),
      diagnosis: z.string().optional(),
      patient_name: z.string().optional(),
      total_billed_inr: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid claim creation fields', details: parsed.error.flatten() });
      return;
    }

    const db = store.get();
    const now = new Date().toISOString();
    const claimId =
      parsed.data.claim_id?.trim() ||
      `CLM${String(db.claims.length + 1).padStart(3, '0')}-${Date.now().toString().slice(-4)}`;

    if (db.claims.some((c) => c.id === claimId)) {
      res.status(409).json({ error: `Claim ${claimId} already exists.` });
      return;
    }

    const networkVal =
      parsed.data.network === 'true' ? true : parsed.data.network === 'false' ? false : null;
    const billedNum = parsed.data.total_billed_inr ? Number(parsed.data.total_billed_inr) : null;

    const claim: ClaimRecord = {
      id: claimId,
      policy_number: parsed.data.policy_number.trim(),
      status: 'queued',
      priority: 'standard',
      network: networkVal,
      patient_name: parsed.data.patient_name?.trim() || null,
      patient_age: null,
      patient_gender: null,
      patient_dob: null,
      hospital_name: null,
      hospital_reg_no: null,
      admission_date: parsed.data.admission_date?.trim() || null,
      discharge_date: parsed.data.discharge_date?.trim() || null,
      diagnosis: parsed.data.diagnosis?.trim() || null,
      discharge_summary_text: null,
      is_accident: false,
      total_billed_paise: billedNum && !Number.isNaN(billedNum) ? Math.round(billedNum * 100) : null,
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
      assignee_name: req.user?.full_name || null,
      data_source: 'upload',
      fraud_flags: [],
      submitted_at: now,
      processed_at: null,
      updated_at: now,
    };
    db.claims.unshift(claim);

    const files = (req.files as Express.Multer.File[]) || [];
    for (const f of files) {
      const doc: ClaimDocumentRecord = {
        id: crypto.randomUUID(),
        claim_id: claimId,
        filename: f.originalname,
        storage_path: f.path,
        mime_type: f.mimetype || inferMimeType(f.originalname),
        size_bytes: f.size,
        sha256_hash: computeSha256(f.path),
        bill_number_normalized: null,
        page_count: 1,
        ocr_status: 'pending',
        uploaded_at: now,
      };
      db.claim_documents.push(doc);
    }

    store.appendAudit({
      claim_id: claimId,
      actor: req.user?.email || 'system',
      event_type: 'claim_created',
      details: { policy_number: claim.policy_number, files_uploaded: files.length },
    });

    const job = enqueueClaimJob(claimId);
    store.persist();
    res.status(201).json({ claim, job });
  }
);

// Single Claim Workspace Detail
apiRouter.get('/claims/:claimId', (req: Request, res: Response) => {
  const db = store.get();
  const claimId = req.params.claimId;
  const claim = db.claims.find((c) => c.id === claimId);
  if (!claim) {
    res.status(404).json({ error: `Claim ${claimId} not found` });
    return;
  }

  const documents = db.claim_documents.filter((d) => d.claim_id === claimId).map((d) => ({
    ...d,
    storage_path: undefined, // Never expose server filesystem paths to browser
  }));
  const pages = db.document_pages.filter((p) => p.claim_id === claimId);
  const extracted_fields = db.extracted_fields.filter((f) => f.claim_id === claimId);
  const line_items = db.claim_line_items.filter((li) => li.claim_id === claimId);
  const adjudications = db.adjudications
    .filter((a) => a.claim_id === claimId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const fraud_signals = db.fraud_signals.filter((s) => s.claim_id === claimId);
  const jobs = db.processing_jobs.filter((j) => j.claim_id === claimId);
  const officer_actions = db.officer_actions
    .filter((a) => a.claim_id === claimId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const audit_events = db.audit_events
    .filter((e) => e.claim_id === claimId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const soap_submissions = db.soap_submissions
    .filter((s) => s.claim_id === claimId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const policy = db.policies.find((p) => p.policy_number === claim.policy_number) ?? null;

  res.json({
    claim,
    policy,
    documents,
    pages,
    extracted_fields,
    line_items,
    adjudications,
    latest_adjudication: adjudications[0] ?? null,
    fraud_signals,
    jobs,
    officer_actions,
    audit_events,
    soap_submissions,
  });
});

// Upload additional documents to an existing claim
apiRouter.post(
  '/claims/:claimId/documents',
  requireRole('admin', 'officer'),
  upload.array('files', 10),
  (req: Request, res: Response) => {
    const db = store.get();
    const claimId = req.params.claimId;
    const claim = db.claims.find((c) => c.id === claimId);
    if (!claim) {
      res.status(404).json({ error: `Claim ${claimId} not found` });
      return;
    }
    const files = (req.files as Express.Multer.File[]) || [];
    const now = new Date().toISOString();
    const created: ClaimDocumentRecord[] = [];
    for (const f of files) {
      const doc: ClaimDocumentRecord = {
        id: crypto.randomUUID(),
        claim_id: claimId,
        filename: f.originalname,
        storage_path: f.path,
        mime_type: f.mimetype || inferMimeType(f.originalname),
        size_bytes: f.size,
        sha256_hash: computeSha256(f.path),
        bill_number_normalized: null,
        page_count: 1,
        ocr_status: 'pending',
        uploaded_at: now,
      };
      db.claim_documents.push(doc);
      created.push(doc);
    }
    store.appendAudit({
      claim_id: claimId,
      actor: req.user?.email || 'officer',
      event_type: 'files_uploaded',
      details: { filenames: created.map((d) => d.filename) },
    });
    store.persist();
    res.status(201).json({ documents: created.map((d) => ({ ...d, storage_path: undefined })) });
  }
);

// Secure Private Document Streaming (with strict path confinement)
apiRouter.get('/documents/:docId/content', (req: Request, res: Response) => {
  const db = store.get();
  const doc = db.claim_documents.find((d) => d.id === req.params.docId);
  if (!doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  const safePath = resolveSafeDocumentPath(doc.storage_path);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Document file is unavailable in private storage.' });
    return;
  }
  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${doc.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(safePath).pipe(res);
});

// Trigger async pipeline processing / reprocessing
apiRouter.post('/claims/:claimId/process', requireRole('admin', 'officer'), (req: Request, res: Response) => {
  const db = store.get();
  const claim = db.claims.find((c) => c.id === req.params.claimId);
  if (!claim) {
    res.status(404).json({ error: 'Claim not found' });
    return;
  }
  const job = enqueueClaimJob(claim.id, true);
  res.status(202).json({ job });
});

// Re-run deterministic adjudication using current claim fields/line items (preserves prior snapshot)
apiRouter.post('/claims/:claimId/adjudicate', requireRole('admin', 'officer'), (req: Request, res: Response) => {
  const db = store.get();
  const claim = db.claims.find((c) => c.id === req.params.claimId);
  if (!claim) {
    res.status(404).json({ error: 'Claim not found' });
    return;
  }
  const policy = db.policies.find((p) => p.policy_number === claim.policy_number) ?? null;
  const claimDocs = db.claim_documents.filter((d) => d.claim_id === claim.id);
  const lineItems = db.claim_line_items.filter((li) => li.claim_id === claim.id);

  const freshSignals = runFraudChecks({
    claim,
    policy,
    claimDocuments: claimDocs,
    allDocuments: db.claim_documents,
    allClaims: db.claims,
    lineItems,
    totalMismatchToleranceInr: db.settings.total_mismatch_tolerance_inr,
  });

  const resolvedHistory = db.fraud_signals.filter((s) => s.claim_id === claim.id && s.resolved);
  db.fraud_signals = db.fraud_signals.filter((s) => s.claim_id !== claim.id);
  db.fraud_signals.push(...resolvedHistory, ...freshSignals);
  claim.fraud_flags = Array.from(new Set(freshSignals.map((s) => s.flag_type)));

  const adj = adjudicateClaim({
    claim,
    policy,
    lineItems,
    fraudSignals: freshSignals,
  });
  db.adjudications.push(adj);

  claim.rules_version = adj.rules_version;
  claim.claim_type = adj.claim_type;
  claim.automated_decision = adj.decision;
  claim.automated_payable_paise = adj.final_payable_paise;
  claim.final_decision = adj.decision;
  claim.final_payable_paise = adj.final_payable_paise;
  claim.status = 'ready';
  claim.processed_at = new Date().toISOString();
  claim.updated_at = new Date().toISOString();

  store.appendAudit({
    claim_id: claim.id,
    actor: req.user?.email || 'officer',
    event_type: 'rules_executed',
    details: {
      rules_version: adj.rules_version,
      claim_type: adj.claim_type,
      decision: adj.decision,
      payable_inr: adj.final_payable_paise / 100,
    },
  });
  store.persist();
  res.json({ adjudication: adj, fraud_signals: freshSignals });
});

// Officer Correction (preserves original extracted value) & Network Status toggle
const patchClaimSchema = z.object({
  patient_name: z.string().nullable().optional(),
  patient_age: z.number().int().min(0).max(120).nullable().optional(),
  hospital_name: z.string().nullable().optional(),
  admission_date: z.string().nullable().optional(),
  discharge_date: z.string().nullable().optional(),
  diagnosis: z.string().nullable().optional(),
  discharge_summary_text: z.string().nullable().optional(),
  total_billed_inr: z.number().min(0).nullable().optional(),
  network: z.boolean().nullable().optional(),
  is_accident: z.boolean().optional(),
  room_days: z.number().min(0).nullable().optional(),
  reason: z.string().min(3, 'A reason is required for officer corrections.'),
});

apiRouter.patch('/claims/:claimId/fields', requireRole('admin', 'officer'), (req: Request, res: Response) => {
  const parsed = patchClaimSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid correction payload', details: parsed.error.flatten() });
    return;
  }
  const db = store.get();
  const claim = db.claims.find((c) => c.id === req.params.claimId);
  if (!claim) {
    res.status(404).json({ error: 'Claim not found' });
    return;
  }

  const d = parsed.data;
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  const track = (key: string, before: unknown, after: unknown) => {
    if (before !== after) changes[key] = { before, after };
  };

  if (d.patient_name !== undefined) { track('patient_name', claim.patient_name, d.patient_name); claim.patient_name = d.patient_name; }
  if (d.patient_age !== undefined) { track('patient_age', claim.patient_age, d.patient_age); claim.patient_age = d.patient_age; }
  if (d.hospital_name !== undefined) { track('hospital_name', claim.hospital_name, d.hospital_name); claim.hospital_name = d.hospital_name; }
  if (d.admission_date !== undefined) { track('admission_date', claim.admission_date, d.admission_date); claim.admission_date = d.admission_date; }
  if (d.discharge_date !== undefined) { track('discharge_date', claim.discharge_date, d.discharge_date); claim.discharge_date = d.discharge_date; }
  if (d.diagnosis !== undefined) { track('diagnosis', claim.diagnosis, d.diagnosis); claim.diagnosis = d.diagnosis; }
  if (d.discharge_summary_text !== undefined) {
    track('discharge_summary_text', claim.discharge_summary_text, d.discharge_summary_text);
    claim.discharge_summary_text = d.discharge_summary_text;
  }
  if (d.total_billed_inr !== undefined) {
    const paise = d.total_billed_inr === null ? null : Math.round(d.total_billed_inr * 100);
    track('total_billed_paise', claim.total_billed_paise, paise);
    claim.total_billed_paise = paise;
  }
  if (d.network !== undefined) { track('network', claim.network, d.network); claim.network = d.network; }
  if (d.is_accident !== undefined) { track('is_accident', claim.is_accident, d.is_accident); claim.is_accident = d.is_accident; }
  if (d.room_days !== undefined) { track('room_days', claim.room_days, d.room_days); claim.room_days = d.room_days; }
  claim.updated_at = new Date().toISOString();

  // Record in extracted_fields preserving original_value
  for (const [k, diff] of Object.entries(changes)) {
    const f = db.extracted_fields.find((ef) => ef.claim_id === claim.id && ef.field_key === k);
    if (f) {
      f.current_value = diff.after === null ? null : String(diff.after);
      f.corrected_by = req.user?.email || 'officer';
      f.correction_reason = d.reason;
      f.uncertain = false;
      f.updated_at = claim.updated_at;
    } else {
      db.extracted_fields.push({
        id: crypto.randomUUID(),
        claim_id: claim.id,
        field_key: k,
        label: k.replace(/_/g, ' '),
        original_value: diff.before === null ? null : String(diff.before),
        current_value: diff.after === null ? null : String(diff.after),
        source_document_id: null,
        source_filename: 'officer_correction',
        source_page: null,
        confidence: 1,
        uncertain: false,
        corrected_by: req.user?.email || 'officer',
        correction_reason: d.reason,
        updated_at: claim.updated_at,
      });
    }
  }

  db.officer_actions.push({
    id: crypto.randomUUID(),
    claim_id: claim.id,
    actor_id: req.user!.id,
    actor_name: req.user!.full_name,
    action_type: d.network !== undefined && Object.keys(changes).length === 1 ? 'network_override' : 'field_correction',
    old_decision: claim.final_decision,
    new_decision: claim.final_decision,
    old_payable_paise: claim.final_payable_paise,
    new_payable_paise: claim.final_payable_paise,
    reason: d.reason,
    created_at: claim.updated_at,
  });

  store.appendAudit({
    claim_id: claim.id,
    actor: req.user!.email,
    event_type: 'officer_correction',
    details: { changes, reason: d.reason },
  });
  store.persist();
  res.json({ claim, changes });
});

// Add Line Item manually for adjudication
const addLineItemSchema = z.object({
  description: z.string().min(1).max(200),
  category: z.enum([
    'room_rent', 'icu', 'nursing', 'doctor', 'surgeon', 'anaesthetist',
    'ot', 'pharmacy', 'implants', 'consumables', 'diagnostics', 'non_payable', 'other',
  ]),
  quantity: z.number().positive().optional(),
  total_inr: z.number().min(0),
});

apiRouter.post('/claims/:claimId/line-items', requireRole('admin', 'officer'), (req: Request, res: Response) => {
  const parsed = addLineItemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid line item', details: parsed.error.flatten() });
    return;
  }
  const db = store.get();
  const claim = db.claims.find((c) => c.id === req.params.claimId);
  if (!claim) {
    res.status(404).json({ error: 'Claim not found' });
    return;
  }
  const item = {
    id: crypto.randomUUID(),
    claim_id: claim.id,
    description: parsed.data.description,
    category: parsed.data.category,
    quantity: parsed.data.quantity ?? 1,
    unit_price_paise: parsed.data.quantity
      ? Math.round((parsed.data.total_inr * 100) / parsed.data.quantity)
      : null,
    total_paise: Math.round(parsed.data.total_inr * 100),
    source_document_id: null,
    source_filename: 'officer_entry',
    source_page: null,
    confidence: 1,
  };
  db.claim_line_items.push(item);
  store.appendAudit({
    claim_id: claim.id,
    actor: req.user!.email,
    event_type: 'line_item_added',
    details: { description: item.description, category: item.category, total_inr: parsed.data.total_inr },
  });
  store.persist();
  res.status(201).json({ item });
});

// Officer Decision / Override (mandatory reason on overrides)
const decisionSchema = z.object({
  decision: z.enum(['approve', 'partial', 'reject', 'query']),
  payable_amount_inr: z.number().min(0).optional(),
  reason: z.string().min(5, 'Please provide a reason (at least 5 characters).'),
  is_override: z.boolean().optional(),
});

apiRouter.post('/claims/:claimId/decision', requireRole('admin', 'officer'), (req: Request, res: Response) => {
  const parsed = decisionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid decision payload', details: parsed.error.flatten() });
    return;
  }
  const db = store.get();
  const claim = db.claims.find((c) => c.id === req.params.claimId);
  if (!claim) {
    res.status(404).json({ error: 'Claim not found' });
    return;
  }

  const oldDecision = claim.final_decision ?? claim.automated_decision;
  const oldPayable = claim.final_payable_paise ?? claim.automated_payable_paise;
  const newDecision: Decision = parsed.data.decision;
  const newPayable =
    parsed.data.payable_amount_inr !== undefined
      ? Math.round(parsed.data.payable_amount_inr * 100)
      : newDecision === 'reject'
        ? 0
        : oldPayable;

  const isOverride = Boolean(parsed.data.is_override || (oldDecision && oldDecision !== newDecision));
  const now = new Date().toISOString();

  claim.final_decision = newDecision;
  claim.final_payable_paise = newPayable;
  claim.status = 'reviewed';
  claim.updated_at = now;

  const action = {
    id: crypto.randomUUID(),
    claim_id: claim.id,
    actor_id: req.user!.id,
    actor_name: req.user!.full_name,
    action_type: isOverride ? ('override' as const) : newDecision,
    old_decision: oldDecision,
    new_decision: newDecision,
    old_payable_paise: oldPayable,
    new_payable_paise: newPayable,
    reason: parsed.data.reason,
    created_at: now,
  };
  db.officer_actions.push(action);

  store.appendAudit({
    claim_id: claim.id,
    actor: req.user!.email,
    event_type: isOverride ? 'officer_override' : 'officer_decision',
    details: {
      officer_id: req.user!.id,
      old_decision: oldDecision,
      new_decision: newDecision,
      old_payable_inr: oldPayable !== null ? oldPayable / 100 : null,
      new_payable_inr: newPayable !== null ? newPayable / 100 : null,
      reason: parsed.data.reason,
    },
  });
  store.persist();
  res.json({ claim, action });
});

// Fraud Centre & Signal Resolution
apiRouter.get('/fraud/signals', (req: Request, res: Response) => {
  const db = store.get();
  const flagType = String(req.query.flag_type || '');
  const showResolved = req.query.resolved === 'true';
  let signals = db.fraud_signals.filter((s) => (showResolved ? true : !s.resolved));
  if (flagType) signals = signals.filter((s) => s.flag_type === flagType);
  res.json({ items: signals });
});

apiRouter.post('/fraud/signals/:signalId/resolve', requireRole('admin', 'officer'), (req: Request, res: Response) => {
  const db = store.get();
  const sig = db.fraud_signals.find((s) => s.id === req.params.signalId);
  if (!sig) {
    res.status(404).json({ error: 'Fraud signal not found' });
    return;
  }
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 4) {
    res.status(400).json({ error: 'A resolution reason is required.' });
    return;
  }
  sig.resolved = true;
  sig.resolved_by = req.user!.email;
  store.appendAudit({
    claim_id: sig.claim_id,
    actor: req.user!.email,
    event_type: 'fraud_signal_resolved',
    details: { signal_id: sig.id, flag_type: sig.flag_type, reason },
  });
  store.persist();
  res.json({ signal: sig });
});

// Jobs Queue
apiRouter.get('/jobs', (_req: Request, res: Response) => {
  const db = store.get();
  res.json({ items: db.processing_jobs.slice(0, 100) });
});

// Policy Library & Verbatim Clause Search / Explanation
apiRouter.get('/policies', (req: Request, res: Response) => {
  const db = store.get();
  const q = String(req.query.q || '');
  const plan = String(req.query.plan || '').toUpperCase() as PlanCode | '';
  const clauses = retrieveClauses(
    db.policy_clauses,
    q,
    plan === 'SMART' || plan === 'FAMILY' || plan === 'SENIOR' ? plan : undefined
  );
  res.json({
    documents: POLICY_DOCUMENTS,
    clauses,
    fetched_policies: db.policies,
  });
});

apiRouter.post('/policies/explain', async (req: Request, res: Response) => {
  const schema = z.object({
    question: z.string().min(3).max(500),
    plan_code: z.enum(['SMART', 'FAMILY', 'SENIOR']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid question.' });
    return;
  }
  const db = store.get();
  const matched = retrieveClauses(db.policy_clauses, parsed.data.question, parsed.data.plan_code);
  const result = await explainPolicyClauses({
    question: parsed.data.question,
    matchedClauses: matched,
  });
  res.json(result);
});

// Real SOAP Core System Integration (M6)
apiRouter.get('/soap/status', (_req: Request, res: Response) => {
  const db = store.get();
  res.json({
    connection: soapClient.getSessionMeta(),
    submissions: db.soap_submissions.slice(0, 50),
  });
});

apiRouter.post('/soap/login-test', requireRole('admin', 'officer'), async (req: Request, res: Response) => {
  try {
    const result = await soapClient.login(true);
    store.appendAudit({
      claim_id: null,
      actor: req.user!.email,
      event_type: 'soap_login_succeeded',
      details: { expires_in_seconds: result.expiresInSeconds },
    });
    res.json({
      success: true,
      expires_in_seconds: result.expiresInSeconds,
      session: soapClient.getSessionMeta(),
    });
  } catch (err: any) {
    store.appendAudit({
      claim_id: null,
      actor: req.user!.email,
      event_type: 'soap_login_failed',
      details: { code: err?.code, error: err?.message },
    });
    res.status(502).json({
      success: false,
      code: err?.code || 'SOAP_ERROR',
      error: err?.message || 'Unable to connect to SOAP core system.',
    });
  }
});

apiRouter.post('/soap/policy/:policyNumber', requireRole('admin', 'officer'), async (req: Request, res: Response) => {
  try {
    const { policy, rawXml } = await soapClient.getPolicy(req.params.policyNumber);
    const db = store.get();
    const idx = db.policies.findIndex((p) => p.policy_number === policy.policy_number);
    if (idx >= 0) db.policies[idx] = policy;
    else db.policies.push(policy);

    store.appendAudit({
      claim_id: null,
      actor: req.user!.email,
      event_type: 'soap_get_policy_succeeded',
      details: { policy_number: policy.policy_number, plan_code: policy.plan_code },
    });
    store.persist();
    res.json({ policy, raw_xml_preview: rawXml.slice(0, 1200) });
  } catch (err: any) {
    res.status(502).json({
      code: err?.code || 'SOAP_ERROR',
      error: err?.message || 'GetPolicy call failed.',
    });
  }
});

apiRouter.post('/claims/:claimId/soap-submit', requireRole('admin', 'officer'), async (req: Request, res: Response) => {
  const db = store.get();
  const claim = db.claims.find((c) => c.id === req.params.claimId);
  if (!claim) {
    res.status(404).json({ error: 'Claim not found' });
    return;
  }

  const decision = claim.final_decision ?? claim.automated_decision;
  if (!decision) {
    res.status(400).json({ error: 'Claim has no decision ready to submit.' });
    return;
  }
  const payableInr = Math.round((claim.final_payable_paise ?? claim.automated_payable_paise ?? 0) / 100);
  const remarks = String(req.body?.remarks || `Adjudicated via Starr Claims Copilot (${claim.rules_version || 'v1'})`).slice(0, 240);

  // Idempotency: Reuse existing RequestId if there's already an unconfirmed/timeout attempt for this exact decision
  let submission = db.soap_submissions.find(
    (s) =>
      s.claim_id === claim.id &&
      s.operation === 'SubmitClaimDecision' &&
      s.decision === decision &&
      s.payable_amount_inr === payableInr &&
      (s.status === 'timeout' || s.status === 'pending' || s.status === 'failed')
  );

  const now = new Date().toISOString();
  if (!submission) {
    submission = {
      id: crypto.randomUUID(),
      claim_id: claim.id,
      request_id: crypto.randomUUID(),
      operation: 'SubmitClaimDecision',
      decision,
      payable_amount_inr: payableInr,
      remarks,
      status: 'pending',
      reference_number: null,
      response_xml_snippet: null,
      error_code: null,
      error_message: null,
      attempt_count: 1,
      created_at: now,
      updated_at: now,
    };
    db.soap_submissions.unshift(submission);
  } else {
    submission.attempt_count += 1;
    submission.status = 'pending';
    submission.updated_at = now;
  }

  store.appendAudit({
    claim_id: claim.id,
    actor: req.user!.email,
    event_type: 'soap_submission_requested',
    details: { request_id: submission.request_id, decision, payable_inr: payableInr, attempt: submission.attempt_count },
  });

  try {
    const resp = await soapClient.submitClaimDecision({
      claimId: claim.id,
      decision,
      payableAmountInr: payableInr,
      remarks,
      requestId: submission.request_id,
    });
    submission.status = 'confirmed';
    submission.reference_number = resp.referenceNumber;
    submission.response_xml_snippet = resp.rawXml.slice(0, 1200);
    submission.error_code = null;
    submission.error_message = null;
    submission.updated_at = new Date().toISOString();
    claim.status = 'submitted';
    claim.updated_at = submission.updated_at;

    store.appendAudit({
      claim_id: claim.id,
      actor: 'integration:soap',
      event_type: 'soap_submission_confirmed',
      details: { request_id: submission.request_id, reference_number: resp.referenceNumber, status: resp.status },
    });
    store.persist();
    res.json({ submission, claim });
  } catch (err: any) {
    const isTimeout = err?.code === 'TIMEOUT';
    submission.status = isTimeout ? 'timeout' : 'failed';
    submission.error_code = err?.code || 'SOAP_ERROR';
    submission.error_message = err?.message || 'Submission failed';
    submission.updated_at = new Date().toISOString();

    store.appendAudit({
      claim_id: claim.id,
      actor: 'integration:soap',
      event_type: 'soap_submission_failed',
      details: { request_id: submission.request_id, code: submission.error_code, error: submission.error_message },
    });
    store.persist();
    res.status(502).json({
      error: submission.error_message,
      code: submission.error_code,
      submission,
    });
  }
});

apiRouter.post('/claims/:claimId/soap-reconcile', requireRole('admin', 'officer'), async (req: Request, res: Response) => {
  try {
    const status = await soapClient.getClaimStatus(req.params.claimId);
    store.appendAudit({
      claim_id: req.params.claimId,
      actor: req.user!.email,
      event_type: 'soap_reconciliation',
      details: {
        status: status.status,
        reference_number: status.referenceNumber,
        payable_amount_inr: status.payableAmountInr,
      },
    });
    res.json(status);
  } catch (err: any) {
    res.status(502).json({
      code: err?.code || 'SOAP_ERROR',
      error: err?.message || 'Reconciliation call failed.',
    });
  }
});

// Audit Trail (read-only, append-only)
apiRouter.get('/audit', (req: Request, res: Response) => {
  const db = store.get();
  const claimId = String(req.query.claim_id || '').trim();
  const eventType = String(req.query.event_type || '').trim();
  let rows = [...db.audit_events].reverse();
  if (claimId) rows = rows.filter((e) => e.claim_id === claimId);
  if (eventType) rows = rows.filter((e) => e.event_type === eventType);
  res.json({ items: rows.slice(0, 200), total: rows.length });
});

// Evaluation Centre (G1)
apiRouter.get('/evals/runs', (_req: Request, res: Response) => {
  const db = store.get();
  res.json({ items: db.evaluation_runs });
});

apiRouter.post('/evals/runs', requireRole('admin', 'officer'), (req: Request, res: Response) => {
  const schema = z.object({
    name: z.string().min(3).max(120).default('Ad-hoc Evaluation Run'),
    mode: z.enum(['v1', 'v2', 'auto']).default('auto'),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid evaluation run parameters' });
    return;
  }
  const run = runEvaluationSuite(parsed.data);
  store.appendAudit({
    claim_id: null,
    actor: req.user!.email,
    event_type: 'evaluation_run_completed',
    details: { run_id: run.id, mode: parsed.data.mode, decision_accuracy: run.decision_accuracy, mae: run.mean_absolute_error_inr },
  });
  res.status(201).json({ run });
});

// System Settings (never exposes secrets!)
apiRouter.get('/settings', (_req: Request, res: Response) => {
  const db = store.get();
  res.json({
    settings: db.settings,
    runtime: {
      gemini_configured: isGeminiConfigured(),
      soap_configured: soapClient.isConfigured(),
      eval_api_enabled: process.env.ENABLE_EVAL_API === 'true',
      storage_mode: process.env.DATABASE_URL ? 'postgresql_configured' : 'local_transactional_store',
    },
  });
});

apiRouter.patch('/settings', requireRole('admin'), (req: Request, res: Response) => {
  const schema = z.object({
    total_mismatch_tolerance_inr: z.number().min(0).max(50000).optional(),
    ocr_provider: z.enum(['gemini', 'disabled']).optional(),
    llm_provider: z.enum(['gemini', 'disabled']).optional(),
    default_rules_mode: z.enum(['auto_by_admission_date', 'v1', 'v2']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid settings payload' });
    return;
  }
  const db = store.get();
  db.settings = { ...db.settings, ...parsed.data };
  store.appendAudit({
    claim_id: null,
    actor: req.user!.email,
    event_type: 'settings_updated',
    details: parsed.data as Record<string, unknown>,
  });
  store.persist();
  res.json({ settings: db.settings });
});
