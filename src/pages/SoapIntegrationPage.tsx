import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Cable, Search } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { PolicyRecord, SoapSubmission } from '../types';
import { StatusText } from '../components/StatusText';
import { formatDateTime, formatInrFromPaise } from '../utils/format';

export function SoapIntegrationPage() {
  const queryClient = useQueryClient();
  const [policyInput, setPolicyInput] = useState('STH2400074');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [fetchedPolicy, setFetchedPolicy] = useState<PolicyRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const { data } = useQuery({
    queryKey: ['soap-status'],
    queryFn: () =>
      apiRequest<{
        connection: { active: boolean; expiresAt: string | null; endpoint: string; configured: boolean };
        submissions: SoapSubmission[];
      }>('/soap/status'),
  });

  const handleTestLogin = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiRequest<{ success: boolean; expires_in_seconds: number }>('/soap/login-test', {
        method: 'POST',
      });
      setMsg({
        type: 'ok',
        text: `SOAP Login succeeded. Session token cached on server (expires in ${res.expires_in_seconds}s).`,
      });
      await queryClient.invalidateQueries({ queryKey: ['soap-status'] });
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message || 'SOAP login failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policyInput.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiRequest<{ policy: PolicyRecord }>(
        `/soap/policy/${encodeURIComponent(policyInput.trim())}`,
        { method: 'POST' }
      );
      setFetchedPolicy(res.policy);
      setMsg({ type: 'ok', text: `Policy ${res.policy.policy_number} fetched from core system.` });
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message || 'GetPolicy failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#122625]">
            Core System Integration (SOAP 1.1)
          </h1>
          <p className="text-sm text-[#4b6160]">
            Endpoint: <span className="font-mono">{data?.connection.endpoint || '—'}</span> · Session caching, auto re-login on expiry, exponential backoff, and RequestId idempotency.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={handleTestLogin}
          className="inline-flex items-center gap-2 rounded-full bg-[#133a34] px-4 py-2 text-xs font-medium text-white hover:bg-[#0c2622] cursor-pointer"
        >
          <Cable className="h-3.5 w-3.5" />
          Test SOAP Login
        </button>
      </div>

      {!data?.connection.configured && (
        <div className="rounded-xl border border-[#f2d69b] bg-[#fdf5e3] px-4 py-3 text-xs text-[#94600e]">
          Server-side SOAP credentials are not currently configured. Set <span className="font-mono">SOAP_USERNAME</span> and <span className="font-mono">SOAP_PASSWORD</span> in your environment secrets to connect live.
        </div>
      )}

      {msg && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs ${
            msg.type === 'ok'
              ? 'border-[#b9dfd2] bg-[#e7f4ef] text-[#166550]'
              : 'border-[#f2cbc8] bg-[#fceceb] text-[#a12c24]'
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#122625]">Session Status</h2>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-[#6d8281]">Server credentials</span>
              <span className="font-medium text-[#122625]">
                {data?.connection.configured ? 'Configured' : 'Not configured'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#6d8281]">Session cache</span>
              <span className="font-medium text-[#122625]">
                {data?.connection.active ? 'Active' : 'Idle / expired'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#6d8281]">Expires at</span>
              <span className="font-mono text-[#122625]">
                {formatDateTime(data?.connection.expiresAt)}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#122625]">GetPolicy Lookup</h2>
          <form onSubmit={handleLookup} className="flex gap-2">
            <input
              type="text"
              value={policyInput}
              onChange={(e) => setPolicyInput(e.target.value)}
              placeholder="STH2400074"
              className="flex-1 rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs font-mono"
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#133a34] px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              Fetch
            </button>
          </form>
          {fetchedPolicy && (
            <div className="rounded-xl bg-[#f5f8f8] p-3 text-xs grid grid-cols-2 gap-2">
              <div><span className="text-[#6d8281]">Member:</span> {fetchedPolicy.member_name}</div>
              <div><span className="text-[#6d8281]">Plan:</span> {fetchedPolicy.plan_code}</div>
              <div><span className="text-[#6d8281]">Age:</span> {fetchedPolicy.member_age}</div>
              <div><span className="text-[#6d8281]">SI:</span> {formatInrFromPaise(fetchedPolicy.sum_insured_paise)}</div>
              <div className="col-span-2"><span className="text-[#6d8281]">First Start Date:</span> <span className="font-mono">{fetchedPolicy.first_policy_start_date}</span></div>
            </div>
          )}
        </div>
      </div>

      {/* Submissions Log */}
      <div className="rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-[#e8f0ef]">
          <h2 className="text-sm font-semibold text-[#122625]">Submission & Idempotency Log</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#e8f0ef] text-[#6d8281]">
                <th className="py-3 pl-6 pr-3">Claim</th>
                <th className="py-3 px-3">RequestId</th>
                <th className="py-3 px-3">Decision</th>
                <th className="py-3 px-3 text-right">Payable</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3">Reference</th>
                <th className="py-3 pl-3 pr-6">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef3f3]">
              {(data?.submissions ?? []).map((s) => (
                <tr key={s.id}>
                  <td className="py-3 pl-6 pr-3 font-mono font-medium">{s.claim_id}</td>
                  <td className="py-3 px-3 font-mono text-[#6d8281]">{s.request_id.slice(0, 12)}…</td>
                  <td className="py-3 px-3">{s.decision || '—'}</td>
                  <td className="py-3 px-3 text-right font-mono">{s.payable_amount_inr ?? '—'}</td>
                  <td className="py-3 px-3"><StatusText status={s.status} /></td>
                  <td className="py-3 px-3 font-mono">{s.reference_number || '—'}</td>
                  <td className="py-3 pl-3 pr-6 text-[#6d8281]">{formatDateTime(s.updated_at)}</td>
                </tr>
              ))}
              {data && data.submissions.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[#6d8281]">
                    No SOAP claim decisions submitted yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
