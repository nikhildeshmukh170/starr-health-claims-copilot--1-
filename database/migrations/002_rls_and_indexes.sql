-- Starr Health Claims Copilot — Migration 002
-- Row-Level Security (RLS), least-privilege policies, append-only audit guard,
-- and immutable adjudication snapshot enforcement for Supabase PostgreSQL.

-- 1. Enforce append-only audit_events
CREATE OR REPLACE FUNCTION prevent_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only; UPDATE and DELETE are prohibited';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_events_immutable ON audit_events;
CREATE TRIGGER trg_audit_events_immutable
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_mutation();

-- 2. Enforce immutable historical adjudication snapshots
CREATE OR REPLACE FUNCTION prevent_adjudication_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.is_snapshot_immutable THEN
    RAISE EXCEPTION 'Historical adjudication snapshots are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_adjudications_immutable ON adjudications;
CREATE TRIGGER trg_adjudications_immutable
  BEFORE UPDATE OR DELETE ON adjudications
  FOR EACH ROW
  EXECUTE FUNCTION prevent_adjudication_mutation();

-- 3. Additional operational indexes for 40k claims/month scale
CREATE INDEX IF NOT EXISTS idx_jobs_claim_status ON processing_jobs(claim_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_fraud_unresolved ON fraud_signals(resolved, severity) WHERE resolved = FALSE;
CREATE INDEX IF NOT EXISTS idx_soap_pending ON soap_submissions(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_claims_rules_version ON claims(rules_version, claim_type);
CREATE INDEX IF NOT EXISTS idx_adjudication_items_adj ON adjudication_line_items(adjudication_id);
CREATE INDEX IF NOT EXISTS idx_eval_cases_run ON evaluation_cases(run_id, suite);

-- 4. Enable Row Level Security (private-by-default; server uses service role)
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE extracted_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_line_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE adjudications ENABLE ROW LEVEL SECURITY;
ALTER TABLE adjudication_line_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE fraud_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE processing_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE officer_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE soap_submissions ENABLE ROW LEVEL SECURITY;

-- Deny direct anonymous browser reads across sensitive PHI tables
REVOKE ALL ON claim_documents, document_pages, extracted_fields, claims, policies, audit_events FROM anon;
