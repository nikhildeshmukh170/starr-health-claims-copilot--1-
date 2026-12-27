import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, FileUp, Search, X } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { ClaimSummary } from '../types';
import { DecisionText, StatusText } from '../components/StatusText';
import { formatDateShort, formatFlagLabel, formatInrFromPaise } from '../utils/format';

export function ClaimsQueuePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const [q, setQ] = useState(searchParams.get('q') || '');
  const [status, setStatus] = useState('');
  const [decision, setDecision] = useState('');
  const [fraud, setFraud] = useState('');
  const [claimType, setClaimType] = useState('');
  const [rulesVersion, setRulesVersion] = useState('');
  const [sort, setSort] = useState('submitted_desc');
  const [page, setPage] = useState(1);
  const [uploadOpen, setUploadOpen] = useState(searchParams.get('upload') === '1');

  // Upload form state
  const [policyNumber, setPolicyNumber] = useState('STH2400074');
  const [claimIdInput, setClaimIdInput] = useState('');
  const [network, setNetwork] = useState<'true' | 'false' | 'unknown'>('true');
  const [admissionDate, setAdmissionDate] = useState('');
  const [dischargeDate, setDischargeDate] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  useEffect(() => {
    const paramQ = searchParams.get('q');
    if (paramQ !== null) setQ(paramQ);
  }, [searchParams]);

  const { data, isLoading } = useQuery({
    queryKey: ['claims', q, status, decision, fraud, claimType, rulesVersion, sort, page],
    queryFn: () => {
      const p = new URLSearchParams({ page: String(page), page_size: '15', sort });
      if (q) p.set('q', q);
      if (status) p.set('status', status);
      if (decision) p.set('decision', decision);
      if (fraud) p.set('fraud', fraud);
      if (claimType) p.set('claim_type', claimType);
      if (rulesVersion) p.set('rules_version', rulesVersion);
      return apiRequest<{
        items: ClaimSummary[];
        total: number;
        page: number;
        total_pages: number;
      }>(`/claims?${p.toString()}`);
    },
  });

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError(null);
    if (files.length === 0) {
      setUploadError('Attach at least one PDF, JPG, or PNG claim document.');
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      if (claimIdInput.trim()) fd.append('claim_id', claimIdInput.trim());
      fd.append('policy_number', policyNumber.trim());
      fd.append('network', network);
      if (admissionDate) fd.append('admission_date', admissionDate);
      if (dischargeDate) fd.append('discharge_date', dischargeDate);
      if (diagnosis) fd.append('diagnosis', diagnosis);
      for (const f of files) fd.append('files', f);

      const res = await apiRequest<{ claim: ClaimSummary }>('/claims', {
        method: 'POST',
        body: fd,
      });
      await queryClient.invalidateQueries({ queryKey: ['claims'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setUploadOpen(false);
      setSearchParams({});
      navigate(`/claims/${encodeURIComponent(res.claim.id)}`);
    } catch (err: any) {
      setUploadError(err?.message || 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#122625]">Claims Queue</h1>
          <p className="text-sm text-[#4b6160]">
            {data?.total ?? '—'} claims indexed · Search, filter by policy version or fraud signal, and open split-screen review.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setUploadOpen(true)}
          className="inline-flex items-center gap-2 rounded-full bg-[#133a34] px-4 py-2 text-xs font-medium text-white hover:bg-[#0c2622] cursor-pointer whitespace-nowrap"
        >
          <FileUp className="h-3.5 w-3.5" />
          New Claim & Upload Docs
        </button>
      </div>

      {/* Filter Bar */}
      <div className="rounded-2xl border border-[#d4e1e0] bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="h-4 w-4 text-[#6d8281] absolute left-3 top-2.5" />
          <input
            type="text"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Claim ID, policy number, or patient…"
            className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] pl-9 pr-3 py-2 text-xs text-[#122625] focus:bg-white"
          />
        </div>
        <select
          value={status}
          onChange={(e) => { setStatus(e.target.value); setPage(1); }}
          className="rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs text-[#122625]"
        >
          <option value="">All statuses</option>
          <option value="queued">Queued</option>
          <option value="processing">Processing</option>
          <option value="ready">Ready</option>
          <option value="reviewed">Reviewed</option>
          <option value="submitted">Submitted</option>
          <option value="failed">Failed</option>
        </select>
        <select
          value={decision}
          onChange={(e) => { setDecision(e.target.value); setPage(1); }}
          className="rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs text-[#122625]"
        >
          <option value="">All decisions</option>
          <option value="approve">Approve</option>
          <option value="partial">Partial</option>
          <option value="query">Query</option>
          <option value="reject">Reject</option>
        </select>
        <select
          value={fraud}
          onChange={(e) => { setFraud(e.target.value); setPage(1); }}
          className="rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs text-[#122625]"
        >
          <option value="">All fraud states</option>
          <option value="flagged">Any fraud flag</option>
          <option value="duplicate_bill">Duplicate bill</option>
          <option value="impossible_dates">Impossible dates</option>
          <option value="total_mismatch">Total mismatch</option>
          <option value="name_age_mismatch">Name/age mismatch</option>
        </select>
        <select
          value={claimType}
          onChange={(e) => { setClaimType(e.target.value); setPage(1); }}
          className="rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs text-[#122625]"
        >
          <option value="">All claim types</option>
          <option value="inpatient">Inpatient</option>
          <option value="daycare">Day-care</option>
        </select>
        <div className="flex gap-2">
          <select
            value={rulesVersion}
            onChange={(e) => { setRulesVersion(e.target.value); setPage(1); }}
            className="flex-1 rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-2.5 py-2 text-xs text-[#122625]"
          >
            <option value="">All versions</option>
            <option value="v1">v1</option>
            <option value="v2">v2 (M7)</option>
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="flex-1 rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-2.5 py-2 text-xs text-[#122625]"
          >
            <option value="submitted_desc">Newest</option>
            <option value="submitted_asc">Oldest</option>
            <option value="priority">Priority</option>
            <option value="billed_desc">Highest bill</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#e8f0ef] text-[11px] font-medium text-[#6d8281]">
                <th className="py-3 pl-5 pr-3">Claim ID</th>
                <th className="py-3 px-3">Policy</th>
                <th className="py-3 px-3">Patient</th>
                <th className="py-3 px-3">Admission</th>
                <th className="py-3 px-3">Type / Rules</th>
                <th className="py-3 px-3">Signals</th>
                <th className="py-3 px-3 text-right">Billed</th>
                <th className="py-3 px-3 text-right">Payable</th>
                <th className="py-3 px-3">Decision</th>
                <th className="py-3 pl-3 pr-5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef3f3] text-[13px]">
              {isLoading && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-sm text-[#6d8281]">
                    Loading claims queue…
                  </td>
                </tr>
              )}
              {(data?.items ?? []).map((claim) => (
                <tr
                  key={claim.id}
                  onClick={() => navigate(`/claims/${encodeURIComponent(claim.id)}`)}
                  className="hover:bg-[#f6fafa] cursor-pointer transition-colors"
                >
                  <td className="py-3 pl-5 pr-3 font-mono font-medium text-[#122625] whitespace-nowrap">
                    {claim.id}
                  </td>
                  <td className="py-3 px-3 font-mono text-xs text-[#4b6160] whitespace-nowrap">
                    {claim.policy_number}
                  </td>
                  <td className="py-3 px-3 text-[#4b6160] max-w-[160px] truncate">
                    {claim.patient_name || <span className="text-[#8ba09f]">Unextracted</span>}
                  </td>
                  <td className="py-3 px-3 font-mono text-xs text-[#4b6160] whitespace-nowrap">
                    {formatDateShort(claim.admission_date)}
                  </td>
                  <td className="py-3 px-3 text-xs text-[#4b6160] whitespace-nowrap">
                    {claim.claim_type || '—'} · {claim.rules_version || '—'}
                  </td>
                  <td className="py-3 px-3 text-xs text-[#a12c24] whitespace-nowrap">
                    {claim.fraud_flags.length > 0
                      ? claim.fraud_flags.map(formatFlagLabel).join(', ')
                      : <span className="text-[#8ba09f]">None</span>}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-[#4b6160] whitespace-nowrap">
                    {formatInrFromPaise(claim.total_billed_paise)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono font-medium tabular-nums text-[#122625] whitespace-nowrap">
                    {formatInrFromPaise(claim.final_payable_paise ?? claim.automated_payable_paise)}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <DecisionText decision={claim.final_decision ?? claim.automated_decision} />
                  </td>
                  <td className="py-3 pl-3 pr-5 whitespace-nowrap">
                    <StatusText status={claim.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-[#e8f0ef] px-5 py-3 text-xs text-[#4b6160]">
          <span>
            Page {data?.page ?? 1} of {data?.total_pages ?? 1} · {data?.total ?? 0} total claims
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-[#d4e1e0] px-2.5 py-1.5 disabled:opacity-40 hover:bg-[#f5f8f8] cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={page >= (data?.total_pages ?? 1)}
              onClick={() => setPage((p) => p + 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#d4e1e0] px-2.5 py-1.5 disabled:opacity-40 hover:bg-[#f5f8f8] cursor-pointer"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Multi-Document Upload Modal */}
      {uploadOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0c2622]/35 p-4">
          <div className="w-full max-w-xl rounded-2xl border border-[#d4e1e0] bg-white p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-[#122625]">Create Claim & Upload Documents</h2>
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                className="rounded-lg p-1 text-[#6d8281] hover:bg-[#edf3f3] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleUploadSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#4b6160] mb-1">Claim ID (optional)</label>
                  <input
                    type="text"
                    value={claimIdInput}
                    onChange={(e) => setClaimIdInput(e.target.value)}
                    placeholder="Auto-generated if blank"
                    className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4b6160] mb-1">Policy Number *</label>
                  <input
                    type="text"
                    required
                    value={policyNumber}
                    onChange={(e) => setPolicyNumber(e.target.value)}
                    placeholder="STH2400074"
                    className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4b6160] mb-1">Network Hospital (M7)</label>
                  <select
                    value={network}
                    onChange={(e) => setNetwork(e.target.value as any)}
                    className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs"
                  >
                    <option value="true">Network Hospital (true)</option>
                    <option value="false">Non-Network Hospital (false, +15% in v2)</option>
                    <option value="unknown">Unknown (set by officer)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4b6160] mb-1">Diagnosis (optional)</label>
                  <input
                    type="text"
                    value={diagnosis}
                    onChange={(e) => setDiagnosis(e.target.value)}
                    placeholder="Extracted from docs if blank"
                    className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4b6160] mb-1">Admission Date</label>
                  <input
                    type="date"
                    value={admissionDate}
                    onChange={(e) => setAdmissionDate(e.target.value)}
                    className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4b6160] mb-1">Discharge Date</label>
                  <input
                    type="date"
                    value={dischargeDate}
                    onChange={(e) => setDischargeDate(e.target.value)}
                    className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4b6160] mb-1.5">
                  Claim Documents (PDF, JPG, JPEG, PNG — max 15 MB each) *
                </label>
                <input
                  type="file"
                  multiple
                  accept=".pdf,.jpg,.jpeg,.png"
                  onChange={(e) => setFiles(Array.from(e.target.files || []))}
                  className="w-full rounded-lg border border-dashed border-[#b8cbca] bg-[#f5f8f8] px-3 py-4 text-xs text-[#4b6160]"
                />
                {files.length > 0 && (
                  <p className="mt-1.5 text-xs text-[#166550]">
                    {files.length} file(s) selected: {files.map((f) => f.name).join(', ')}
                  </p>
                )}
              </div>

              {uploadError && (
                <div className="rounded-lg bg-[#fceceb] px-3 py-2 text-xs text-[#a12c24]">
                  {uploadError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setUploadOpen(false)}
                  className="rounded-lg border border-[#d4e1e0] px-4 py-2 text-xs font-medium text-[#4b6160] hover:bg-[#f5f8f8] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="rounded-lg bg-[#133a34] px-4 py-2 text-xs font-medium text-white hover:bg-[#0c2622] disabled:opacity-60 cursor-pointer"
                >
                  {uploading ? 'Uploading & queueing…' : 'Upload & Queue Processing'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
