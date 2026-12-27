import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, CheckCircle2, XCircle } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { EvaluationRun } from '../types';
import { formatDateTime, formatInr } from '../utils/format';

export function EvaluationCentrePage() {
  const queryClient = useQueryClient();
  const [selectedRunIdx, setSelectedRunIdx] = useState(0);
  const [running, setRunning] = useState(false);

  const { data } = useQuery({
    queryKey: ['eval-runs'],
    queryFn: () => apiRequest<{ items: EvaluationRun[] }>('/evals/runs'),
  });

  const runs = data?.items ?? [];
  const activeRun = runs[selectedRunIdx] ?? null;

  const triggerRun = async (mode: 'v1' | 'auto', label: string) => {
    setRunning(true);
    try {
      await apiRequest('/evals/runs', {
        method: 'POST',
        body: JSON.stringify({ name: label, mode }),
      });
      await queryClient.invalidateQueries({ queryKey: ['eval-runs'] });
      setSelectedRunIdx(0);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#122625]">Evaluation Centre</h1>
          <p className="text-sm text-[#4b6160]">
            Compares old rules (v1) baseline against M7 v2 across the actual 20-claim gold set and 8 M7 test cases.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={running}
            onClick={() => triggerRun('v1', 'Baseline v1 Run')}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#d4e1e0] bg-white px-4 py-2 text-xs font-medium text-[#122625] hover:bg-[#f5f8f8] cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" />
            Run v1 Baseline
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => triggerRun('auto', 'M7 v2 Auto-Date Run')}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#133a34] px-4 py-2 text-xs font-medium text-white hover:bg-[#0c2622] cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" />
            Run M7 v2 Evaluation
          </button>
        </div>
      </div>

      {/* Run selector */}
      {runs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {runs.map((r, idx) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelectedRunIdx(idx)}
              className={`rounded-xl border px-4 py-2 text-left text-xs cursor-pointer transition-colors ${
                idx === selectedRunIdx
                  ? 'border-[#133a34] bg-[#133a34] text-white'
                  : 'border-[#d4e1e0] bg-white text-[#122625] hover:bg-[#f5f8f8]'
              }`}
            >
              <p className="font-semibold">{r.name}</p>
              <p className={idx === selectedRunIdx ? 'text-white/75' : 'text-[#6d8281]'}>
                Mode: {r.rules_version} · {formatDateTime(r.created_at)}
              </p>
            </button>
          ))}
        </div>
      )}

      {activeRun && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5">
              <p className="text-xs text-[#4b6160]">Decision Accuracy</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#122625]">
                {(activeRun.decision_accuracy * 100).toFixed(1)}%
              </p>
              <p className="mt-1 text-[11px] text-[#6d8281]">
                {activeRun.gold_count} gold + {activeRun.m7_count} M7 cases
              </p>
            </div>
            <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5">
              <p className="text-xs text-[#4b6160]">Mean Absolute Error</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#122625]">
                {formatInr(activeRun.mean_absolute_error_inr)}
              </p>
              <p className="mt-1 text-[11px] text-[#6d8281]">
                Exact match: {(activeRun.exact_payable_match_rate * 100).toFixed(1)}%
              </p>
            </div>
            <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5">
              <p className="text-xs text-[#4b6160]">Avg Rule Latency</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#122625]">
                {activeRun.avg_latency_ms} ms
              </p>
              <p className="mt-1 text-[11px] text-[#6d8281]">
                Cost/claim: {activeRun.estimated_cost_per_claim_inr !== null ? formatInr(activeRun.estimated_cost_per_claim_inr) : 'Unavailable'}
              </p>
            </div>
            <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5">
              <p className="text-xs text-[#4b6160]">OCR Field F1</p>
              <p className="mt-2 font-mono text-lg font-semibold text-[#6d8281]">
                {activeRun.field_metrics.f1 !== null ? activeRun.field_metrics.f1.toFixed(2) : 'Unavailable'}
              </p>
              <p className="mt-1 text-[11px] text-[#6d8281] line-clamp-2">
                {activeRun.field_metrics.status}
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden">
            <div className="px-6 py-4 border-b border-[#e8f0ef]">
              <h2 className="text-sm font-semibold text-[#122625]">Case-by-Case Results</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#e8f0ef] text-[#6d8281]">
                    <th className="py-3 pl-5 pr-3">Case</th>
                    <th className="py-3 px-3">Suite</th>
                    <th className="py-3 px-3">Rules</th>
                    <th className="py-3 px-3">Type</th>
                    <th className="py-3 px-3">Expected → Actual</th>
                    <th className="py-3 px-3 text-right">Exp Payable</th>
                    <th className="py-3 px-3 text-right">Act Payable</th>
                    <th className="py-3 px-3 text-right">Error</th>
                    <th className="py-3 pl-3 pr-5">Match</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f3]">
                  {activeRun.cases.map((c) => (
                    <tr key={c.claim_id}>
                      <td className="py-2.5 pl-5 pr-3 font-mono font-medium text-[#122625] whitespace-nowrap">
                        {c.claim_id}
                      </td>
                      <td className="py-2.5 px-3 text-[#4b6160] whitespace-nowrap">{c.suite}</td>
                      <td className="py-2.5 px-3 font-mono">{c.rules_version}</td>
                      <td className="py-2.5 px-3">{c.actual_claim_type}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {c.expected_decision} → <span className="font-medium">{c.actual_decision}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatInr(c.expected_payable_inr)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatInr(c.actual_payable_inr)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#a12c24]">
                        {c.payable_error_inr === 0 ? '₹0' : formatInr(c.payable_error_inr)}
                      </td>
                      <td className="py-2.5 pl-3 pr-5">
                        {c.decision_match ? (
                          <CheckCircle2 className="h-4 w-4 text-[#166550]" />
                        ) : (
                          <XCircle className="h-4 w-4 text-[#a12c24]" />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
