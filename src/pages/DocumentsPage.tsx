import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, RefreshCw } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { ClaimSummary, ProcessingJob } from '../types';
import { StatusText } from '../components/StatusText';
import { formatDateTime } from '../utils/format';

export function DocumentsPage() {
  const queryClient = useQueryClient();

  const { data: jobsData, isLoading } = useQuery({
    queryKey: ['jobs'],
    queryFn: () => apiRequest<{ items: ProcessingJob[] }>('/jobs'),
    refetchInterval: 4000,
  });

  const { data: queuedClaims } = useQuery({
    queryKey: ['queued-claims'],
    queryFn: () => apiRequest<{ items: ClaimSummary[]; total: number }>('/claims?status=queued&page_size=20'),
  });

  const triggerProcess = async (claimId: string) => {
    await apiRequest(`/claims/${encodeURIComponent(claimId)}/process`, { method: 'POST' });
    await queryClient.invalidateQueries({ queryKey: ['jobs'] });
    await queryClient.invalidateQueries({ queryKey: ['queued-claims'] });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#122625]">
            Document Intelligence & Processing Jobs
          </h1>
          <p className="text-sm text-[#4b6160]">
            Asynchronous ingestion pipeline tracking page classification, OCR extraction, retries, and dead-letter failures.
          </p>
        </div>
        <button
          type="button"
          onClick={() => queryClient.invalidateQueries({ queryKey: ['jobs'] })}
          className="inline-flex items-center gap-2 rounded-full border border-[#d4e1e0] bg-white px-4 py-2 text-xs font-medium text-[#122625] hover:bg-[#f5f8f8] cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Queue
        </button>
      </div>

      {/* Pending ingestion claims */}
      <div className="rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-[#e8f0ef] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#122625]">
            Claims Awaiting OCR Extraction ({queuedClaims?.total ?? 0})
          </h2>
        </div>
        <div className="divide-y divide-[#eef3f3] max-h-72 overflow-y-auto">
          {(queuedClaims?.items ?? []).map((claim) => (
            <div key={claim.id} className="flex items-center justify-between px-6 py-3 text-xs">
              <div className="flex items-center gap-3">
                <Link to={`/claims/${encodeURIComponent(claim.id)}`} className="font-mono font-semibold text-[#133a34] hover:underline">
                  {claim.id}
                </Link>
                <span className="font-mono text-[#6d8281]">{claim.policy_number}</span>
                <span className="text-[#4b6160]">{claim.document_count ?? 0} files</span>
              </div>
              <button
                type="button"
                onClick={() => triggerProcess(claim.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#133a34] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0c2622] cursor-pointer"
              >
                <Play className="h-3 w-3" />
                Queue Extraction
              </button>
            </div>
          ))}
          {queuedClaims && queuedClaims.items.length === 0 && (
            <p className="px-6 py-8 text-center text-xs text-[#6d8281]">All claims have been queued or processed.</p>
          )}
        </div>
      </div>

      {/* Persistent Jobs Table */}
      <div className="rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-[#e8f0ef]">
          <h2 className="text-sm font-semibold text-[#122625]">Recent Async Jobs</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#e8f0ef] text-[#6d8281]">
                <th className="py-3 pl-6 pr-3">Job ID</th>
                <th className="py-3 px-3">Claim</th>
                <th className="py-3 px-3">Stage</th>
                <th className="py-3 px-3">Progress</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3">Attempts</th>
                <th className="py-3 px-3">Updated</th>
                <th className="py-3 pl-3 pr-6">Last Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef3f3]">
              {isLoading && (
                <tr><td colSpan={8} className="py-8 text-center text-[#6d8281]">Loading jobs…</td></tr>
              )}
              {(jobsData?.items ?? []).map((job) => (
                <tr key={job.id}>
                  <td className="py-3 pl-6 pr-3 font-mono text-[#6d8281]">{job.id.slice(0, 8)}</td>
                  <td className="py-3 px-3 font-mono font-medium">
                    <Link to={`/claims/${encodeURIComponent(job.claim_id)}`} className="text-[#133a34] hover:underline">
                      {job.claim_id}
                    </Link>
                  </td>
                  <td className="py-3 px-3 text-[#4b6160]">{job.current_stage}</td>
                  <td className="py-3 px-3 font-mono tabular-nums">{job.progress_pct}%</td>
                  <td className="py-3 px-3"><StatusText status={job.status} /></td>
                  <td className="py-3 px-3 font-mono tabular-nums">{job.attempt_count}/{job.max_attempts}</td>
                  <td className="py-3 px-3 text-[#6d8281]">{formatDateTime(job.updated_at)}</td>
                  <td className="py-3 pl-3 pr-6 text-[#a12c24] max-w-xs truncate">{job.last_error || '—'}</td>
                </tr>
              ))}
              {jobsData && jobsData.items.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#6d8281]">
                    No background jobs executed yet. Queue a claim above or upload documents to run the async worker.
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
