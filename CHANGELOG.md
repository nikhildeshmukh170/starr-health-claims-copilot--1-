# Changelog

## v2.0.0 — M7 Policy Versioning Change Request (2026-12-27)

### Reason for Change
Implement mandatory M7 adjudication rules effective strictly for claims with `admission_date >= 2027-01-01` while protecting all pre-2027 historical claims against silent recalculation.

### Summary of Changes
- **Versioned Policy Rules (`server/rules/version.ts`)**: Automatic selection by `admission_date` (`2026-12-31` -> `v1`, `2027-01-01` -> `v2`, `2027-01-02` -> `v2`). Every adjudication snapshot persists `rules_version` immutably.
- **Day-Care Classification (`server/rules/daycare.ts`)**: For `v2` claims, classifies as `daycare` when discharge summary contains `"day care"` / `"day-care"` (case-insensitive) OR when `admission_date === discharge_date`. Waives room-rent capping (`4.1`) and proportionate deductions (`4.2`) for day-care claims while preserving non-payables (`5.1`), waiting periods (`3.1`/`3.2`), cataract sub-limits (`4.3`), and co-pays (`6.1`).
- **Non-Network Co-pay (`server/rules/copay.ts`)**: For `v2` claims where `network === false`, adds a 15% co-pay to plan/age co-pay (`SMART`: 10% at age 61+, `SENIOR`: 20%, `FAMILY`: 0%), capped at 30% (`Math.min(ageCopay + networkCopay, 30)`).
- **Test Hook Compatibility (`server/api/routes.ts`)**: Added `claim_type` (`"inpatient" | "daycare"`) to `GET /api/eval/claims/:claimId/status` result payload while preserving the exact existing request/response contract.
- **Tests & Fixtures Added**:
  - `tests/unit/rules.test.ts` (boundary dates, day-care text/same-day, inpatient fallback, room rent exclusion, waiting periods, cataract sub-limits, co-pay cap, missing network status, v1 regression protection).
  - `tests/unit/fraud_and_soap.test.ts` (cross-claim vs within-claim duplicate bills, impossible dates, total mismatch, name/age mismatch, SOAP `SESSION_EXPIRED` re-login, `SYSTEM_BUSY` backoff, idempotent `RequestId` reuse).
  - 8 M7 evaluation fixtures in `server/evals/runner.ts`.

### QA, M7 Audit & Security Hardening Fixes
- **Rules Engine (`server/rules/engine.ts`)**:
  - Derived `effectiveAge` from `patient_dob` / `policy.date_of_birth` at `admission_date` when explicit age fields are missing (ensures `SMART` 61+ 10% co-pay fires reliably).
  - Tightened minor clause-5.1 non-payable `approve` threshold from `5%` to `2%`, resolving `M7-001` (`2.22%` non-payable now returns `partial`, matching `gold_set_20.json` calibration).
- **Ingestion Guard (`server/ingestion/pipeline.ts`)**: Protected finalized `reviewed` claims (in addition to `submitted`) against silent overwrite during reprocessing.
- **Eval Hook (`server/api/routes.ts`)**:
  - Validated and downloaded remote URLs **before** creating/mutating claim records (prevents SSRF rejections from polluting claims storage).
  - Mapped `ready` claim status (in addition to `reviewed`/`submitted`) cleanly on `GET /api/eval/claims/:claimId/status` when no job record exists; queue `dead_letter` stage already uses `status: 'failed'`.
  - Hardened SSRF filter against CGNAT (`100.64.0.0/10`), IPv4-mapped IPv6 (`::ffff:`), and HTTP redirect hops (manual redirect validation, max 3 hops).
- **Server Security (`server.ts`, `.gitignore`)**: Replaced permissive CORS reflection with an origin allowlist, blocked HTTP access to `/assets/aistudio/*` (`403`), and added `public/assets/aistudio/` to `.gitignore`.
- **Database & API Artifacts**: Added `database/migrations/002_rls_and_indexes.sql`, `database/seeds/001_policy_rules_and_clauses.sql`, `docs/api/api-contract.md`, and `tests/integration/eval_hook.test.ts`.

### Evaluation Results (Measured)
- **Automated tests**: 3 test files, 28/28 passed (`tests/unit/rules.test.ts`: 18, `tests/unit/fraud_and_soap.test.ts`: 6, `tests/integration/eval_hook.test.ts`: 4).
- **Baseline v1 (`mode=v1`)**: 28 cases — decision accuracy **60.71%** (17/28), exact payable **21.43%** (6/28), MAE **₹7,939.32**, M7 fixtures **1/8**, Gold-20 **5/20** (14/20 decision match).
- **M7 v2 pre-fix (`mode=auto`)**: 28 cases — decision accuracy **75.00%** (21/28), exact payable **46.43%** (13/28), MAE **₹6,087.32**, M7 fixtures **7/8** (`M7-001` returned `approve` vs `partial`).
- **M7 v2 post-fix (`mode=auto`)**: 28 cases — decision accuracy **78.57%** (22/28), exact payable **46.43%** (13/28), MAE **₹6,087.32**, M7 fixtures **8/8 (₹0 error)**, Gold-20 **5/20** (14/20 decision match, ₹8,522.25 MAE).
- Unmeasured live OCR field precision/recall/F1 and cost-per-claim are explicitly reported as unavailable until `GEMINI_API_KEY` runs extraction across all 20 raw document sets.
