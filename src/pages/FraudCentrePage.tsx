import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { FraudSignal } from '../types';
import { formatDateTime, formatFlagLabel } from '../utils/format';

export function FraudCentrePage() {
  const queryClient = useQueryClient();
  const [flagFilter, setFlagFilter] = useState('');
  const [showResolved, setShowResolved] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['fraud-signals', flagFilter, showResolved],
    queryFn: () => {
      const p = new URLSearchParams();
      if (flagFilter) p.set('flag_type', flagFilter);
      if (showResolved) p.set('resolved', 'true');
      return apiRequest<{ items: FraudSignal[] }>(`/fraud/signals?${p.toString()}`);
    },
  });

  const handleResolve = async (id: string) => {
    if (reason.trim().length < 4) return;
    await apiRequest(`/fraud/signals/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    setResolvingId(null);
    setReason('');
    await queryClient.invalidateQueries({ queryKey: ['fraud-signals'] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#122625]">Fraud & Risk Centre</h1>
          <p className="text-sm text-[#4b6160]">
            Deterministic quality and cross-claim fraud signals. Signals never auto-reject claims; they escalate for officer review.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={flagFilter}
            onChange={(e) => setFlagFilter(e.target.value)}
            className="rounded-lg border border-[#d4e1e0] bg-white px-3 py-2 text-xs text-[#122625]"
          >
            <option value="">All signal types</option>
            <option value="duplicate_bill">Duplicate bill</option>
            <option value="impossible_dates">Impossible dates</option>
            <option value="total_mismatch">Total mismatch</option>
            <option value="name_age_mismatch">Name/age mismatch</option>
          </select>
          <label className="inline-flex items-center gap-2 rounded-lg border border-[#d4e1e0] bg-white px-3 py-2 text-xs text-[#4b6160] cursor-pointer">
            <input
              type="checkbox"
              checked={showResolved}
              onChange={(e) => setShowResolved(e.target.checked)}
            />
            Show resolved
          </label>
        </div>
      </div>

      <div className="space-y-3">
        {isLoading && (
          <div className="rounded-2xl border border-[#d4e1e0] bg-white p-8 text-center text-sm text-[#6d8281]">
            Loading signals…
          </div>
        )}
        {(data?.items ?? []).map((sig) => (
          <div key={sig.id} className="rounded-2xl border border-[#d4e1e0] bg-white p-5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                {sig.resolved ? (
                  <CheckCircle2 className="h-4 w-4 text-[#166550]" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-[#a12c24]" />
                )}
                <Link
                  to={`/claims/${encodeURIComponent(sig.claim_id)}`}
                  className="font-mono font-semibold text-[#133a34] hover:underline"
                >
                  {sig.claim_id}
                </Link>
                <span className="text-[#6d8281]">·</span>
                <span className="font-medium text-[#122625]">{formatFlagLabel(sig.flag_type)}</span>
                <span className="text-[#6d8281]">·</span>
                <span className="capitalize text-[#a12c24]">{sig.severity}</span>
                {sig.related_claim_id && (
                  <>
                    <span className="text-[#6d8281]">·</span>
                    <Link
                      to={`/claims/${encodeURIComponent(sig.related_claim_id)}`}
                      className="font-mono text-[#1b4f6e] hover:underline"
                    >
                      Related: {sig.related_claim_id}
                    </Link>
                  </>
                )}
              </div>
              <span className="text-[11px] text-[#6d8281]">{formatDateTime(sig.created_at)}</span>
            </div>

            <p className="text-sm font-medium text-[#122625]">{sig.title}</p>
            <p className="text-xs text-[#4b6160]">{sig.evidence}</p>

            {sig.resolved ? (
              <p className="text-xs text-[#166550]">Resolved by {sig.resolved_by}</p>
            ) : resolvingId === sig.id ? (
              <div className="flex flex-wrap gap-2 pt-2">
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Mandatory resolution rationale…"
                  className="flex-1 min-w-[200px] rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => handleResolve(sig.id)}
                  className="rounded-lg bg-[#133a34] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                >
                  Confirm Resolve
                </button>
                <button
                  type="button"
                  onClick={() => { setResolvingId(null); setReason(''); }}
                  className="rounded-lg border border-[#d4e1e0] px-3 py-1.5 text-xs text-[#4b6160] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setResolvingId(sig.id)}
                  className="rounded-lg border border-[#d4e1e0] px-3 py-1.5 text-xs font-medium text-[#122625] hover:bg-[#f5f8f8] cursor-pointer"
                >
                  Mark Reviewed / Resolve
                </button>
              </div>
            )}
          </div>
        ))}
        {data && data.items.length === 0 && (
          <div className="rounded-2xl border border-[#d4e1e0] bg-white p-10 text-center text-sm text-[#6d8281]">
            No fraud signals match the current filter.
          </div>
        )}
      </div>
    </div>
  );
}
