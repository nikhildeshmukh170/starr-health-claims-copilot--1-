import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '../services/api';
import type { AuditEvent } from '../types';
import { formatDateTime } from '../utils/format';

export function AuditTrailPage() {
  const [claimId, setClaimId] = useState('');
  const [eventType, setEventType] = useState('');

  const { data } = useQuery({
    queryKey: ['audit', claimId, eventType],
    queryFn: () => {
      const p = new URLSearchParams();
      if (claimId.trim()) p.set('claim_id', claimId.trim());
      if (eventType.trim()) p.set('event_type', eventType.trim());
      return apiRequest<{ items: AuditEvent[]; total: number }>(`/audit?${p.toString()}`);
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#122625]">Audit Trail</h1>
          <p className="text-sm text-[#4b6160]">
            Append-only log of ingestions, rules runs, officer overrides, fraud resolutions, and SOAP requests ({data?.total ?? 0} events).
          </p>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={claimId}
            onChange={(e) => setClaimId(e.target.value)}
            placeholder="Filter claim ID…"
            className="rounded-lg border border-[#d4e1e0] bg-white px-3 py-2 text-xs font-mono"
          />
          <input
            type="text"
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
            placeholder="Filter event type…"
            className="rounded-lg border border-[#d4e1e0] bg-white px-3 py-2 text-xs"
          />
        </div>
      </div>

      <div className="rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#e8f0ef] text-[#6d8281]">
                <th className="py-3 pl-6 pr-3">Timestamp</th>
                <th className="py-3 px-3">Event Type</th>
                <th className="py-3 px-3">Claim</th>
                <th className="py-3 px-3">Actor</th>
                <th className="py-3 pl-3 pr-6">Structured Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef3f3]">
              {(data?.items ?? []).map((ev) => (
                <tr key={ev.id}>
                  <td className="py-3 pl-6 pr-3 font-mono text-[#6d8281] whitespace-nowrap">
                    {formatDateTime(ev.created_at)}
                  </td>
                  <td className="py-3 px-3 font-mono font-medium text-[#122625] whitespace-nowrap">
                    {ev.event_type}
                  </td>
                  <td className="py-3 px-3 font-mono whitespace-nowrap">
                    {ev.claim_id ? (
                      <Link to={`/claims/${encodeURIComponent(ev.claim_id)}`} className="text-[#133a34] hover:underline">
                        {ev.claim_id}
                      </Link>
                    ) : (
                      <span className="text-[#8ba09f]">system</span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-[#4b6160] whitespace-nowrap">{ev.actor}</td>
                  <td className="py-3 pl-3 pr-6 font-mono text-[11px] text-[#4b6160] max-w-md truncate">
                    {JSON.stringify(ev.details)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
