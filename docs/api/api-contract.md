# Starr Health Claims Copilot — API Contract

## Public Health
- `GET /api/health` — Returns service health, claim count, queued/processing job counts, and boolean readiness flags (`ocr_provider_configured`, `soap_configured`, `eval_api_enabled`). No secrets exposed.

## Automated Evaluation Test Hook (`ENABLE_EVAL_API=true`)
No authentication header required when `ENABLE_EVAL_API=true`. Returns `404` when disabled.

### `POST /api/eval/claims`
Request JSON:
```json
{
  "claim_id": "CLAIM-001",
  "policy_number": "POLICY-001",
  "files": ["https://example.cloudfront.net/claim/bill.pdf"],
  "network": true
}
```
Safeguards: HTTP/HTTPS only, DNS resolution blocking loopback/RFC1918/link-local/CGNAT/IPv4-mapped IPv6, redirect targets re-validated manually (max 3 hops), 15 MB per-file cap.

Response (`202 Accepted`):
```json
{
  "status_url": "/api/eval/claims/CLAIM-001/status"
}
```

### `GET /api/eval/claims/:claimId/status`
Response (`200 OK`):
```json
{
  "status": "queued|processing|ready|failed",
  "result": {
    "decision": "approve|partial|reject|query",
    "payable_amount": 0,
    "claim_type": "inpatient|daycare",
    "fields": {
      "patient_name": "",
      "admission_date": "",
      "discharge_date": "",
      "diagnosis": "",
      "total_billed": 0
    },
    "fraud_flags": []
  }
}
```
`result` is omitted while status is `queued`, `processing`, or `failed`. `claim_type` is the sole M7 addition; all original field names and enum values remain unchanged.

## Authenticated Operational Endpoints
Require `Authorization: Bearer <token>` obtained via `POST /api/auth/login` (or one-time `POST /api/auth/setup`).
- `GET /api/dashboard/summary`
- `GET /api/claims` (search, filters, sort, pagination)
- `POST /api/claims` (multipart upload up to 12 files, 15 MB each)
- `GET /api/claims/:claimId`
- `POST /api/claims/:claimId/documents`
- `GET /api/documents/:docId/content` (strict path confinement)
- `POST /api/claims/:claimId/process`
- `POST /api/claims/:claimId/adjudicate`
- `PATCH /api/claims/:claimId/fields`
- `POST /api/claims/:claimId/line-items`
- `POST /api/claims/:claimId/decision`
- `GET /api/fraud/signals` & `POST /api/fraud/signals/:signalId/resolve`
- `GET /api/jobs`
- `GET /api/policies` & `POST /api/policies/explain`
- `GET /api/soap/status`, `POST /api/soap/login-test`, `POST /api/soap/policy/:policyNumber`, `POST /api/claims/:claimId/soap-submit`, `POST /api/claims/:claimId/soap-reconcile`
- `GET /api/audit`
- `GET /api/evals/runs` & `POST /api/evals/runs`
- `GET /api/settings` & `PATCH /api/settings` (admin only)
