import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { apiRequest } from '../services/api';
import type { PlanCode, PolicyClause } from '../types';

interface PolicyLibraryResponse {
  documents: Array<{
    plan_code: PlanCode;
    plan_name: string;
    uin: string;
    document_filename: string;
    page_count: number;
    summary: string;
  }>;
  clauses: PolicyClause[];
}

export function PolicyLibraryPage() {
  const [plan, setPlan] = useState<string>('');
  const [q, setQ] = useState('');
  const [question, setQuestion] = useState('');
  const [explanation, setExplanation] = useState<{
    provider: string;
    explanation: string;
    citations: Array<{ document: string; clause: string; page: number; supporting_text: string }>;
    unresolved: boolean;
  } | null>(null);
  const [asking, setAsking] = useState(false);

  const { data } = useQuery({
    queryKey: ['policies', plan, q],
    queryFn: () => {
      const p = new URLSearchParams();
      if (plan) p.set('plan', plan);
      if (q) p.set('q', q);
      return apiRequest<PolicyLibraryResponse>(`/policies?${p.toString()}`);
    },
  });

  const handleExplain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setAsking(true);
    try {
      const res = await apiRequest<any>('/policies/explain', {
        method: 'POST',
        body: JSON.stringify({
          question,
          plan_code: plan || undefined,
        }),
      });
      setExplanation(res);
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#122625]">Policy Library</h1>
        <p className="text-sm text-[#4b6160]">
          Verbatim clauses imported from the three Starr Health policy wordings (Smart, Family Floater, Senior Care) plus the M7 v2 addendum.
        </p>
      </div>

      {/* 3 Actual Policy Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {(data?.documents ?? []).map((doc) => (
          <button
            key={doc.plan_code}
            type="button"
            onClick={() => setPlan(plan === doc.plan_code ? '' : doc.plan_code)}
            className={`text-left rounded-2xl border p-5 transition-colors cursor-pointer ${
              plan === doc.plan_code
                ? 'border-[#133a34] bg-[#f4f9f8]'
                : 'border-[#d4e1e0] bg-white hover:border-[#b8cbca]'
            }`}
          >
            <p className="text-xs font-mono text-[#6d8281]">{doc.uin}</p>
            <h2 className="mt-1 text-base font-semibold text-[#122625]">{doc.plan_name}</h2>
            <p className="mt-2 text-xs text-[#4b6160] leading-relaxed">{doc.summary}</p>
            <p className="mt-3 font-mono text-[11px] text-[#6d8281]">
              {doc.document_filename} · {doc.page_count} page
            </p>
          </button>
        ))}
      </div>

      {/* Clause Analyst Q&A */}
      <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5 space-y-3">
        <h2 className="text-sm font-semibold text-[#122625]">Clause Explanation & Citation Lookup</h2>
        <p className="text-xs text-[#6d8281]">
          Explanations cite verbatim policy text only. Financial payable amounts are always computed by the deterministic rules engine.
        </p>
        <form onSubmit={handleExplain} className="flex flex-wrap gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about proportionate room rent deduction, cataract waiting period, or M7 non-network co-pay…"
            className="flex-1 min-w-[260px] rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3.5 py-2 text-xs text-[#122625] focus:bg-white"
          />
          <button
            type="submit"
            disabled={asking}
            className="rounded-lg bg-[#133a34] px-4 py-2 text-xs font-medium text-white hover:bg-[#0c2622] cursor-pointer"
          >
            {asking ? 'Analyzing…' : 'Explain Clause'}
          </button>
        </form>
        {explanation && (
          <div className="rounded-xl bg-[#f5f8f8] p-4 space-y-2 text-xs">
            <p className="text-[#122625] leading-relaxed">{explanation.explanation}</p>
            {explanation.citations.length > 0 && (
              <div className="border-t border-[#e0eaea] pt-2 space-y-1.5">
                {explanation.citations.map((c, idx) => (
                  <p key={idx} className="text-[11px] text-[#4b6160]">
                    <span className="font-mono font-medium text-[#122625]">
                      [{c.document} · Clause {c.clause} · p.{c.page}]
                    </span>{' '}
                    {c.supporting_text}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Verbatim Searchable Clauses */}
      <div className="rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[#e8f0ef]">
          <h2 className="text-sm font-semibold text-[#122625]">
            Clauses ({data?.clauses.length ?? 0})
          </h2>
          <div className="relative w-72">
            <Search className="h-3.5 w-3.5 text-[#6d8281] absolute left-3 top-2.5" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search clause text or number…"
              className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] pl-8 pr-3 py-1.5 text-xs"
            />
          </div>
        </div>
        <div className="divide-y divide-[#eef3f3] max-h-[520px] overflow-y-auto">
          {(data?.clauses ?? []).map((c) => (
            <div key={c.id} className="px-5 py-3.5 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono font-semibold text-[#133a34]">Clause {c.clause_id}</span>
                <span className="text-[#6d8281]">·</span>
                <span className="font-medium text-[#122625]">{c.section_title}</span>
                <span className="text-[#6d8281]">·</span>
                <span className="text-[#4b6160]">{c.plan_code} ({c.version})</span>
                <span className="text-[#6d8281]">·</span>
                <span className="font-mono text-[11px] text-[#6d8281]">{c.document_name} p.{c.page_number}</span>
              </div>
              <p className="text-xs leading-relaxed text-[#4b6160]">{c.clause_text}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
