# Starr Health Claims Copilot — 5-Day Rollout Plan

## Pilot Cohort
- **5 claims officers** handling a stratified sample of Smart Health, Family Floater, and Senior Care claims (including cataract and day-care admissions).
- **Shadow mode first** before controlled live submissions to the SOAP core system.

## Day-by-Day Schedule
- **Day 1 — Shadow Ingestion & Baseline Verification**
  - Deploy API, worker, and database in `ap-south-1` (Mumbai) with encryption at rest.
  - Replay recent historical claims in shadow mode alongside existing adjudication workflow.
  - Verify SOAP `Login` and `GetPolicy` connectivity without calling `SubmitClaimDecision`.
- **Day 2 — Split-Screen Workspace Calibration**
  - Onboard 5 pilot officers. Validate document viewer speed, field provenance references, and manual correction audit logging.
  - Measure extraction confidence thresholds and calibrate `TOTAL_MISMATCH_TOLERANCE_INR`.
- **Day 3 — Controlled Live Pilot (Low-Risk Claims)**
  - Enable officer-confirmed live `SubmitClaimDecision` only for low-value, zero-fraud-flag claims.
  - Require mandatory senior officer approval for any claim with unresolved fraud signals or high payouts.
- **Day 4 — M7 Policy Version Readiness & Stress Check**
  - Validate boundary claims (`2026-12-31` -> `v1`, `2027-01-01` -> `v2`).
  - Confirm day-care waiver and 30%-capped non-network co-pay in live officer walkthroughs.
  - Test `SESSION_EXPIRED` recovery and `RequestId` idempotency against SOAP sandbox.
- **Day 5 — Go / No-Go Review & Expansion Plan**
  - Compare pilot KPIs against baseline targets. Decide ramp schedule to 40,000 claims/month or trigger rollback.

## Success Metrics
1. Processing turnaround time (median & p95).
2. Field-level extraction precision, recall, and F1 (once live OCR runs on full gold set).
3. Payable amount Mean Absolute Error (INR).
4. Decision accuracy vs officer final decision.
5. Officer override rate & top override reasons.
6. Fraud signal false-positive rate.
7. SOAP integration confirmed submission rate & retry recovery rate.
8. All-in cost per claim (OCR/LLM tokens + compute).

## Rollback Plan
- Set `SOAP_AUTO_SUBMIT=false` to halt outbound core writes immediately while preserving queued audit data.
- Route claims directly back to legacy manual queue using immutable `claim_documents` stored in private India-region storage.
- Never drop historical `adjudications` snapshots; revert deployment artifact without altering `v1` records.
