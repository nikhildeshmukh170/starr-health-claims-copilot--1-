import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  Bar,
  ComposedChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, FileUp, ArrowRight, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { AuditEvent, ClaimSummary } from '../types';
import { DecisionText, StatusText } from '../components/StatusText';
import {
  formatFlagLabel,
  formatInr,
  formatInrFromPaise,
  relativeAgeDays,
} from '../utils/format';

interface DashboardData {
  metrics: {
    total_claims: number;
    processed_claims: number;
    pending_claims: number;
    processing_claims: number;
    failed_claims: number;
    approved_claims: number;
    partial_claims: number;
    rejected_claims: number;
    query_claims: number;
    manual_review_claims: number;
    fraud_alerts: number;
    avg_turnaround_minutes: number;
    processing_success_rate: number;
    soap_failures: number;
    total_billed_inr: number;
    total_payable_inr: number;
    total_documents: number;
  };
  charts: {
    decisions: Array<{ name: string; value: number; fill: string }>;
    by_diagnosis: Array<{ name: string; count: number; billed_inr: number }>;
    monthly_volume: Array<{ month: string; claims: number; payable_inr: number }>;
    aging_buckets: Array<{ label: string; count: number }>;
  };
  at_risk_claims: ClaimSummary[];
  recent_audit: AuditEvent[];
  capabilities: {
    gemini_configured: boolean;
    soap_configured: boolean;
    eval_api_enabled: boolean;
  };
}

export function DashboardPage() {
  const navigate = useNavigate();
  const [queueTab, setQueueTab] = useState<'all' | 'flagged' | 'approved' | 'partial' | 'queued'>('all');

  const { data: dash, isLoading } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => apiRequest<DashboardData>('/dashboard/summary'),
  });

  const { data: claimsData } = useQuery({
    queryKey: ['dashboard-claims', queueTab],
    queryFn: () => {
      const params = new URLSearchParams({ page_size: '8', sort: 'priority' });
      if (queueTab === 'flagged') params.set('fraud', 'flagged');
      if (queueTab === 'approved') params.set('decision', 'approve');
      if (queueTab === 'partial') params.set('decision', 'partial');
      if (queueTab === 'queued') params.set('status', 'queued');
      return apiRequest<{ items: ClaimSummary[]; total: number }>(`/claims?${params.toString()}`);
    },
  });

  const m = dash?.metrics;
  const totalAging = dash?.charts.aging_buckets.reduce((s, b) => s + b.count, 0) || 1;
  const agingColors = ['#f6d46b', '#f2bd52', '#e5a44b', '#133a34'];

  return (
    <div className="space-y-5">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-[#122625]">
            Claims Operations Overview
          </h1>
          <p className="text-sm text-[#4b6160]">
            Real-time snapshot across {m?.total_claims ?? '—'} claims · {m?.total_documents ?? '—'} indexed documents · {formatInr(m?.total_payable_inr)} total payable
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Link
            to="/claims?upload=1"
            className="inline-flex items-center gap-2 rounded-full border border-[#d4e1e0] bg-white px-4 py-2 text-xs font-medium text-[#122625] hover:bg-[#f5f8f8] transition-colors whitespace-nowrap"
          >
            <FileUp className="h-3.5 w-3.5" />
            Upload Claim
          </Link>
          <Link
            to="/evaluations"
            className="inline-flex items-center gap-2 rounded-full bg-[#133a34] px-4 py-2 text-xs font-medium text-white hover:bg-[#0c2622] transition-colors whitespace-nowrap"
          >
            M7 Evaluation Suite
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* Main 12-col grid matching screenshot layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left 9 columns */}
        <div className="xl:col-span-9 space-y-5">
          {/* 4-Card KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5">
              <p className="text-xs font-medium text-[#4b6160]">Total Claims</p>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="font-mono text-2xl font-semibold tabular-nums text-[#122625]">
                  {isLoading ? '—' : m?.total_claims}
                </span>
                <span className="text-xs text-[#6d8281] tabular-nums">
                  {m?.processed_claims ?? 0} processed
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5">
              <p className="text-xs font-medium text-[#4b6160]">Manual Review</p>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="font-mono text-2xl font-semibold tabular-nums text-[#a12c24]">
                  {isLoading ? '—' : m?.manual_review_claims}
                </span>
                <span className="text-xs text-[#6d8281] tabular-nums">
                  {m?.fraud_alerts ?? 0} alerts
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5">
              <p className="text-xs font-medium text-[#4b6160]">Pending Queue</p>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="font-mono text-2xl font-semibold tabular-nums text-[#122625]">
                  {isLoading ? '—' : m?.pending_claims}
                </span>
                <span className="text-xs text-[#6d8281] tabular-nums">
                  {m?.processing_claims ?? 0} active
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5">
              <p className="text-xs font-medium text-[#4b6160]">Success Rate</p>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="font-mono text-2xl font-semibold tabular-nums text-[#166550]">
                  {isLoading ? '—' : `${m?.processing_success_rate ?? 0}%`}
                </span>
                <span className="text-xs text-[#6d8281] tabular-nums">
                  {m?.soap_failures ?? 0} SOAP fails
                </span>
              </div>
            </div>
          </div>

          {/* Main Claims Queue Card */}
          <div className="rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-[#e8f0ef]">
              <div className="flex items-center gap-4">
                <h2 className="text-base font-semibold text-[#122625]">Claims Queue</h2>
                <div className="flex items-center gap-1 rounded-lg bg-[#f2f6f6] p-1">
                  {([
                    ['all', 'All'],
                    ['flagged', 'Fraud / Query'],
                    ['approved', 'Approved'],
                    ['partial', 'Partial'],
                    ['queued', 'Queued'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setQueueTab(key)}
                      className={`whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        queueTab === key
                          ? 'bg-white text-[#122625] shadow-xs'
                          : 'text-[#4b6160] hover:text-[#122625]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <Link
                to="/claims"
                className="text-xs font-medium text-[#133a34] hover:underline whitespace-nowrap"
              >
                Open full queue
              </Link>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#e8f0ef] text-[11px] font-medium text-[#6d8281]">
                    <th className="py-3 pl-6 pr-3">Claim</th>
                    <th className="py-3 px-3">Patient</th>
                    <th className="py-3 px-3">Decision</th>
                    <th className="py-3 px-3 text-right">Billed</th>
                    <th className="py-3 px-3 text-right">Payable</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Assignee</th>
                    <th className="py-3 pl-3 pr-6 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f3] text-[13px]">
                  {(claimsData?.items ?? []).map((claim) => (
                    <tr
                      key={claim.id}
                      onClick={() => navigate(`/claims/${encodeURIComponent(claim.id)}`)}
                      className="hover:bg-[#f6fafa] transition-colors cursor-pointer"
                    >
                      <td className="py-3 pl-6 pr-3 font-mono font-medium text-[#122625] whitespace-nowrap">
                        {claim.id}
                      </td>
                      <td className="py-3 px-3 text-[#4b6160] max-w-[160px] truncate">
                        {claim.patient_name || <span className="text-[#8ba09f]">Awaiting OCR</span>}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <DecisionText decision={claim.final_decision ?? claim.automated_decision} />
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#4b6160] whitespace-nowrap">
                        {formatInrFromPaise(claim.total_billed_paise)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-medium tabular-nums text-[#122625] whitespace-nowrap">
                        {formatInrFromPaise(claim.final_payable_paise ?? claim.automated_payable_paise)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <StatusText status={claim.status} />
                      </td>
                      <td className="py-3 px-3 text-[#4b6160] whitespace-nowrap">
                        {claim.assignee_name || 'Unassigned'}
                      </td>
                      <td className="py-3 pl-3 pr-6 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/claims/${encodeURIComponent(claim.id)}`);
                          }}
                          className="rounded-lg bg-[#133a34] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0c2622] transition-colors cursor-pointer"
                        >
                          View Detail
                        </button>
                      </td>
                    </tr>
                  ))}
                  {claimsData && claimsData.items.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-sm text-[#6d8281]">
                        No claims match this filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* At Risk Queue Card */}
          <div className="rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#e8f0ef]">
              <h2 className="text-base font-semibold text-[#122625]">At Risk & Escalated Queue</h2>
              <Link to="/fraud" className="text-xs font-medium text-[#133a34] hover:underline">
                Open risk centre
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#e8f0ef] text-[11px] font-medium text-[#6d8281]">
                    <th className="py-3 pl-6 pr-3">Claim</th>
                    <th className="py-3 px-3">Policy</th>
                    <th className="py-3 px-3">Blocker / Signal</th>
                    <th className="py-3 px-3">Owner</th>
                    <th className="py-3 px-3">Age</th>
                    <th className="py-3 pl-3 pr-6 text-right">Next Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f3] text-[13px]">
                  {(dash?.at_risk_claims ?? []).map((claim) => (
                    <tr key={claim.id} className="hover:bg-[#f6fafa] transition-colors">
                      <td className="py-3 pl-6 pr-3 font-mono font-medium text-[#122625] whitespace-nowrap">
                        {claim.id}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-[#4b6160] whitespace-nowrap">
                        {claim.policy_number}
                      </td>
                      <td className="py-3 px-3 text-xs text-[#a12c24]">
                        {claim.fraud_flags.length > 0
                          ? claim.fraud_flags.map(formatFlagLabel).join(' · ')
                          : claim.status === 'failed'
                            ? 'Processing failure'
                            : 'Officer query required'}
                      </td>
                      <td className="py-3 px-3 text-[#4b6160] whitespace-nowrap">
                        {claim.assignee_name || 'Unassigned'}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs tabular-nums text-[#6d8281] whitespace-nowrap">
                        {relativeAgeDays(claim.submitted_at)}
                      </td>
                      <td className="py-3 pl-3 pr-6 text-right whitespace-nowrap">
                        <Link
                          to={`/claims/${encodeURIComponent(claim.id)}`}
                          className="inline-flex rounded-lg bg-[#133a34] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0c2622] transition-colors"
                        >
                          Resolve Review
                        </Link>
                      </td>
                    </tr>
                  ))}
                  {dash && dash.at_risk_claims.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-sm text-[#6d8281]">
                        No unresolved fraud or escalation blockers.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right 3 columns */}
        <div className="xl:col-span-3 space-y-5">
          {/* Quick Action */}
          <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#122625]">Quick Action</h2>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[#a12c24] mt-0.5" />
                <p className="text-xs font-medium text-[#122625]">
                  {m?.fraud_alerts ?? 0} unresolved fraud alerts
                </p>
              </div>
              <Link
                to="/fraud"
                className="whitespace-nowrap rounded-full border border-[#d4e1e0] px-3 py-1.5 text-xs font-medium text-[#122625] hover:bg-[#f5f8f8]"
              >
                Inspect
              </Link>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-[#eef3f3] pt-3.5">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#166550] mt-0.5" />
                <p className="text-xs font-medium text-[#122625]">
                  {m?.pending_claims ?? 0} claims awaiting OCR
                </p>
              </div>
              <Link
                to="/documents"
                className="whitespace-nowrap rounded-full bg-[#133a34] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0c2622]"
              >
                Process
              </Link>
            </div>
          </div>

          {/* Decision Distribution */}
          <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5">
            <h2 className="text-sm font-semibold text-[#122625] mb-4">Decision Distribution</h2>
            <div className="grid grid-cols-3 divide-x divide-[#e8f0ef] text-center">
              <div>
                <p className="text-[11px] text-[#6d8281]">Approved</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#166550]">
                  {m?.approved_claims ?? 0}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#6d8281]">Partial</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#94600e]">
                  {m?.partial_claims ?? 0}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#6d8281]">Query</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#a12c24]">
                  {m?.query_claims ?? 0}
                </p>
              </div>
            </div>
          </div>

          {/* Aging Bucket Bar (matching reference screenshot visual rhythm) */}
          <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5">
            <h2 className="text-sm font-semibold text-[#122625] mb-3.5">Queue Aging Buckets</h2>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#edf3f3]">
              {(dash?.charts.aging_buckets ?? []).map((b, i) => (
                <div
                  key={b.label}
                  style={{
                    width: `${Math.max(4, (b.count / totalAging) * 100)}%`,
                    backgroundColor: agingColors[i % agingColors.length],
                  }}
                  title={`${b.label}: ${b.count} claims`}
                />
              ))}
            </div>
            <div className="mt-3 grid grid-cols-4 gap-1 text-center">
              {(dash?.charts.aging_buckets ?? []).map((b) => (
                <div key={b.label}>
                  <p className="text-[11px] font-medium text-[#122625] tabular-nums">{b.count}</p>
                  <p className="text-[10px] text-[#6d8281]">{b.label}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Claim Volume & Payable Chart */}
          <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-[#122625]">Claims Volume</h2>
              <span className="text-[11px] text-[#6d8281]">
                Avg {m?.avg_turnaround_minutes ?? 0}m TAT
              </span>
            </div>
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={dash?.charts.monthly_volume ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e8f0ef" vertical={false} />
                  <XAxis
                    dataKey="month"
                    tick={{ fontSize: 10, fill: '#6d8281' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="left"
                    tick={{ fontSize: 10, fill: '#6d8281' }}
                    axisLine={false}
                    tickLine={false}
                    width={28}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    hide
                  />
                  <Tooltip
                    contentStyle={{
                      fontSize: 12,
                      borderRadius: 10,
                      border: '1px solid #d4e1e0',
                    }}
                  />
                  <Bar yAxisId="left" dataKey="claims" name="Claims" fill="#e5a44b" radius={[4, 4, 0, 0]} />
                  <Area
                    yAxisId="right"
                    type="monotone"
                    dataKey="payable_inr"
                    name="Payable (₹)"
                    stroke="#133a34"
                    fill="#133a34"
                    fillOpacity={0.12}
                    strokeWidth={2}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
