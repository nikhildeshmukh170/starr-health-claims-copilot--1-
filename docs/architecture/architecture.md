# Starr Health Claims Copilot — Architecture (M1)

## 1. Business Problem
Starr Health processes ~40,000 health insurance claims per month across scanned PDFs, handwritten prescriptions, mobile photographs, duplicate invoices, and a legacy SOAP 1.1 core policy/claims system (`https://d1zpa9eaxy19y4.cloudfront.net/core`). Manual adjudication causes slow turnaround times, inconsistent policy clause application, missed duplicate bills, and integration failures when sessions expire or the core returns `SYSTEM_BUSY`.

## 2. High-Level Architecture

```
Browser (React + TS + Vite + TanStack Query + Recharts)
        │  REST / JSON (Bearer session token in memory)
        ▼
Node.js + Express API Server (server/index.ts)
  ├── Auth & RBAC Middleware (scrypt + HMAC session tokens)
  ├── Evaluation Hook (POST /api/eval/claims, gated by ENABLE_EVAL_API=true, SSRF guard)
  ├── Private Document Storage Streamer (path-confinement verified)
  ├── Persistent Job Queue (server/jobs/queue.ts) ──► Standalone Worker (server/workers/worker.ts)
  │     ├── Multi-Doc Ingestion Pipeline (server/ingestion/pipeline.ts)
  │     ├── Configurable OCR / LLM Provider (server/providers/gemini.ts via @google/genai)
  │     ├── Deterministic Fraud & Quality Engine (server/fraud/engine.ts)
  │     ├── Deterministic Rules Engine (server/rules/*.ts — integer paise, zero LLM math)
  │     └── Policy Corpus & Verbatim Citations (server/policy/library.ts)
  ├── Legacy SOAP 1.1 Adapter (server/integrations/soap/client.ts)
  └── Append-Only Audit Logger (server/store.ts)
```

## 3. LLM vs Deterministic Rules Boundaries
- **AI / LLM is strictly scoped to:**
  1. Document page classification (`bill`, `discharge`, `prescription`, `ID`, `other`).
  2. Structured field & line-item extraction with confidence scores and graceful manual-review fallback.
  3. Natural-language explanation of *already retrieved verbatim* policy clauses.
- **Deterministic TypeScript code handles ALL:**
  1. Admission-date policy version routing (`v1` before `2027-01-01`, `v2` on/after `2027-01-01`).
  2. Day-care classification (`day care` / `day-care` text OR same-day admission & discharge in `v2`).
  3. Waiting periods (clauses `3.1`, `3.2`), non-payables (`5.1`), room-rent limits & proportionate deductions (`4.1`, `4.2`), cataract sub-limits (`4.3`), and co-pay calculations (`6.1` + M7 non-network +15%, capped at 30%).
  4. Integer-paise arithmetic and final payable amounts.
  5. Cross-claim duplicate hash/metadata detection, impossible dates, total mismatch, and identity mismatch.

## 4. Database Design
Full production PostgreSQL DDL lives in `server/database/migrations/001_initial_schema.sql` covering all 18 required tables: `users`, `claims`, `claim_documents`, `document_pages`, `extracted_fields`, `claim_line_items`, `policies`, `policy_clauses`, `policy_rule_versions`, `adjudications`, `adjudication_line_items`, `fraud_signals`, `processing_jobs`, `officer_actions`, `audit_events`, `soap_submissions`, `evaluation_runs`, and `evaluation_cases`.
In local/preview runtime without a hosted PostgreSQL URL, the server operates against a transactional atomic JSON store (`storage/db.json`) keeping full schema parity.

## 5. Security & India Data Residency
- Server-side secrets only (`GEMINI_API_KEY`, `SOAP_USERNAME`, `SOAP_PASSWORD`, `AUTH_SECRET`).
- Strict `path.resolve` + `path.sep` confinement on private document streaming.
- SSRF defense on `POST /api/eval/claims`: HTTP/HTTPS only, DNS resolution blocking loopback, RFC1918 private networks, and link-local/metadata IPs, 15 MB download cap.
- Append-only audit events for every ingestion, rule run, officer correction, override, fraud resolution, and SOAP call.
- **India Data Residency**: Production deployments MUST pin PostgreSQL/Supabase, encrypted object storage, backups, and compute to an India region (`ap-south-1` Mumbai). Do NOT send patient documents to external cloud AI providers without explicit client approval; set `OCR_PROVIDER=disabled` to route to on-prem OCR or manual officer review. Never assume residency is satisfied solely by frontend hosting location.

## 6. Failure Handling & Scaling
- Jobs persist checkpoints and retry transient failures with exponential backoff up to `max_attempts`, routing exhausted jobs to `dead_letter` (`failed`).
- SOAP calls cache tokens, automatically re-login on `SESSION_EXPIRED`, retry `SYSTEM_BUSY` with exponential backoff, enforce timeouts, and ALWAYS reuse the same `RequestId` for the same logical decision.
- Scale horizontally by deploying `npm run worker` as independent worker replicas backed by PostgreSQL `SELECT ... FOR UPDATE SKIP LOCKED`.
