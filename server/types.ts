export type Role = 'admin' | 'officer' | 'auditor';

export type PlanCode = 'SMART' | 'FAMILY' | 'SENIOR';
export type RulesVersion = 'v1' | 'v2';
export type ClaimType = 'inpatient' | 'daycare';
export type Decision = 'approve' | 'partial' | 'reject' | 'query';
export type ClaimStatus = 'queued' | 'processing' | 'ready' | 'failed' | 'reviewed' | 'submitted';
export type JobStatus = 'queued' | 'processing' | 'ready' | 'failed';
export type PageClass = 'bill' | 'discharge' | 'prescription' | 'ID' | 'other';
export type FraudFlagType =
  | 'duplicate_bill'
  | 'impossible_dates'
  | 'total_mismatch'
  | 'name_age_mismatch';
export type FraudSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface PolicyCitation {
  document: string;
  clause: string;
  page: number;
  text?: string;
}

export interface UserRecord {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  password_hash: string;
  active: boolean;
  created_at: string;
}

export interface PolicyRecord {
  policy_number: string;
  plan_code: PlanCode;
  plan_name: string;
  uin: string;
  document_filename: string;
  member_name: string | null;
  member_age: number | null;
  member_gender: string | null;
  date_of_birth: string | null;
  sum_insured_paise: number | null;
  first_policy_start_date: string | null;
  source: 'soap_core' | 'dataset_policy' | 'manual';
  fetched_at: string;
}

export interface PolicyClauseRecord {
  id: string;
  plan_code: PlanCode;
  document_name: string;
  clause_id: string;
  section_title: string;
  page_number: number;
  clause_text: string;
  version: RulesVersion;
}

export interface ClaimDocumentRecord {
  id: string;
  claim_id: string;
  filename: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  sha256_hash: string;
  bill_number_normalized: string | null;
  page_count: number;
  ocr_status: 'pending' | 'completed' | 'needs_review' | 'failed';
  uploaded_at: string;
}

export interface DocumentPageRecord {
  id: string;
  document_id: string;
  claim_id: string;
  page_number: number;
  classification: PageClass;
  ocr_text: string;
  confidence: number | null;
  requires_review: boolean;
  created_at: string;
}

export interface ExtractedFieldRecord {
  id: string;
  claim_id: string;
  field_key: string;
  label: string;
  original_value: string | null;
  current_value: string | null;
  source_document_id: string | null;
  source_filename: string | null;
  source_page: number | null;
  confidence: number | null;
  uncertain: boolean;
  corrected_by: string | null;
  correction_reason: string | null;
  updated_at: string;
}

export type LineItemCategory =
  | 'room_rent'
  | 'icu'
  | 'nursing'
  | 'doctor'
  | 'surgeon'
  | 'anaesthetist'
  | 'ot'
  | 'pharmacy'
  | 'implants'
  | 'consumables'
  | 'diagnostics'
  | 'non_payable'
  | 'other';

export interface ClaimLineItemRecord {
  id: string;
  claim_id: string;
  description: string;
  category: LineItemCategory;
  quantity: number | null;
  unit_price_paise: number | null;
  total_paise: number;
  source_document_id: string | null;
  source_filename: string | null;
  source_page: number | null;
  confidence: number | null;
}

export interface AdjudicationBreakdownItem {
  description: string;
  original_amount: number;
  deduction_amount: number;
  payable_amount: number;
  original_paise: number;
  deduction_paise: number;
  payable_paise: number;
  reason: string;
  policy_citation: PolicyCitation;
}

export interface AdjudicationRecord {
  id: string;
  claim_id: string;
  rules_version: RulesVersion;
  claim_type: ClaimType;
  network_status: boolean | null;
  plan_code: PlanCode;
  decision: Decision;
  total_billed_paise: number;
  payable_before_copay_paise: number;
  age_copay_pct: number;
  network_copay_pct: number;
  total_copay_pct: number;
  copay_deduction_paise: number;
  final_payable_paise: number;
  reason: string;
  policy_clauses: string[];
  breakdown: AdjudicationBreakdownItem[];
  is_snapshot_immutable: boolean;
  created_at: string;
}

export interface FraudSignalRecord {
  id: string;
  claim_id: string;
  flag_type: FraudFlagType;
  severity: FraudSeverity;
  title: string;
  evidence: string;
  related_claim_id: string | null;
  resolved: boolean;
  resolved_by: string | null;
  created_at: string;
}

export interface ProcessingJobRecord {
  id: string;
  claim_id: string;
  idempotency_key: string;
  status: JobStatus;
  progress_pct: number;
  current_stage: string;
  attempt_count: number;
  max_attempts: number;
  last_error: string | null;
  checkpoint: Record<string, unknown>;
  next_retry_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface OfficerActionRecord {
  id: string;
  claim_id: string;
  actor_id: string;
  actor_name: string;
  action_type:
    | 'approve'
    | 'partial'
    | 'reject'
    | 'query'
    | 'override'
    | 'field_correction'
    | 'network_override';
  old_decision: Decision | null;
  new_decision: Decision | null;
  old_payable_paise: number | null;
  new_payable_paise: number | null;
  reason: string;
  created_at: string;
}

export interface AuditEventRecord {
  id: string;
  claim_id: string | null;
  actor: string;
  event_type: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface SoapSubmissionRecord {
  id: string;
  claim_id: string;
  request_id: string;
  operation: 'Login' | 'GetPolicy' | 'SubmitClaimDecision' | 'GetClaimStatus';
  decision: Decision | null;
  payable_amount_inr: number | null;
  remarks: string | null;
  status: 'pending' | 'confirmed' | 'failed' | 'timeout';
  reference_number: string | null;
  response_xml_snippet: string | null;
  error_code: string | null;
  error_message: string | null;
  attempt_count: number;
  created_at: string;
  updated_at: string;
}

export interface ClaimRecord {
  id: string;
  policy_number: string;
  status: ClaimStatus;
  priority: 'high' | 'standard' | 'low';
  network: boolean | null;
  patient_name: string | null;
  patient_age: number | null;
  patient_gender: string | null;
  patient_dob: string | null;
  hospital_name: string | null;
  hospital_reg_no: string | null;
  admission_date: string | null;
  discharge_date: string | null;
  diagnosis: string | null;
  discharge_summary_text: string | null;
  is_accident: boolean;
  total_billed_paise: number | null;
  room_days: number | null;
  icu_days: number | null;
  room_rent_per_day_paise: number | null;
  icu_rent_per_day_paise: number | null;
  claim_type: ClaimType | null;
  rules_version: RulesVersion | null;
  automated_decision: Decision | null;
  automated_payable_paise: number | null;
  final_decision: Decision | null;
  final_payable_paise: number | null;
  assignee_name: string | null;
  data_source: 'dataset_gold' | 'dataset_raw' | 'upload' | 'eval_hook';
  fraud_flags: FraudFlagType[];
  submitted_at: string;
  processed_at: string | null;
  updated_at: string;
}

export interface EvaluationCaseResult {
  claim_id: string;
  suite: 'gold_20' | 'm7_new';
  rules_version: RulesVersion;
  expected_decision: Decision;
  actual_decision: Decision;
  expected_payable_inr: number;
  actual_payable_inr: number;
  expected_claim_type: ClaimType | null;
  actual_claim_type: ClaimType;
  decision_match: boolean;
  payable_error_inr: number;
  latency_ms: number;
  notes: string;
}

export interface EvaluationRunRecord {
  id: string;
  name: string;
  rules_version: RulesVersion | 'auto';
  total_cases: number;
  gold_count: number;
  m7_count: number;
  decision_accuracy: number;
  mean_absolute_error_inr: number;
  exact_payable_match_rate: number;
  avg_latency_ms: number;
  estimated_cost_per_claim_inr: number | null;
  field_metrics: {
    precision: number | null;
    recall: number | null;
    f1: number | null;
    status: string;
  };
  fraud_metrics: {
    flagged_count: number;
    expected_query_count: number;
    query_recall: number | null;
  };
  cases: EvaluationCaseResult[];
  created_at: string;
}

export interface AppDatabase {
  users: UserRecord[];
  policies: PolicyRecord[];
  policy_clauses: PolicyClauseRecord[];
  claims: ClaimRecord[];
  claim_documents: ClaimDocumentRecord[];
  document_pages: DocumentPageRecord[];
  extracted_fields: ExtractedFieldRecord[];
  claim_line_items: ClaimLineItemRecord[];
  adjudications: AdjudicationRecord[];
  fraud_signals: FraudSignalRecord[];
  processing_jobs: ProcessingJobRecord[];
  officer_actions: OfficerActionRecord[];
  audit_events: AuditEventRecord[];
  soap_submissions: SoapSubmissionRecord[];
  evaluation_runs: EvaluationRunRecord[];
  settings: {
    total_mismatch_tolerance_inr: number;
    ocr_provider: 'gemini' | 'disabled';
    llm_provider: 'gemini' | 'disabled';
    default_rules_mode: 'auto_by_admission_date' | 'v1' | 'v2';
    soap_base_url: string;
    soap_endpoint_path: string;
  };
}
