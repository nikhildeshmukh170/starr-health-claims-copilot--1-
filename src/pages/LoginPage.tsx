import React, { useState } from 'react';
import { LayoutGrid, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function LoginPage() {
  const { needsSetup, login, setupAdmin } = useAuth();
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (needsSetup) {
        await setupAdmin(email, fullName, password);
      } else {
        await login(email, password);
      }
    } catch (err: any) {
      setError(err?.message || 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#e2eded] flex items-center justify-center p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden">
        {/* Left brand panel */}
        <div className="bg-[#133a34] p-10 text-white flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/15">
                <LayoutGrid className="h-5 w-5" />
              </span>
              <span className="text-xl font-bold tracking-tight">Starr Health</span>
            </div>
            <h1 className="mt-10 text-3xl font-semibold leading-tight tracking-tight text-balance">
              Claims Copilot & Adjudication Operations
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-white/75">
              Deterministic policy adjudication, document provenance review, fraud signal escalation,
              M7 effective-date versioning, and live SOAP core system synchronization.
            </p>
          </div>
          <div className="mt-10 border-t border-white/15 pt-5 text-xs text-white/65 space-y-1.5">
            <p>Integer-paise financial engine · zero LLM math</p>
            <p>Append-only audit trail · India residency ready</p>
          </div>
        </div>

        {/* Right form panel */}
        <div className="p-10 flex flex-col justify-center">
          <h2 className="text-xl font-semibold text-[#122625]">
            {needsSetup ? 'Initialize Administrator Account' : 'Officer Sign In'}
          </h2>
          <p className="mt-1.5 text-sm text-[#4b6160]">
            {needsSetup
              ? 'First-run setup: create your claims administrator account. Credentials are hashed with scrypt on the server.'
              : 'Sign in with your Starr Health claims officer account to access patient documents and adjudication controls.'}
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {needsSetup && (
              <div>
                <label className="block text-xs font-medium text-[#4b6160] mb-1.5">Full name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Priya Nair"
                  className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3.5 py-2.5 text-sm text-[#122625] focus:bg-white"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-[#4b6160] mb-1.5">Work email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="officer@starrhealth.in"
                className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3.5 py-2.5 text-sm text-[#122625] focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4b6160] mb-1.5">Password</label>
              <input
                type="password"
                required
                minLength={needsSetup ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsSetup ? 'At least 8 characters' : 'Enter password'}
                className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3.5 py-2.5 text-sm text-[#122625] focus:bg-white"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-[#f2cbc8] bg-[#fceceb] px-3.5 py-2.5 text-xs text-[#a12c24]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-[#133a34] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#0c2622] transition-colors disabled:opacity-60 cursor-pointer"
            >
              {submitting
                ? 'Please wait…'
                : needsSetup
                  ? 'Create admin account & enter'
                  : 'Sign in'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
