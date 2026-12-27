-- Starr Health Claims Copilot — Supabase PostgreSQL Schema Migration 001
-- Region recommendation for production: ap-south-1 (Mumbai, India) for India data residency.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'officer', 'auditor')),
  password_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS policy_rule_versions (
  version TEXT PRIMARY KEY,
  effective_from DATE NOT NULL,
  description TEXT NOT NULL,
  config JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_number TEXT UNIQUE NOT NULL,
  plan_code TEXT NOT NULL CHECK (plan_code IN ('SMART', 'FAMILY', 'SENIOR')),
  plan_name TEXT NOT NULL,
  uin TEXT NOT NULL,
  document_filename TEXT NOT NULL,
  member_name TEXT,
  member_age INTEGER,
  member_gender TEXT,
  date_of_birth DATE,
  sum_insured_paise BIGINT,
  first_policy_start_date DATE,
  source TEXT NOT NULL DEFAULT 'soap_core',
  raw_xml TEXT,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS policy_clauses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_code TEXT NOT NULL CHECK (plan_code IN ('SMART', 'FAMILY', 'SENIOR')),
  document_name TEXT NOT NULL,
  clause_id TEXT NOT NULL,
  section_title TEXT NOT NULL,
  page_number INTEGER NOT NULL DEFAULT 1,
  clause_text TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT 'v1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plan_code, clause_id, version)
);

CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  policy_number TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'ready', 'failed', 'reviewed', 'submitted')),
  priority TEXT NOT NULL DEFAULT 'standard' CHECK (priority IN ('high', 'standard', 'low')),
  network BOOLEAN,
  patient_name TEXT,
  patient_age INTEGER,
  patient_gender TEXT,
  patient_dob DATE,
  hospital_name TEXT,
  hospital_reg_no TEXT,
  admission_date DATE,
  discharge_date DATE,
  diagnosis TEXT,
  discharge_summary_text TEXT,
  is_accident BOOLEAN NOT NULL DEFAULT FALSE,
  total_billed_paise BIGINT,
  claim_type TEXT CHECK (claim_type IN ('inpatient', 'daycare')),
  rules_version TEXT REFERENCES policy_rule_versions(version),
  automated_decision TEXT CHECK (automated_decision IN ('approve', 'partial', 'reject', 'query')),
  automated_payable_paise BIGINT,
  final_decision TEXT CHECK (final_decision IN ('approve', 'partial', 'reject', 'query')),
  final_payable_paise BIGINT,
  assignee_id UUID REFERENCES users(id),
  data_source TEXT NOT NULL DEFAULT 'upload',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_claims_policy ON claims(policy_number);
CREATE INDEX IF NOT EXISTS idx_claims_status ON claims(status);
CREATE INDEX IF NOT EXISTS idx_claims_decision ON claims(final_decision);
CREATE INDEX IF NOT EXISTS idx_claims_admission ON claims(admission_date);

CREATE TABLE IF NOT EXISTS claim_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  sha256_hash TEXT NOT NULL,
  bill_number_normalized TEXT,
  page_count INTEGER NOT NULL DEFAULT 1,
  ocr_status TEXT NOT NULL DEFAULT 'pending',
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_docs_claim ON claim_documents(claim_id);
CREATE INDEX IF NOT EXISTS idx_docs_sha256 ON claim_documents(sha256_hash);

CREATE TABLE IF NOT EXISTS document_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES claim_documents(id) ON DELETE CASCADE,
  claim_id TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  classification TEXT NOT NULL CHECK (classification IN ('bill', 'discharge', 'prescription', 'ID', 'other')),
  ocr_text TEXT,
  confidence NUMERIC(4,3),
  requires_review BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (document_id, page_number)
);

CREATE TABLE IF NOT EXISTS extracted_fields (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  field_key TEXT NOT NULL,
  original_value TEXT,
  current_value TEXT,
  source_document_id UUID REFERENCES claim_documents(id),
  source_page INTEGER,
  confidence NUMERIC(4,3),
  uncertain BOOLEAN NOT NULL DEFAULT FALSE,
  corrected_by UUID REFERENCES users(id),
  correction_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (claim_id, field_key)
);

CREATE TABLE IF NOT EXISTS claim_line_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  quantity NUMERIC(10,2),
  unit_price_paise BIGINT,
  total_paise BIGINT NOT NULL,
  source_document_id UUID REFERENCES claim_documents(id),
  source_page INTEGER,
  confidence NUMERIC(4,3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS adjudications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  rules_version TEXT NOT NULL REFERENCES policy_rule_versions(version),
  claim_type TEXT NOT NULL CHECK (claim_type IN ('inpatient', 'daycare')),
  network_status BOOLEAN,
  plan_code TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approve', 'partial', 'reject', 'query')),
  total_billed_paise BIGINT NOT NULL,
  payable_before_copay_paise BIGINT NOT NULL,
  age_copay_pct INTEGER NOT NULL DEFAULT 0,
  network_copay_pct INTEGER NOT NULL DEFAULT 0,
  total_copay_pct INTEGER NOT NULL DEFAULT 0,
  final_payable_paise BIGINT NOT NULL,
  reason TEXT NOT NULL,
  policy_clauses TEXT[] NOT NULL DEFAULT '{}',
  is_snapshot_immutable BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_adjudications_claim ON adjudications(claim_id, created_at DESC);

CREATE TABLE IF NOT EXISTS adjudication_line_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  adjudication_id UUID NOT NULL REFERENCES adjudications(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  original_paise BIGINT NOT NULL,
  deduction_paise BIGINT NOT NULL,
  payable_paise BIGINT NOT NULL,
  reason TEXT NOT NULL,
  citation_document TEXT,
  citation_clause TEXT,
  citation_page INTEGER,
  citation_text TEXT
);

CREATE TABLE IF NOT EXISTS fraud_signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  flag_type TEXT NOT NULL CHECK (flag_type IN ('duplicate_bill', 'impossible_dates', 'total_mismatch', 'name_age_mismatch')),
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  title TEXT NOT NULL,
  evidence TEXT NOT NULL,
  related_claim_id TEXT,
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fraud_claim ON fraud_signals(claim_id);

CREATE TABLE IF NOT EXISTS processing_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  idempotency_key TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
  progress_pct INTEGER NOT NULL DEFAULT 0,
  current_stage TEXT NOT NULL DEFAULT 'queued',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  last_error TEXT,
  checkpoint JSONB NOT NULL DEFAULT '{}'::jsonb,
  next_retry_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON processing_jobs(status, next_retry_at);

CREATE TABLE IF NOT EXISTS officer_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id),
  actor_name TEXT NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN ('approve', 'partial', 'reject', 'query', 'override', 'field_correction', 'network_override')),
  old_decision TEXT,
  new_decision TEXT,
  old_payable_paise BIGINT,
  new_payable_paise BIGINT,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id TEXT,
  actor TEXT NOT NULL,
  event_type TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_claim ON audit_events(claim_id, created_at DESC);

CREATE TABLE IF NOT EXISTS soap_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  request_id UUID UNIQUE NOT NULL,
  operation TEXT NOT NULL,
  decision TEXT,
  payable_amount_inr NUMERIC(12,2),
  remarks TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'failed', 'timeout')),
  reference_number TEXT,
  response_xml_snippet TEXT,
  error_code TEXT,
  error_message TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS evaluation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  rules_version TEXT NOT NULL,
  total_cases INTEGER NOT NULL,
  decision_accuracy NUMERIC(6,4),
  mean_absolute_error_inr NUMERIC(12,2),
  avg_latency_ms NUMERIC(10,2),
  summary JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS evaluation_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES evaluation_runs(id) ON DELETE CASCADE,
  claim_id TEXT NOT NULL,
  suite TEXT NOT NULL CHECK (suite IN ('gold_20', 'm7_new')),
  rules_version TEXT NOT NULL,
  expected_decision TEXT NOT NULL,
  actual_decision TEXT NOT NULL,
  expected_payable_inr NUMERIC(12,2) NOT NULL,
  actual_payable_inr NUMERIC(12,2) NOT NULL,
  expected_claim_type TEXT,
  actual_claim_type TEXT,
  decision_match BOOLEAN NOT NULL,
  payable_error_inr NUMERIC(12,2) NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb
);
