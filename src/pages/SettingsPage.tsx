import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../services/api';

interface SettingsResponse {
  settings: {
    total_mismatch_tolerance_inr: number;
    ocr_provider: 'gemini' | 'disabled';
    llm_provider: 'gemini' | 'disabled';
    default_rules_mode: 'auto_by_admission_date' | 'v1' | 'v2';
    soap_base_url: string;
    soap_endpoint_path: string;
  };
  runtime: {
    gemini_configured: boolean;
    soap_configured: boolean;
    eval_api_enabled: boolean;
    storage_mode: string;
  };
}

export function SettingsPage() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiRequest<SettingsResponse>('/settings'),
  });

  const [tolerance, setTolerance] = useState(50);
  const [ocrProvider, setOcrProvider] = useState<'gemini' | 'disabled'>('gemini');
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (data?.settings) {
      setTolerance(data.settings.total_mismatch_tolerance_inr);
      setOcrProvider(data.settings.ocr_provider);
    }
  }, [data]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(null);
    await apiRequest('/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        total_mismatch_tolerance_inr: Number(tolerance),
        ocr_provider: ocrProvider,
      }),
    });
    await queryClient.invalidateQueries({ queryKey: ['settings'] });
    setSaved('Settings saved and recorded in audit trail.');
  };

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#122625]">System Settings</h1>
        <p className="text-sm text-[#4b6160]">
          Configure fraud tolerance and provider modes. Credentials and secrets remain strictly server-side via environment variables.
        </p>
      </div>

      <div className="rounded-2xl border border-[#d4e1e0] bg-white p-6 space-y-4">
        <h2 className="text-sm font-semibold text-[#122625]">Runtime Integration Readiness</h2>
        <div className="divide-y divide-[#eef3f3] text-xs">
          <div className="flex justify-between py-2.5">
            <span className="text-[#4b6160]">Document OCR & Clause LLM (server-side Gemini)</span>
            <span className="font-medium text-[#122625]">{data?.runtime.gemini_configured ? 'Configured' : 'Not configured (manual review fallback)'}</span>
          </div>
          <div className="flex justify-between py-2.5">
            <span className="text-[#4b6160]">SOAP Core System credentials</span>
            <span className="font-medium text-[#122625]">{data?.runtime.soap_configured ? 'Configured' : 'Not configured'}</span>
          </div>
          <div className="flex justify-between py-2.5">
            <span className="text-[#4b6160]">Automated Eval Test Hook (/api/eval/claims)</span>
            <span className="font-medium text-[#122625]">{data?.runtime.eval_api_enabled ? 'Enabled' : 'Disabled'}</span>
          </div>
          <div className="flex justify-between py-2.5">
            <span className="text-[#4b6160]">Persistence Backend</span>
            <span className="font-mono text-[#122625]">{data?.runtime.storage_mode || '—'}</span>
          </div>
        </div>
      </div>

      <form onSubmit={handleSave} className="rounded-2xl border border-[#d4e1e0] bg-white p-6 space-y-4">
        <h2 className="text-sm font-semibold text-[#122625]">Adjudication & Quality Controls</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="font-medium text-[#4b6160]">Total Mismatch Tolerance (INR)</label>
            <input
              type="number"
              min="0"
              value={tolerance}
              onChange={(e) => setTolerance(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 font-mono"
            />
          </div>
          <div>
            <label className="font-medium text-[#4b6160]">OCR Provider Adapter</label>
            <select
              value={ocrProvider}
              onChange={(e) => setOcrProvider(e.target.value as any)}
              className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2"
            >
              <option value="gemini">Gemini Vision / Document AI</option>
              <option value="disabled">Disabled (On-prem manual review)</option>
            </select>
          </div>
        </div>
        {saved && <p className="text-xs text-[#166550]">{saved}</p>}
        <button
          type="submit"
          className="rounded-lg bg-[#133a34] px-4 py-2 text-xs font-medium text-white hover:bg-[#0c2622] cursor-pointer"
        >
          Save Settings
        </button>
      </form>
    </div>
  );
}
