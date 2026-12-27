import { describe, expect, it, vi, beforeEach } from 'vitest';
import { runFraudChecks } from '../../server/fraud/engine.js';
import { StarrSoapClient } from '../../server/integrations/soap/client.js';
import type { ClaimDocumentRecord, ClaimLineItemRecord, ClaimRecord, PolicyRecord } from '../../server/types.js';

function baseClaim(overrides: Partial<ClaimRecord> = {}): ClaimRecord {
  return {
    id: 'CLM-A',
    policy_number: 'POL-1',
    status: 'ready',
    priority: 'standard',
    network: true,
    patient_name: 'Anita Rao',
    patient_age: 45,
    patient_gender: 'F',
    patient_dob: '1981-06-01',
    hospital_name: 'City Hospital',
    hospital_reg_no: null,
    admission_date: '2026-11-10',
    discharge_date: '2026-11-12',
    diagnosis: 'Dengue fever',
    discharge_summary_text: null,
    is_accident: false,
    total_billed_paise: 2_000_000,
    room_days: null,
    icu_days: null,
    room_rent_per_day_paise: null,
    icu_rent_per_day_paise: null,
    claim_type: 'inpatient',
    rules_version: 'v1',
    automated_decision: null,
    automated_payable_paise: null,
    final_decision: null,
    final_payable_paise: null,
    assignee_name: null,
    data_source: 'upload',
    fraud_flags: [],
    submitted_at: '2026-11-15T00:00:00Z',
    processed_at: null,
    updated_at: '2026-11-15T00:00:00Z',
    ...overrides,
  };
}

describe('Fraud & Quality Engine', () => {
  it('flags cross-claim duplicate SHA-256 hash but ignores duplicates within same claim', () => {
    const docA: ClaimDocumentRecord = {
      id: 'd1', claim_id: 'CLM-A', filename: 'bill.pdf', storage_path: '', mime_type: 'application/pdf',
      size_bytes: 100, sha256_hash: 'abc123', bill_number_normalized: 'BILL1001', page_count: 1,
      ocr_status: 'completed', uploaded_at: '',
    };
    const sameClaimDup: ClaimDocumentRecord = { ...docA, id: 'd2', claim_id: 'CLM-A' };
    const crossClaimDup: ClaimDocumentRecord = { ...docA, id: 'd3', claim_id: 'CLM-B' };

    const withinOnly = runFraudChecks({
      claim: baseClaim(), policy: null, claimDocuments: [docA, sameClaimDup],
      allDocuments: [docA, sameClaimDup], allClaims: [baseClaim()], lineItems: [],
    });
    expect(withinOnly.some((s) => s.flag_type === 'duplicate_bill')).toBe(false);

    const cross = runFraudChecks({
      claim: baseClaim(), policy: null, claimDocuments: [docA],
      allDocuments: [docA, crossClaimDup], allClaims: [baseClaim(), baseClaim({ id: 'CLM-B' })], lineItems: [],
    });
    expect(cross.some((s) => s.flag_type === 'duplicate_bill')).toBe(true);
  });

  it('flags impossible dates when discharge precedes admission', () => {
    const sigs = runFraudChecks({
      claim: baseClaim({ admission_date: '2026-11-15', discharge_date: '2026-11-10' }),
      policy: null, claimDocuments: [], allDocuments: [], allClaims: [], lineItems: [],
    });
    expect(sigs.some((s) => s.flag_type === 'impossible_dates')).toBe(true);
  });

  it('flags total_mismatch beyond configured tolerance', () => {
    const items: ClaimLineItemRecord[] = [
      {
        id: '1', claim_id: 'CLM-A', description: 'Pharmacy', category: 'pharmacy', quantity: 1,
        unit_price_paise: null, total_paise: 1_500_000, source_document_id: null, source_filename: null,
        source_page: 1, confidence: 1,
      },
    ];
    const sigs = runFraudChecks({
      claim: baseClaim({ total_billed_paise: 2_000_000 }),
      policy: null, claimDocuments: [], allDocuments: [], allClaims: [], lineItems: items,
      totalMismatchToleranceInr: 50,
    });
    expect(sigs.some((s) => s.flag_type === 'total_mismatch')).toBe(true);
  });

  it('flags name_age_mismatch against policy record', () => {
    const policy: PolicyRecord = {
      policy_number: 'POL-1', plan_code: 'SMART', plan_name: 'Smart', uin: 'U',
      document_filename: 'smart.pdf', member_name: 'Vikram Singh', member_age: 62,
      member_gender: 'M', date_of_birth: '1964-01-01', sum_insured_paise: 50_000_000,
      first_policy_start_date: '2022-01-01', source: 'soap_core', fetched_at: '',
    };
    const sigs = runFraudChecks({
      claim: baseClaim({ patient_name: 'Anita Rao', patient_age: 30 }),
      policy, claimDocuments: [], allDocuments: [], allClaims: [], lineItems: [],
    });
    expect(sigs.some((s) => s.flag_type === 'name_age_mismatch')).toBe(true);
  });
});

describe('SOAP 1.1 Client Session Expiry, Retry & Idempotency', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('re-logs in on SESSION_EXPIRED and reuses exact RequestId on SubmitClaimDecision', async () => {
    const seenRequestIds: string[] = [];
    let callCount = 0;

    globalThis.fetch = vi.fn(async (_url: any, init: any) => {
      callCount++;
      const body = String(init?.body || '');
      if (body.includes('<tns:Login>')) {
        return new Response(
          `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:core="http://starrhealth.example/core/v1"><soapenv:Body><core:LoginResponse><core:SessionToken>tok-${callCount}</core:SessionToken><core:ExpiresInSeconds>300</core:ExpiresInSeconds></core:LoginResponse></soapenv:Body></soapenv:Envelope>`,
          { status: 200 }
        );
      }
      const reqIdMatch = body.match(/<tns:RequestId>([^<]+)<\/tns:RequestId>/);
      if (reqIdMatch) seenRequestIds.push(reqIdMatch[1]);

      if (seenRequestIds.length === 1) {
        return new Response(
          `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><soapenv:Fault><faultcode>SESSION_EXPIRED</faultcode><faultstring>Session expired</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>`,
          { status: 500 }
        );
      }
      return new Response(
        `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:core="http://starrhealth.example/core/v1"><soapenv:Body><core:SubmitClaimDecisionResponse><core:ReferenceNumber>REF-999</core:ReferenceNumber><core:Status>ACCEPTED</core:Status></core:SubmitClaimDecisionResponse></soapenv:Body></soapenv:Envelope>`,
        { status: 200 }
      );
    }) as any;

    const client = new StarrSoapClient({
      baseUrl: 'https://example.test',
      endpointPath: '/core',
      namespace: 'http://starrhealth.example/core/v1',
      username: 'u',
      password: 'p',
      timeoutMs: 5000,
      maxRetries: 2,
    });

    const resp = await client.submitClaimDecision({
      claimId: 'CLM001',
      decision: 'approve',
      payableAmountInr: 51300,
      remarks: 'OK',
      requestId: 'fixed-req-id-123',
    });

    expect(resp.referenceNumber).toBe('REF-999');
    expect(seenRequestIds).toEqual(['fixed-req-id-123', 'fixed-req-id-123']);
  });

  it('retries on SYSTEM_BUSY with backoff and succeeds', async () => {
    let attempts = 0;
    globalThis.fetch = vi.fn(async (_url: any, init: any) => {
      const body = String(init?.body || '');
      if (body.includes('<tns:Login>')) {
        return new Response(
          `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:core="http://starrhealth.example/core/v1"><soapenv:Body><core:LoginResponse><core:SessionToken>tok-ok</core:SessionToken><core:ExpiresInSeconds>300</core:ExpiresInSeconds></core:LoginResponse></soapenv:Body></soapenv:Envelope>`,
          { status: 200 }
        );
      }
      attempts++;
      if (attempts === 1) {
        return new Response(
          `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><soapenv:Fault><faultcode>SYSTEM_BUSY</faultcode><faultstring>Try again</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>`,
          { status: 503 }
        );
      }
      return new Response(
        `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:core="http://starrhealth.example/core/v1"><soapenv:Body><core:GetClaimStatusResponse><core:Status>ACCEPTED</core:Status><core:ReferenceNumber>REF-1</core:ReferenceNumber><core:PayableAmount>25000</core:PayableAmount></core:GetClaimStatusResponse></soapenv:Body></soapenv:Envelope>`,
        { status: 200 }
      );
    }) as any;

    const client = new StarrSoapClient({
      baseUrl: 'https://example.test',
      endpointPath: '/core',
      namespace: 'http://starrhealth.example/core/v1',
      username: 'u',
      password: 'p',
      timeoutMs: 5000,
      maxRetries: 2,
    });

    const status = await client.getClaimStatus('CLM002');
    expect(status.referenceNumber).toBe('REF-1');
    expect(attempts).toBe(2);
  });
});
