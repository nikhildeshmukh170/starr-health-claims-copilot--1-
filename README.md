# Starr Health Claims Copilot

Enterprise health insurance claims adjudication platform for **Starr Health**, built to process high-volume scanned PDFs, photographs, handwritten notes, and legacy SOAP 1.1 core integrations with **deterministic integer-paise financial math**, **multi-document provenance**, **fraud detection**, **human-in-the-loop review**, and **effective-date policy versioning (M7)**.

> **Core Engineering Rule:** The LLM never calculates payable amounts. All financial deductions, sub-limits, room-rent proportions, and co-pays execute in deterministic, unit-tested TypeScript arithmetic using integer paise.

---

## Table of Contents

- [Core Principles](#core-principles)
- [System Architecture](#system-architecture)
- [Claim Processing Pipeline](#claim-processing-pipeline)
- [LLM vs. Deterministic Rules Boundary](#llm-vs-deterministic-rules-boundary)
- [Adjudication & M7 Policy Versioning Rules](#adjudication--m7-policy-versioning-rules)
- [Legacy SOAP 1.1 Integration](#legacy-soap-11-integration)
- [API & Automated Evaluation Hook](#api--automated-evaluation-hook)
- [Database Schema & Persistence](#database-schema--persistence)
- [Security, Privacy & India Data Residency](#security-privacy--india-data-residency)
- [Project Structure](#project-structure)
- [Quickstart & Commands](#quickstart--commands)
- [Environment Variables](#environment-variables)
- [Measured Test & Evaluation Results](#measured-test--evaluation-results)
- [Honest Production Readiness & Known Blockers](#honest-production-readiness--known-blockers)
- [Documentation Index](#documentation-index)

---

## Core Principles

1. **Zero LLM Math** — Every rupee/paise calculation is deterministic, reproducible, and covered by unit tests.
2. **Full Field Provenance** — Every extracted field and line item links to its source document and page.
3. **Never Invent Missing Data** — Low-confidence or missing fields are flagged for officer review rather than fabricated.
4. **Safety Gate on Auto-Approval** — Claims with unresolved fraud signals or extraction issues cannot be auto-approved.
5. **Immutable Historical Decisions** — Reprocessing preserves finalized `reviewed` and `submitted` claims and historical rule-version snapshots.
6. **Audited Human Overrides** — Every manual correction, fraud resolution, and decision override requires a written reason and appends to an immutable audit trail.
7. **Server-Side Secrets & Private Documents** — API keys and SOAP credentials remain server-side; documents stream through path-confined authenticated endpoints.
8. **Truthful External Submission State** — SOAP submissions are never marked succeeded without receiving explicit core-system confirmation.

---

## System Architecture

```mermaid
flowchart TB
    subgraph Client["Frontend SPA (React 19 + TS + Vite + Tailwind + TanStack Query + Recharts)"]
        UI["Operations Console (12 Pages)<br/>Queue · Workspace · Adjudication · Fraud · Policies · SOAP · Evals · Audit"]
    end

    subgraph API["Node.js + Express API Server (server.ts)"]
        AUTH["Auth & RBAC<br/>scrypt + HMAC Bearer"]
        ROUTES["REST API Routes<br/>Zod Validation · Rate Limit"]
        EVALHOOK["Eval Hook<br/>POST /api/eval/claims<br/>ENABLE_EVAL_API=true + SSRF Guard"]
        STREAM["Private Doc Streamer<br/>path.resolve confinement"]
    end

    subgraph Async["Asynchronous Processing Layer"]
        QUEUE["Persistent Job Queue<br/>server/jobs/queue.ts<br/>Checkpoints · Retry · Dead-Letter"]
        WORKER["Standalone / In-Process Worker<br/>server/workers/worker.ts"]
        PIPE["Ingestion Pipeline<br/>server/ingestion/pipeline.ts"]
    end

    subgraph Domain["Domain Engines (Zero LLM Math)"]
        OCR["OCR / LLM Adapter<br/>server/providers/gemini.ts<br/>(@google/genai · fallback ready)"]
        FRAUD["Fraud & Quality Engine<br/>server/fraud/engine.ts"]
        RULES["Deterministic Rules Engine<br/>server/rules/*.ts<br/>Integer Paise · v1 / v2"]
        POLICY["Policy Library<br/>server/policy/library.ts<br/>Verbatim PDF Clauses"]
    end

    subgraph Integrations["External Systems & Persistence"]
        SOAP["SOAP 1.1 Core Client<br/>server/integrations/soap/client.ts<br/>Session Cache · Backoff · Idempotency"]
        CORE["Starr Core SOAP/XML Service<br/>Login · GetPolicy · Submit · Status"]
        DB["Database Layer<br/>Dev: storage/db.json (atomic)<br/>Prod DDL: PostgreSQL / Supabase (18 tables)"]
        STORE["Private File Storage<br/>storage/uploads/"]
        AUDIT["Append-Only Audit Log"]
    end

    UI -->|"REST / JSON (Bearer)"| AUTH --> ROUTES
    ROUTES --> STREAM --> STORE
    ROUTES --> EVALHOOK --> QUEUE
    ROUTES --> QUEUE
    QUEUE --> WORKER --> PIPE
    PIPE --> OCR
    PIPE --> SOAP --> CORE
    PIPE --> FRAUD
    PIPE --> RULES
    RULES --> POLICY
    PIPE --> DB
    ROUTES --> AUDIT --> DB
    WORKER --> AUDIT
```

### Runtime Architecture Notes
- **Frontend (`src/`)**: Modular React 19 SPA with React Router, TanStack Query, Lucide icons, and Recharts. No long-running OCR or SOAP logic runs in the browser.
- **API & Worker Split**: `server.ts` serves REST APIs, private document streams, and compiled frontend assets in production. Background processing runs via `server/jobs/queue.ts` and `server/workers/worker.ts` (can also run independently via `npm run worker`).
- **Provider Abstraction**: `server/providers/gemini.ts` isolates OCR/extraction and policy explanation behind `OCR_PROVIDER` / `LLM_PROVIDER` (`gemini` | `disabled`), allowing safe manual-review fallback when AI providers are unavailable.

---

## Claim Processing Pipeline

```mermaid
sequenceDiagram
    participant C as Client / Eval Hook
    participant A as Express API
    participant Q as Job Queue
    participant W as Worker & Pipeline
    participant O as OCR / LLM Provider
    participant S as SOAP 1.1 Core
    participant F as Fraud Engine
    participant R as Rules Engine (v1/v2)
    participant D as Store & Audit Log

    C->>A: Submit claim + docs (multipart or URLs)
    A->>A: Validate payload (Zod) + SSRF/file checks
    A->>D: Save docs privately + SHA-256 hash
    A->>Q: Enqueue idempotent job
    A-->>C: 202 Accepted (job / status_url)

    W->>Q: Dequeue job (retry + checkpoint aware)
    W->>O: Classify pages & extract structured fields/line items
    O-->>W: JSON + confidence (or manual-review fallback)
    W->>S: GetPolicy (cached session, auto re-login on expiry)
    S-->>W: Plan, age/DOB, sum insured, policy start date
    W->>F: Check duplicate_bill, impossible_dates, total/identity mismatch
    W->>R: Select v1/v2 by admission_date & compute payable (integer paise)
    R-->>W: Decision, breakdown, rules_version, claim_type, clause citations
    W->>D: Persist immutable snapshot + append-only audit events
    C->>A: Poll status / open officer workspace
```

### Job Lifecycle & Resilience
- States strictly conform to `queued` → `processing` → `ready` | `failed`.
- Transient errors retry with exponential backoff up to `max_attempts`; exhausted jobs transition to `status: 'failed'` with `current_stage: 'dead_letter'` and emit a `job_failed_dead_letter` audit event.
- Previously finalized claims (`status === 'reviewed'` or `'submitted'`) are protected from silent overwrite during reprocessing.

---

## LLM vs. Deterministic Rules Boundary

| Capability | Executed By | Notes |
|---|---|---|
| Page classification (`bill`, `discharge`, `prescription`, `ID`, `other`) | AI Provider (`gemini.ts`) | Graceful fallback when `OCR_PROVIDER=disabled` |
| Structured field & line-item extraction with confidence | AI Provider (`gemini.ts`) | Uncertain/missing fields flagged for officer review |
| Plain-language explanation of *already retrieved* clauses | AI Provider (`gemini.ts`) | Grounded strictly in verbatim text from `library.ts` |
| Policy version selection (`v1` vs `v2`) | Deterministic TS (`version.ts`) | Strictly keyed on `admission_date` |
| Day-care detection (`inpatient` vs `daycare`) | Deterministic TS (`daycare.ts`) | Active in `v2` only |
| Waiting periods, non-payables, room-rent, cataract sub-limits, co-pay | Deterministic TS (`server/rules/*.ts`) | Integer-paise math, zero LLM involvement |
| Duplicate hash, impossible dates, total & identity mismatch | Deterministic TS (`server/fraud/engine.ts`) | Unresolved fraud routes claim to `query` |
| Historical decision & override governance | Deterministic TS + Audit Log | Reason mandatory for every human change |

---

## Adjudication & M7 Policy Versioning Rules

All calculations execute sequentially in integer paise inside `server/rules/engine.ts`:

```text
1. Version Selection (version.ts)
   admission_date <  2027-01-01  ──► v1 (legacy rules)
   admission_date >= 2027-01-01  ──► v2 (M7 rules)

2. Day-Care Classification (daycare.ts, v2 only)
   claim_type = "daycare" IF:
     (discharge_summary matches "day care" / "day-care", case-insensitive)
     OR (admission_date === discharge_date)
   Otherwise "inpatient". (v1 always retains "inpatient".)

3. Waiting Periods (waitingPeriods.ts — Clauses 3.1, 3.2)
   Applies plan waiting-period rules from first_policy_start_date.

4. Non-Payable Items (nonPayables.ts — Clause 5.1)
   Removes non-payable consumables/kits.
   Minor non-payable "approve" threshold: <= 2% (above 2% -> "partial").

5. Room-Rent Limit & Proportionate Deduction (roomRent.ts — Clauses 4.1, 4.2)
   Waived when rules_version === "v2" AND claim_type === "daycare".
   Still enforced for inpatient claims and all v1 claims.

6. Procedure Sub-Limits (subLimits.ts — Clause 4.3)
   e.g., Cataract sub-limit remains active for both inpatient and day-care.

7. Co-pay & Cap (copay.ts — Clause 6.1 + M7 Addendum)
   Age / Plan co-pay (derives effectiveAge from DOB at admission_date if age is null):
     • SMART (age 61+): 10%
     • SENIOR:          20%
     • FAMILY:           0%
   Non-network co-pay (v2 only when network === false):
     • +15%
   Combined cap:
     • total_copay = min(age_copay + network_copay, 30%)

8. Fraud & Quality Gate
   Unresolved fraud signals override auto-approval -> "query" (Clause 7.4).
```

### Policy Corpus (`server/policy/library.ts`)
Verbatim policy wording clauses imported from all three Starr Health policy documents:
- `smart_policy_wording.pdf` (Starr Smart Health)
- `family_policy_wording.pdf` (Starr Family Floater)
- `senior_policy_wording.pdf` (Starr Senior Care)
- M7 `v2` addendum (effective `2027-01-01`)

---

## Legacy SOAP 1.1 Integration

Implemented in `server/integrations/soap/client.ts` using `fast-xml-parser` against `${SOAP_BASE_URL}${SOAP_ENDPOINT_PATH}` (namespace `http://starrhealth.example/core/v1`):

| Operation | Behavior |
|---|---|
| `Login` | Authenticates using server-side env vars; caches `SessionToken` until expiry |
| `GetPolicy` | Fetches `Plan`, `MemberName`, `Age`/`DOB`, `SumInsured`, `FirstPolicyStartDate` |
| `SubmitClaimDecision` | Submits decision using an idempotent `RequestId` (reused per logical decision) |
| `GetClaimStatus` | Reconciles submission state directly against the core system |

**Resilience safeguards:**
- Automatic re-login and single retry on `SESSION_EXPIRED`.
- Exponential backoff retry on `SYSTEM_BUSY`.
- Configurable request timeout (`SOAP_TIMEOUT_MS`, default `15000`).
- Zero optimistic success states: submissions are only marked confirmed after core-system acknowledgement.

---

## API & Automated Evaluation Hook

Full endpoint documentation lives in [`docs/api/api-contract.md`](docs/api/api-contract.md).

### Health Endpoint
- `GET /api/health` — Returns service status, claim/job counts, and boolean readiness flags (`ocr_provider_configured`, `soap_configured`, `eval_api_enabled`). No secrets exposed.

### Evaluation Hook (gated by `ENABLE_EVAL_API=true`, returns `404` when disabled)

#### `POST /api/eval/claims`
Validates and safely downloads all supplied file URLs **before** creating or mutating any claim record.

```json
{
  "claim_id": "CLAIM-001",
  "policy_number": "POLICY-001",
  "files": ["https://d2ufls9ug2ki79.cloudfront.net/claim/bill.pdf"],
  "network": true
}
```

Response (`202 Accepted`):
```json
{
  "status_url": "/api/eval/claims/CLAIM-001/status"
}
```

#### `GET /api/eval/claims/:claimId/status`
Returns `200 OK` with `status` strictly in `"queued" | "processing" | "ready" | "failed"`. `result` is included only when `status === "ready"` and preserves all original fields plus `claim_type`:

```json
{
  "status": "ready",
  "result": {
    "decision": "approve",
    "payable_amount": 34000,
    "claim_type": "daycare",
    "fields": {
      "patient_name": "Geeta Menon",
      "admission_date": "2027-01-01",
      "discharge_date": "2027-01-01",
      "diagnosis": "Cataract",
      "total_billed": 50000
    },
    "fraud_flags": []
  }
}
```

### Operational Endpoints (require `Authorization: Bearer <token>`)
- Auth: `POST /api/auth/setup`, `POST /api/auth/login`
- Claims & Docs: `GET/POST /api/claims`, `GET /api/claims/:claimId`, `POST /api/claims/:claimId/documents`, `GET /api/documents/:docId/content`, `POST /api/claims/:claimId/process`, `POST /api/claims/:claimId/adjudicate`, `PATCH /api/claims/:claimId/fields`, `POST /api/claims/:claimId/line-items`, `POST /api/claims/:claimId/decision`
- Operations: `GET /api/dashboard/summary`, `GET /api/fraud/signals`, `POST /api/fraud/signals/:signalId/resolve`, `GET /api/jobs`, `GET /api/policies`, `POST /api/policies/explain`, `GET /api/audit`, `GET/POST /api/evals/runs`, `GET/PATCH /api/settings`
- SOAP: `GET /api/soap/status`, `POST /api/soap/login-test`, `POST /api/soap/policy/:policyNumber`, `POST /api/claims/:claimId/soap-submit`, `POST /api/claims/:claimId/soap-reconcile`

---

## Database Schema & Persistence

Production PostgreSQL / Supabase SQL artifacts are included:

| File | Purpose |
|---|---|
| `database/migrations/001_initial_schema.sql` | 18-table relational schema (`users`, `claims`, `claim_documents`, `document_pages`, `extracted_fields`, `claim_line_items`, `policies`, `policy_clauses`, `policy_rule_versions`, `adjudications`, `adjudication_line_items`, `fraud_signals`, `processing_jobs`, `officer_actions`, `audit_events`, `soap_submissions`, `evaluation_runs`, `evaluation_cases`) |
| `database/migrations/002_rls_and_indexes.sql` | Append-only `audit_events` trigger, immutable `adjudications` trigger, 6 scale indexes, RLS enabled, `REVOKE ALL ... FROM anon` |
| `database/seeds/001_policy_rules_and_clauses.sql` | Seeds `policy_rule_versions` (`v1`, `v2`) and core `policy_clauses` |

> **Runtime Note:** In this development/preview environment, `server/store.ts` persists schema-equivalent state to an atomic local JSON file (`storage/db.json`) so the app runs standalone without external DB credentials. Swap `server/store.ts` for a live PostgreSQL (`pg`) adapter and `SELECT ... FOR UPDATE SKIP LOCKED` worker polling before multi-replica production deployment.

---

## Security, Privacy & India Data Residency

- **Authentication & RBAC**: Password hashing via `scrypt`, HMAC-signed Bearer session tokens in memory, role checks (`admin`, `officer`, viewer).
- **SSRF Defense (`POST /api/eval/claims`)**: Allows HTTP/HTTPS only; DNS-resolves hostnames and blocks loopback, RFC1918 private ranges, link-local/cloud metadata (`169.254.0.0/16`), CGNAT (`100.64.0.0/10`), and IPv4-mapped IPv6 (`::ffff:`); manually re-validates redirects (max 3 hops); enforces a 15 MB per-file download cap.
- **Private Document Streaming**: `GET /api/documents/:docId/content` enforces `path.resolve` + `path.sep` confinement and sets `X-Content-Type-Options: nosniff`.
- **CORS Allowlist**: Reflects only `APP_URL` and local development origins (`server.ts`).
- **Rate Limiting**: Applied to API routes via `express-rate-limit`.
- **Blocked Workspace Assets**: `server.ts` blocks HTTP requests to `/assets/aistudio/*` with `403`, and `.gitignore` excludes `public/assets/aistudio/`, `.env`, `storage/dataset/`, `storage/uploads/`, and `storage/db.json`.
  - **Important:** Vite still copies `public/` into `dist/` during `npm run build` — delete or exclude `public/assets/aistudio/` before serving `dist/` directly from a static host or CDN.
- **India Data Residency**: Production deployments **must** pin PostgreSQL/Supabase, encrypted object storage, backups, and compute to an India region (e.g., `ap-south-1` Mumbai). Do not send patient documents to external cloud AI providers without explicit client approval; set `OCR_PROVIDER=disabled` to route documents to on-prem OCR or manual officer review.

---

## Project Structure

```text
.
├── server.ts                          # Express entrypoint, CORS allowlist, security guards, Vite/static serve
├── server/
│   ├── api/routes.ts                  # REST API, Zod validation, SSRF-hardened eval hook, doc streaming
│   ├── auth.ts                        # scrypt password hashing, HMAC session tokens, RBAC middleware
│   ├── store.ts                       # Atomic local store + append-only audit logger
│   ├── seed.ts                        # Dataset importer & initial data loader
│   ├── types.ts                       # Shared backend TypeScript contracts
│   ├── ingestion/pipeline.ts          # Multi-doc ingestion, OCR/SOAP orchestration, finalized-claim guard
│   ├── jobs/queue.ts                  # Persistent job queue with checkpoints, retry backoff & dead-letter
│   ├── workers/worker.ts              # Standalone background worker process
│   ├── providers/gemini.ts            # Configurable OCR/LLM adapter (@google/genai) + fallback
│   ├── fraud/engine.ts                # Duplicate bill, impossible dates, total & identity mismatch checks
│   ├── policy/library.ts              # Verbatim clauses from Smart, Family, Senior PDFs + M7 addendum
│   ├── evals/runner.ts                # Gold-20 + 8 M7 fixture evaluation runner
│   ├── integrations/soap/client.ts    # SOAP 1.1 client (Login, GetPolicy, Submit, Status)
│   └── rules/
│       ├── version.ts                 # Admission-date selector (v1 < 2027-01-01 <= v2)
│       ├── daycare.ts                 # Day-care detection (text or same-day in v2)
│       ├── waitingPeriods.ts          # Clauses 3.1 / 3.2
│       ├── nonPayables.ts             # Clause 5.1
│       ├── roomRent.ts                # Clauses 4.1 / 4.2 (waived for v2 day-care)
│       ├── subLimits.ts               # Clause 4.3 (cataract sub-limit)
│       ├── copay.ts                   # Clause 6.1 + M7 +15% non-network, 30% cap
│       └── engine.ts                  # Sequential integer-paise orchestrator
├── src/
│   ├── App.tsx                        # Routes & QueryClient setup
│   ├── main.tsx                       # React entrypoint
│   ├── index.css                      # Tailwind CSS v4 styles
│   ├── layouts/AppShell.tsx           # Persistent navigation shell
│   ├── components/StatusText.tsx      # Semantic status indicator component
│   ├── context/AuthContext.tsx        # In-memory Bearer session state
│   ├── services/api.ts                # Typed REST API client
│   ├── types/index.ts                 # Frontend TypeScript interfaces
│   ├── utils/format.ts                # INR / date formatting helpers
│   └── pages/                         # 12 operational screens
│       ├── LoginPage.tsx
│       ├── DashboardPage.tsx
│       ├── ClaimsQueuePage.tsx
│       ├── ClaimWorkspacePage.tsx
│       ├── AdjudicationWorkbenchPage.tsx
│       ├── DocumentsPage.tsx
│       ├── FraudCentrePage.tsx
│       ├── PolicyLibraryPage.tsx
│       ├── SoapIntegrationPage.tsx
│       ├── EvaluationCentrePage.tsx
│       ├── AuditTrailPage.tsx
│       └── SettingsPage.tsx
├── database/
│   ├── migrations/
│   │   ├── 001_initial_schema.sql
│   │   └── 002_rls_and_indexes.sql
│   └── seeds/
│       └── 001_policy_rules_and_clauses.sql
├── docs/
│   ├── api/api-contract.md
│   └── architecture/
│       ├── architecture.md
│       └── rollout-plan.md
├── tests/
│   ├── unit/
│   │   ├── rules.test.ts              # 18 tests (M7 boundaries, day-care, DOB age, co-pay cap, fraud gate)
│   │   └── fraud_and_soap.test.ts     # 6 tests (duplicate rules, mismatch, SOAP retry/idempotency)
│   └── integration/
│       └── eval_hook.test.ts          # 4 tests (gating, SSRF, exact schema + claim_type, async queue)
├── Dockerfile
├── CHANGELOG.md
└── .env.example
```

---

## Quickstart & Commands

```bash
# 1. Install dependencies
npm install

# 2. Configure frontend and server environment separately
cp .env.example .env
cp .env.server.example .env.server
# Put browser-safe frontend settings in .env; keep API keys and credentials in .env.server

# 3. Start the API server (port 3001)
npm run dev:api

# 4. In a second terminal, start the frontend (port 3000)
npm run dev
```

| Script | Command | Purpose |
|---|---|---|
| `npm run dev` | `vite --host 0.0.0.0 --port 3000` | Frontend dev server on port `3000`; proxies API requests to port `3001` |
| `npm run dev:api` | `tsx server.ts` | Express API server on port `3001` |
| `npm run build` | `vite build && esbuild server.ts ...` | Production client (`dist/`) + server (`dist-server/server.mjs`) |
| `npm start` | `node dist-server/server.mjs` | Run compiled production server |
| `npm run worker` | `tsx server/workers/worker.ts` | Run standalone background queue worker |
| `npm test` | `vitest run` | Run all unit & integration tests |
| `npm run lint` | `tsc --noEmit` | Strict TypeScript check |
| `npm run clean` | `rm -rf dist dist-server server.js` | Remove build artifacts |

---

## Environment Variables

Frontend settings are defined in [`.env.example`](.env.example); server settings are defined in [`.env.server.example`](.env.server.example). Copy these to `.env` and `.env.server` respectively. The frontend `.env` is loaded by Vite; the API and standalone worker load `.env.server`. Never put secrets in frontend variables (especially `VITE_*`) or commit local env files.

| Variable | Default / Example | Purpose |
|---|---|---|
| `VITE_API_URL` | `http://localhost:3001` locally; Render service URL in production | Public API base URL used by the frontend and Vite development proxy. Set this in Vercel's build environment (for example, `https://your-api.onrender.com`); do not add `/api`. |

Server environment variables:

| Variable | Default / Example | Purpose |
|---|---|---|
| `PORT` | `3001` | API server listen port in development |
| `GEMINI_API_KEY` | *(secret)* | Server-side key for OCR/extraction & clause explanations |
| `APP_URL` | *(host URL)* | Allowed CORS origin & host reference |
| `AUTH_SECRET` | *(secret)* | HMAC secret for signing session tokens |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | *(secret)* | Optional bootstrap admin credentials |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `DATABASE_URL` | *(production)* | Hosted PostgreSQL & Supabase configuration |
| `SOAP_BASE_URL` | `https://d1zpa9eaxy19y4.cloudfront.net` | Legacy core SOAP endpoint host |
| `SOAP_ENDPOINT_PATH` | `/core` | Legacy core SOAP path |
| `SOAP_NAMESPACE` | `http://starrhealth.example/core/v1` | SOAP 1.1 XML namespace |
| `SOAP_USERNAME` / `SOAP_PASSWORD` | *(secret)* | SOAP core credentials |
| `SOAP_TIMEOUT_MS` | `15000` | SOAP HTTP timeout in ms |
| `ENABLE_EVAL_API` | `true` / `false` | Enables `POST /api/eval/claims` (`404` when not `true`) |
| `EVAL_ALLOWED_HOSTS` | `d2ufls9ug2ki79.cloudfront.net,...` | Comma-separated allowlist for eval file downloads |
| `OCR_PROVIDER` / `LLM_PROVIDER` | `gemini` \| `disabled` | Toggle AI provider or force manual-review fallback |
| `GEMINI_MODEL` | `gemini-helium` | Model identifier used by `server/providers/gemini.ts` |
| `TOTAL_MISMATCH_TOLERANCE_INR` | `50` | Rounding tolerance before flagging `total_mismatch` |

### Vercel frontend + Render API

The Vite frontend runs on Vercel, while the Express API (`server.ts` and `server/`) runs as a Render web service. Render uses `npm run build:api`, so it does not build or serve the frontend. The Render root URL returns API service status; the frontend is served by Vercel. Configure:

1. In Vercel, set `VITE_API_URL` to the Render service's public base URL (for example, `https://your-api.onrender.com`) and redeploy so the frontend build uses it.
2. In Render, set `APP_URL` to the deployed Vercel frontend origin (for example, `https://starr-health-claims-copilot-1.vercel.app`). The API uses this to allow browser requests via CORS.
3. Keep the Render service's server-side credentials and database settings in Render environment variables; never put them in `VITE_*` variables.

---

## Measured Test & Evaluation Results

All numbers below were measured directly from `npm test`, `npm run lint`, `npm run build`, and `server/evals/runner.ts` (no fabricated metrics):

- **Automated Tests**: `3/3` test files, **`28/28` passed** (`rules.test.ts`: 18, `fraud_and_soap.test.ts`: 6, `eval_hook.test.ts`: 4).
- **TypeScript (`tsc --noEmit`)**: `0` errors.
- **Production Build**: Succeeded (`dist/assets/index-D-ckTCYO.js` 1,135.68 kB, `dist-server/server.mjs` 157.5 kB).

| Suite | Mode | Total | Decision Accuracy | Exact Payable Match | MAE (INR) | M7 Fixtures | Gold-20 (no live OCR) |
|---|---|---:|---:|---:|---:|---:|---:|
| Baseline v1 (Pre-M7) | `v1` | 28 | 60.71% (17/28) | 21.43% (6/28) | ₹7,939.32 | 1/8 | 5/20 (14/20 dec.) |
| M7 Policy Rules v2 (pre-fix) | `auto` | 28 | 75.00% (21/28) | 46.43% (13/28) | ₹6,087.32 | 7/8 (`M7-001` dec.) | 5/20 (14/20 dec.) |
| **M7 Policy Rules v2 (post-fix)** | `auto` | 28 | **78.57% (22/28)** | **46.43% (13/28)** | **₹6,087.32** | **8/8 (₹0 err)** | 5/20 (14/20 dec.) |

> **Honest Metric Caveat:** Live OCR field precision, recall, F1, and cost-per-claim are **unavailable** until OCR extraction runs across all 20 raw document sets (`CLM001–CLM020`) with `GEMINI_API_KEY`. Gold-20 payable variance (₹8,522.25 MAE) reflects missing extracted line items in the seeded metadata set.

---

## Honest Production Readiness & Known Blockers

Before deploying to production or publishing to a public GitHub repository, address these unresolved items:

1. **Exclude/remove `public/assets/aistudio/`** before static deploys — `server.ts` blocks HTTP access with `403`, but Vite copies `public/` into `dist/` during `npm run build` (and that folder contains an attached README referencing a sandbox password plus dataset JSONs).
2. **Swap `storage/db.json` for live PostgreSQL** using `database/migrations/001_initial_schema.sql`, `002_rls_and_indexes.sql`, and `SELECT ... FOR UPDATE SKIP LOCKED` workers for multi-replica reliability.
3. **Wire hosted Supabase Auth & private object storage** (India region `ap-south-1`) to replace local `scrypt`/disk storage.
4. **Run live OCR across all 20 gold-set claims** to measure real field F1, payable MAE, and per-claim cost.
5. **Verify live SOAP `SubmitClaimDecision`** against a dedicated non-production test claim slot before enabling automated submission.
6. **Initialize Git, rotate exposed sandbox credentials, and run secret scanning** before publishing publicly.
7. *(Optional hardening)* Add a local PDF page splitter (`pdf-lib`/`poppler`), React `ErrorBoundary`, and route-level code splitting to reduce the single JS bundle warning (>500 kB).

---

## Documentation Index

- **Architecture & India Data Residency:** [`docs/architecture/architecture.md`](docs/architecture/architecture.md)
- **REST API & Eval Hook Contract:** [`docs/api/api-contract.md`](docs/api/api-contract.md)
- **5-Day Pilot Rollout Plan:** [`docs/architecture/rollout-plan.md`](docs/architecture/rollout-plan.md)
- **M7 & QA Changelog:** [`CHANGELOG.md`](CHANGELOG.md)
- **Database Migrations & Seeds:** `database/migrations/`, `database/seeds/`
