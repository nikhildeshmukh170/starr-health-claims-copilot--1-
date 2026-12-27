import { XMLParser } from 'fast-xml-parser';
import type { Decision, PlanCode, PolicyRecord } from '../../types.js';

export interface SoapConfig {
  baseUrl: string;
  endpointPath: string;
  namespace: string;
  username: string;
  password: string;
  timeoutMs: number;
  maxRetries: number;
}

export function getSoapConfigFromEnv(): SoapConfig {
  return {
    baseUrl: process.env.SOAP_BASE_URL || 'https://d1zpa9eaxy19y4.cloudfront.net',
    endpointPath: process.env.SOAP_ENDPOINT_PATH || '/core',
    namespace: process.env.SOAP_NAMESPACE || 'http://starrhealth.example/core/v1',
    username: process.env.SOAP_USERNAME || '',
    password: process.env.SOAP_PASSWORD || '',
    timeoutMs: Number(process.env.SOAP_TIMEOUT_MS || '15000'),
    maxRetries: 3,
  };
}

function escapeXml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export class SoapError extends Error {
  constructor(
    public code: string,
    message: string,
    public rawXml?: string
  ) {
    super(message);
    this.name = 'SoapError';
  }
}

export interface SubmitDecisionParams {
  claimId: string;
  decision: Decision;
  payableAmountInr: number;
  remarks: string;
  requestId: string; // MUST remain identical on retries for idempotency!
}

export interface SubmitDecisionResponse {
  referenceNumber: string;
  status: string;
  rawXml: string;
}

export interface ClaimStatusResponse {
  status: string;
  referenceNumber: string | null;
  payableAmountInr: number | null;
  rawXml: string;
}

export class StarrSoapClient {
  private sessionToken: string | null = null;
  private sessionExpiresAt = 0;
  private readonly parser = new XMLParser({
    ignoreAttributes: true,
    removeNSPrefix: true,
    parseTagValue: false,
  });

  constructor(private readonly config: SoapConfig = getSoapConfigFromEnv()) {}

  public isConfigured(): boolean {
    return Boolean(this.config.baseUrl && this.config.username && this.config.password);
  }

  public getEndpointUrl(): string {
    return `${this.config.baseUrl.replace(/\/+$/, '')}/${this.config.endpointPath.replace(/^\/+/, '')}`;
  }

  public getSessionMeta(): { active: boolean; expiresAt: string | null; endpoint: string; configured: boolean } {
    const active = Boolean(this.sessionToken && Date.now() < this.sessionExpiresAt);
    return {
      active,
      expiresAt: active ? new Date(this.sessionExpiresAt).toISOString() : null,
      endpoint: this.getEndpointUrl(),
      configured: this.isConfigured(),
    };
  }

  public buildEnvelope(operation: string, innerXml: string): string {
    return `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tns="${escapeXml(this.config.namespace)}"><soap:Body><tns:${operation}>${innerXml}</tns:${operation}></soap:Body></soap:Envelope>`;
  }

  private async sendSoap(operation: string, innerXml: string): Promise<{ parsed: any; rawXml: string }> {
    const body = this.buildEnvelope(operation, innerXml);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);

    try {
      const res = await fetch(this.getEndpointUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
          SOAPAction: `"${this.config.namespace}/${operation}"`,
        },
        body,
        signal: controller.signal,
      });

      const rawXml = await res.text();
      const parsed = this.parser.parse(rawXml);
      const bodyObj = parsed?.Envelope?.Body;

      if (bodyObj?.Fault) {
        const faultCode =
          bodyObj.Fault.faultcode || bodyObj.Fault.Code?.Value || 'SOAP_FAULT';
        const faultMsg =
          bodyObj.Fault.faultstring || bodyObj.Fault.Reason?.Text || 'SOAP Fault returned';
        throw new SoapError(String(faultCode), String(faultMsg), rawXml);
      }

      if (!res.ok) {
        throw new SoapError(`HTTP_${res.status}`, `SOAP endpoint returned HTTP ${res.status}`, rawXml);
      }

      return { parsed, rawXml };
    } catch (err: any) {
      if (err instanceof SoapError) throw err;
      if (err?.name === 'AbortError') {
        throw new SoapError('TIMEOUT', `SOAP ${operation} timed out after ${this.config.timeoutMs}ms`);
      }
      throw new SoapError('NETWORK_ERROR', err?.message || `Failed to reach SOAP endpoint`);
    } finally {
      clearTimeout(timer);
    }
  }

  public async login(forceRefresh = false): Promise<{ sessionToken: string; expiresInSeconds: number }> {
    if (!this.isConfigured()) {
      throw new SoapError(
        'NOT_CONFIGURED',
        'SOAP credentials are not configured on the server (set SOAP_USERNAME and SOAP_PASSWORD).'
      );
    }
    if (!forceRefresh && this.sessionToken && Date.now() < this.sessionExpiresAt - 15_000) {
      return {
        sessionToken: this.sessionToken,
        expiresInSeconds: Math.max(0, Math.round((this.sessionExpiresAt - Date.now()) / 1000)),
      };
    }

    const inner = `<tns:Username>${escapeXml(this.config.username)}</tns:Username><tns:Password>${escapeXml(this.config.password)}</tns:Password>`;
    const { parsed } = await this.sendSoap('Login', inner);
    const resp = parsed?.Envelope?.Body?.LoginResponse;
    const token = resp?.SessionToken;
    const ttl = Number(resp?.ExpiresInSeconds || '300');

    if (!token) {
      throw new SoapError('INVALID_LOGIN_RESPONSE', 'SOAP Login response did not contain SessionToken');
    }

    this.sessionToken = String(token);
    this.sessionExpiresAt = Date.now() + ttl * 1000;
    return { sessionToken: this.sessionToken, expiresInSeconds: ttl };
  }

  private async callWithSessionAndRetry<T>(
    operation: string,
    fn: (token: string) => Promise<T>
  ): Promise<T> {
    let reLoggedIn = false;
    let attempt = 0;

    while (true) {
      attempt += 1;
      const { sessionToken } = await this.login(false);
      try {
        return await fn(sessionToken);
      } catch (err: any) {
        const msg = `${err?.code || ''} ${err?.message || ''}`.toUpperCase();
        const isSessionExpired =
          msg.includes('SESSION_EXPIRED') || msg.includes('INVALID_SESSION') || msg.includes('EXPIRED');
        const isBusy = msg.includes('SYSTEM_BUSY') || msg.includes('HTTP_503') || msg.includes('HTTP_429');

        if (isSessionExpired && !reLoggedIn) {
          reLoggedIn = true;
          this.sessionToken = null;
          this.sessionExpiresAt = 0;
          await this.login(true);
          continue;
        }

        if (isBusy && attempt <= this.config.maxRetries) {
          const delayMs = 400 * Math.pow(2, attempt - 1);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }

        throw err;
      }
    }
  }

  public async getPolicy(policyNumber: string): Promise<{ policy: PolicyRecord; rawXml: string }> {
    return this.callWithSessionAndRetry('GetPolicy', async (token) => {
      const inner = `<tns:SessionToken>${escapeXml(token)}</tns:SessionToken><tns:PolicyNumber>${escapeXml(policyNumber)}</tns:PolicyNumber>`;
      const { parsed, rawXml } = await this.sendSoap('GetPolicy', inner);
      const p = parsed?.Envelope?.Body?.GetPolicyResponse?.Policy;
      if (!p) {
        throw new SoapError('POLICY_NOT_FOUND', `Policy ${policyNumber} not found in core system`, rawXml);
      }

      const rawPlan = String(p.Plan || 'SMART').toUpperCase();
      const planCode: PlanCode =
        rawPlan === 'SENIOR' ? 'SENIOR' : rawPlan === 'FAMILY' ? 'FAMILY' : 'SMART';

      const docMap: Record<PlanCode, { name: string; uin: string; file: string }> = {
        SMART: { name: 'Starr Smart Health', uin: 'STHHLIP26001V05', file: 'smart_policy_wording.pdf' },
        FAMILY: { name: 'Starr Family Floater', uin: 'STHHLIP26001V06', file: 'family_policy_wording.pdf' },
        SENIOR: { name: 'Starr Senior Care', uin: 'STHHLIP26001V06', file: 'senior_policy_wording.pdf' },
      };

      const meta = docMap[planCode];
      const policy: PolicyRecord = {
        policy_number: String(p.PolicyNumber || policyNumber),
        plan_code: planCode,
        plan_name: meta.name,
        uin: meta.uin,
        document_filename: meta.file,
        member_name: p.MemberName ? String(p.MemberName) : null,
        member_age: p.Age !== undefined ? Number(p.Age) : null,
        member_gender: p.Gender ? String(p.Gender) : null,
        date_of_birth: p.DateOfBirth ? String(p.DateOfBirth) : null,
        sum_insured_paise: p.SumInsured !== undefined ? Math.round(Number(p.SumInsured) * 100) : null,
        first_policy_start_date: p.FirstPolicyStartDate ? String(p.FirstPolicyStartDate) : null,
        source: 'soap_core',
        fetched_at: new Date().toISOString(),
      };
      return { policy, rawXml };
    });
  }

  public async submitClaimDecision(params: SubmitDecisionParams): Promise<SubmitDecisionResponse> {
    // Idempotency invariant: ALWAYS reuse the caller-supplied RequestId across retries/re-logins.
    return this.callWithSessionAndRetry('SubmitClaimDecision', async (token) => {
      const inner =
        `<tns:SessionToken>${escapeXml(token)}</tns:SessionToken>` +
        `<tns:ClaimId>${escapeXml(params.claimId)}</tns:ClaimId>` +
        `<tns:Decision>${escapeXml(params.decision)}</tns:Decision>` +
        `<tns:PayableAmount>${escapeXml(String(Math.round(params.payableAmountInr)))}</tns:PayableAmount>` +
        `<tns:Remarks>${escapeXml(params.remarks)}</tns:Remarks>` +
        `<tns:RequestId>${escapeXml(params.requestId)}</tns:RequestId>`;

      const { parsed, rawXml } = await this.sendSoap('SubmitClaimDecision', inner);
      const resp = parsed?.Envelope?.Body?.SubmitClaimDecisionResponse;
      if (!resp?.ReferenceNumber) {
        throw new SoapError(
          'UNCONFIRMED_SUBMISSION',
          'SOAP response did not include a ReferenceNumber confirmation',
          rawXml
        );
      }

      return {
        referenceNumber: String(resp.ReferenceNumber),
        status: String(resp.Status || 'ACCEPTED'),
        rawXml,
      };
    });
  }

  public async getClaimStatus(claimId: string): Promise<ClaimStatusResponse> {
    return this.callWithSessionAndRetry('GetClaimStatus', async (token) => {
      const inner =
        `<tns:SessionToken>${escapeXml(token)}</tns:SessionToken>` +
        `<tns:ClaimId>${escapeXml(claimId)}</tns:ClaimId>`;
      const { parsed, rawXml } = await this.sendSoap('GetClaimStatus', inner);
      const resp = parsed?.Envelope?.Body?.GetClaimStatusResponse;
      return {
        status: String(resp?.Status || 'UNKNOWN'),
        referenceNumber: resp?.ReferenceNumber ? String(resp.ReferenceNumber) : null,
        payableAmountInr:
          resp?.PayableAmount !== undefined && resp?.PayableAmount !== ''
            ? Number(resp.PayableAmount)
            : null,
        rawXml,
      };
    });
  }
}

export const soapClient = new StarrSoapClient();
