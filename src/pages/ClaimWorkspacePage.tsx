import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ZoomIn,
  ZoomOut,
  Play,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Send,
  FileText,
  Plus,
} from 'lucide-react';
import { apiRequest, getDocumentUrl } from '../services/api';
import type {
  Adjudication,
  AuditEvent,
  ClaimDocument,
  ClaimLineItem,
  ClaimSummary,
  Decision,
  DocumentPage,
  ExtractedField,
  FraudSignal,
  OfficerAction,
  PolicyRecord,
  ProcessingJob,
  SoapSubmission,
} from '../types';
import { DecisionText, StatusText } from '../components/StatusText';
import {
  formatDateShort,
  formatDateTime,
  formatFlagLabel,
  formatInr,
  formatInrFromPaise,
} from '../utils/format';

interface WorkspaceData {
  claim: ClaimSummary;
  policy: PolicyRecord | null;
  documents: ClaimDocument[];
  pages: DocumentPage[];
  extracted_fields: ExtractedField[];
  line_items: ClaimLineItem[];
  adjudications: Adjudication[];
  latest_adjudication: Adjudication | null;
  fraud_signals: FraudSignal[];
  jobs: ProcessingJob[];
  officer_actions: OfficerAction[];
  audit_events: AuditEvent[];
  soap_submissions: SoapSubmission[];
}

export function ClaimWorkspacePage() {
  const { claimId = '' } = useParams();
  const queryClient = useQueryClient();

  const [selectedDocIdx, setSelectedDocIdx] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [activeTab, setActiveTab] = useState<'overview' | 'breakdown' | 'fraud' | 'soap' | 'audit'>('overview');

  // Officer decision form
  const [decisionChoice, setDecisionChoice] = useState<Decision>('partial');
  const [payableInput, setPayableInput] = useState('');
  const [decisionReason, setDecisionReason] = useState('');
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Add line item form
  const [newDesc, setNewDesc] = useState('');
  const [newCat, setNewCat] = useState('pharmacy');
  const [newTotal, setNewTotal] = useState('');

  // Editable officer correction state
  const [editField, setEditField] = useState(false);
  const [editAdmission, setEditAdmission] = useState('');
  const [editDischarge, setEditDischarge] = useState('');
  const [editDiagnosis, setEditDiagnosis] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [editNetwork, setEditNetwork] = useState<'true' | 'false' | 'unknown'>('true');
  const [editReason, setEditReason] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['claim-workspace', claimId],
    queryFn: () => apiRequest<WorkspaceData>(`/claims/${encodeURIComponent(claimId)}`),
    refetchInterval: (q) => {
      const st = q.state.data?.claim.status;
      return st === 'queued' || st === 'processing' ? 2500 : false;
    },
  });

  useEffect(() => {
    if (!data?.claim) return;
    setDecisionChoice((data.claim.final_decision ?? data.claim.automated_decision ?? 'query') as Decision);
    const pay = data.claim.final_payable_paise ?? data.claim.automated_payable_paise;
    setPayableInput(pay !== null && pay !== undefined ? String(Math.round(pay / 100)) : '');
    setEditAdmission(data.claim.admission_date || '');
    setEditDischarge(data.claim.discharge_date || '');
    setEditDiagnosis(data.claim.diagnosis || '');
    setEditSummary(data.claim.discharge_summary_text || '');
    setEditNetwork(data.claim.network === true ? 'true' : data.claim.network === false ? 'false' : 'unknown');
  }, [data?.claim]);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['claim-workspace', claimId] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    await queryClient.invalidateQueries({ queryKey: ['claims'] });
  };

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setActionMsg(null);
    try {
      await fn();
      await refresh();
    } catch (err: any) {
      setActionMsg({ type: 'err', text: err?.message || 'Action failed.' });
    } finally {
      setBusy(null);
    }
  };

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-[#d4e1e0] bg-white p-12 text-center text-sm text-[#4b6160]">
        Loading claim workspace…
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="rounded-2xl border border-[#f2cbc8] bg-[#fceceb] p-8 text-sm text-[#a12c24]">
        Could not load claim {claimId}. <Link to="/claims" className="underline ml-2">Return to queue</Link>
      </div>
    );
  }

  const { claim, policy, documents, line_items, latest_adjudication, fraud_signals, audit_events, soap_submissions, officer_actions } = data;
  const currentDoc = documents[selectedDocIdx] ?? null;
  const isPdf = currentDoc?.mime_type === 'application/pdf';

  const handleSaveCorrections = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAction('save-fields', async () => {
      await apiRequest(`/claims/${encodeURIComponent(claim.id)}/fields`, {
        method: 'PATCH',
        body: JSON.stringify({
          admission_date: editAdmission || null,
          discharge_date: editDischarge || null,
          diagnosis: editDiagnosis || null,
          discharge_summary_text: editSummary || null,
          network: editNetwork === 'true' ? true : editNetwork === 'false' ? false : null,
          reason: editReason,
        }),
      });
      setEditField(false);
      setEditReason('');
      setActionMsg({ type: 'ok', text: 'Officer corrections saved and audited. Re-run rules to recalculate.' });
    });
  };

  const handleDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAction('decision', async () => {
      await apiRequest(`/claims/${encodeURIComponent(claim.id)}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision: decisionChoice,
          payable_amount_inr: payableInput === '' ? undefined : Number(payableInput),
          reason: decisionReason,
          is_override: claim.automated_decision !== null && claim.automated_decision !== decisionChoice,
        }),
      });
      setDecisionReason('');
      setActionMsg({ type: 'ok', text: 'Decision recorded and added to append-only audit trail.' });
    });
  };

  const handleAddLineItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDesc.trim() || !newTotal) return;
    await runAction('add-line', async () => {
      await apiRequest(`/claims/${encodeURIComponent(claim.id)}/line-items`, {
        method: 'POST',
        body: JSON.stringify({
          description: newDesc.trim(),
          category: newCat,
          total_inr: Number(newTotal),
        }),
      });
      setNewDesc('');
      setNewTotal('');
      setActionMsg({ type: 'ok', text: 'Line item added. Click "Run Rules" to adjudicate.' });
    });
  };

  return (
    <div className="space-y-4">
      {/* Top context bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#d4e1e0] bg-white px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/claims"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#4b6160] hover:text-[#122625]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Queue
          </Link>
          <span className="text-[#d4e1e0]">/</span>
          <span className="font-mono text-base font-semibold text-[#122625]">{claim.id}</span>
          <span className="text-xs text-[#6d8281]">·</span>
          <span className="font-mono text-xs text-[#4b6160]">{claim.policy_number}</span>
          <span className="text-xs text-[#6d8281]">·</span>
          <StatusText status={claim.status} />
          <span className="text-xs text-[#6d8281]">·</span>
          <span className="text-xs text-[#4b6160]">
            {claim.claim_type || 'unclassified'} / {claim.rules_version || 'auto'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              runAction('fetch-policy', async () => {
                await apiRequest(`/soap/policy/${encodeURIComponent(claim.policy_number)}`, { method: 'POST' });
                setActionMsg({ type: 'ok', text: `Policy ${claim.policy_number} synced from live SOAP core.` });
              })
            }
            className="rounded-lg border border-[#d4e1e0] bg-white px-3 py-1.5 text-xs font-medium text-[#122625] hover:bg-[#f5f8f8] cursor-pointer"
          >
            Fetch SOAP Policy
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              runAction('process', async () => {
                await apiRequest(`/claims/${encodeURIComponent(claim.id)}/process`, { method: 'POST' });
                setActionMsg({ type: 'ok', text: 'Queued asynchronous OCR & adjudication pipeline.' });
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4e1e0] bg-white px-3 py-1.5 text-xs font-medium text-[#122625] hover:bg-[#f5f8f8] cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" />
            Run OCR Pipeline
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              runAction('adjudicate', async () => {
                await apiRequest(`/claims/${encodeURIComponent(claim.id)}/adjudicate`, { method: 'POST' });
                setActionMsg({ type: 'ok', text: 'Deterministic rules engine executed and snapshot saved.' });
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#133a34] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0c2622] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Run Rules
          </button>
        </div>
      </div>

      {actionMsg && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs ${
            actionMsg.type === 'ok'
              ? 'border-[#b9dfd2] bg-[#e7f4ef] text-[#166550]'
              : 'border-[#f2cbc8] bg-[#fceceb] text-[#a12c24]'
          }`}
        >
          {actionMsg.text}
        </div>
      )}

      {/* Split-screen workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT: Real Private Document Viewer */}
        <div className="lg:col-span-6 rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-[#e8f0ef] px-4 py-3">
            <div className="flex items-center gap-2 overflow-x-auto">
              {documents.map((doc, idx) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => { setSelectedDocIdx(idx); setZoom(1); }}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                    idx === selectedDocIdx
                      ? 'bg-[#133a34] text-white'
                      : 'bg-[#f2f6f6] text-[#4b6160] hover:text-[#122625]'
                  }`}
                >
                  {doc.filename}
                </button>
              ))}
              {documents.length === 0 && (
                <span className="text-xs text-[#6d8281]">No documents attached</span>
              )}
            </div>
            {currentDoc && !isPdf && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
                  className="rounded-md p-1.5 text-[#4b6160] hover:bg-[#edf3f3] cursor-pointer"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono text-[11px] text-[#6d8281] w-10 text-center">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))}
                  className="rounded-md p-1.5 text-[#4b6160] hover:bg-[#edf3f3] cursor-pointer"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="bg-[#f0f5f5] min-h-[540px] max-h-[720px] overflow-auto flex items-center justify-center p-4">
            {currentDoc ? (
              isPdf ? (
                <iframe
                  title={currentDoc.filename}
                  src={getDocumentUrl(currentDoc.id)}
                  className="w-full h-[640px] rounded-lg border border-[#d4e1e0] bg-white"
                />
              ) : (
                <img
                  src={getDocumentUrl(currentDoc.id)}
                  alt={currentDoc.filename}
                  referrerPolicy="no-referrer"
                  style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
                  className="max-w-full rounded-lg border border-[#d4e1e0] bg-white transition-transform"
                />
              )
            ) : (
              <div className="text-center text-sm text-[#6d8281] space-y-2">
                <FileText className="h-8 w-8 mx-auto opacity-40" />
                <p>No document file stored for this claim.</p>
              </div>
            )}
          </div>
          {currentDoc && (
            <div className="flex items-center justify-between border-t border-[#e8f0ef] px-4 py-2 text-[11px] text-[#6d8281]">
              <span>SHA-256: <span className="font-mono">{currentDoc.sha256_hash.slice(0, 16)}…</span></span>
              <span>OCR: {currentDoc.ocr_status} · {(currentDoc.size_bytes / 1024).toFixed(1)} KB</span>
            </div>
          )}
        </div>

        {/* RIGHT: Adjudication & Review Panel */}
        <div className="lg:col-span-6 space-y-4">
          {/* Decision Banner Summary */}
          <div className="rounded-2xl border border-[#d4e1e0] bg-white p-5 grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <p className="text-[11px] text-[#6d8281]">Total Billed</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#122625]">
                {formatInrFromPaise(claim.total_billed_paise)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#6d8281]">Final Payable</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#166550]">
                {formatInrFromPaise(claim.final_payable_paise ?? claim.automated_payable_paise)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#6d8281]">Automated vs Final</p>
              <div className="mt-1.5 flex items-center gap-2">
                <DecisionText decision={claim.final_decision ?? claim.automated_decision} />
              </div>
            </div>
            <div>
              <p className="text-[11px] text-[#6d8281]">M7 Context</p>
              <p className="mt-1 text-xs font-medium text-[#122625]">
                {claim.claim_type || '—'} · {claim.network === false ? 'Non-network' : claim.network === true ? 'Network' : 'Unknown'}
              </p>
              <p className="text-[11px] text-[#6d8281]">Rules {claim.rules_version || 'auto'}</p>
            </div>
          </div>

          {/* Right Panel Tabs */}
          <div className="rounded-2xl border border-[#d4e1e0] bg-white overflow-hidden">
            <div className="flex items-center gap-1 border-b border-[#e8f0ef] px-4 py-2 overflow-x-auto">
              {([
                ['overview', 'Fields & Items'],
                ['breakdown', 'Calculation & Citations'],
                ['fraud', `Fraud (${fraud_signals.length})`],
                ['soap', `SOAP Core (${soap_submissions.length})`],
                ['audit', `History (${audit_events.length})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    activeTab === key
                      ? 'bg-[#133a34] text-white'
                      : 'text-[#4b6160] hover:bg-[#edf3f3]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="p-5">
              {activeTab === 'overview' && (
                <div className="space-y-5">
                  {/* Extracted Fields / Officer Correction */}
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-sm font-semibold text-[#122625]">Claim & Policy Details</h3>
                      <button
                        type="button"
                        onClick={() => setEditField((v) => !v)}
                        className="text-xs font-medium text-[#133a34] hover:underline cursor-pointer"
                      >
                        {editField ? 'Cancel edit' : 'Edit fields / network status'}
                      </button>
                    </div>

                    {editField ? (
                      <form onSubmit={handleSaveCorrections} className="space-y-3 rounded-xl bg-[#f5f8f8] p-4">
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="text-[11px] font-medium text-[#4b6160]">Admission Date</label>
                            <input
                              type="date"
                              value={editAdmission}
                              onChange={(e) => setEditAdmission(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-medium text-[#4b6160]">Discharge Date</label>
                            <input
                              type="date"
                              value={editDischarge}
                              onChange={(e) => setEditDischarge(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-medium text-[#4b6160]">Diagnosis</label>
                            <input
                              type="text"
                              value={editDiagnosis}
                              onChange={(e) => setEditDiagnosis(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-medium text-[#4b6160]">Network Status</label>
                            <select
                              value={editNetwork}
                              onChange={(e) => setEditNetwork(e.target.value as any)}
                              className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value="true">Network Hospital</option>
                              <option value="false">Non-Network (+15% v2)</option>
                              <option value="unknown">Unknown</option>
                            </select>
                          </div>
                        </div>
                        <div>
                          <label className="text-[11px] font-medium text-[#4b6160]">Discharge Summary Notes</label>
                          <textarea
                            rows={2}
                            value={editSummary}
                            onChange={(e) => setEditSummary(e.target.value)}
                            placeholder="Include 'day care' / 'day-care' if confirmed from document"
                            className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-medium text-[#4b6160]">Correction Reason (required for audit)</label>
                          <input
                            type="text"
                            required
                            minLength={3}
                            value={editReason}
                            onChange={(e) => setEditReason(e.target.value)}
                            placeholder="Verified against discharge summary page 1"
                            className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <button
                          type="submit"
                          className="rounded-lg bg-[#133a34] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0c2622] cursor-pointer"
                        >
                          Save Corrections
                        </button>
                      </form>
                    ) : (
                      <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-xs">
                        <div>
                          <span className="text-[#6d8281]">Patient</span>
                          <p className="font-medium text-[#122625]">{claim.patient_name || 'Needs officer review'}</p>
                        </div>
                        <div>
                          <span className="text-[#6d8281]">Policy Plan</span>
                          <p className="font-medium text-[#122625]">
                            {policy ? `${policy.plan_name} (SI ${formatInrFromPaise(policy.sum_insured_paise)})` : 'Not synced from SOAP core yet'}
                          </p>
                        </div>
                        <div>
                          <span className="text-[#6d8281]">Admission → Discharge</span>
                          <p className="font-mono text-[#122625]">
                            {formatDateShort(claim.admission_date)} → {formatDateShort(claim.discharge_date)}
                          </p>
                        </div>
                        <div>
                          <span className="text-[#6d8281]">Diagnosis</span>
                          <p className="font-medium text-[#122625]">{claim.diagnosis || 'Needs officer review'}</p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Line Items */}
                  <div className="border-t border-[#e8f0ef] pt-4">
                    <h3 className="text-sm font-semibold text-[#122625] mb-2.5">
                      Line Items ({line_items.length})
                    </h3>
                    {line_items.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-[#e8f0ef] text-[#6d8281]">
                              <th className="py-2 text-left">Description</th>
                              <th className="py-2 text-left">Category</th>
                              <th className="py-2 text-left">Source</th>
                              <th className="py-2 text-right">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#f0f5f5]">
                            {line_items.map((li) => (
                              <tr key={li.id}>
                                <td className="py-2 text-[#122625]">{li.description}</td>
                                <td className="py-2 text-[#4b6160]">{li.category}</td>
                                <td className="py-2 text-[#6d8281]">
                                  {li.source_filename || '—'}{li.source_page ? ` p.${li.source_page}` : ''}
                                </td>
                                <td className="py-2 text-right font-mono tabular-nums text-[#122625]">
                                  {formatInrFromPaise(li.total_paise)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="text-xs text-[#6d8281] mb-3">
                        No itemized bill rows extracted yet. Run the OCR pipeline or add items below for deterministic recalculation.
                      </p>
                    )}

                    <form onSubmit={handleAddLineItem} className="mt-3 flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={newDesc}
                        onChange={(e) => setNewDesc(e.target.value)}
                        placeholder="Line item description"
                        className="flex-1 min-w-[140px] rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-2.5 py-1.5 text-xs"
                      />
                      <select
                        value={newCat}
                        onChange={(e) => setNewCat(e.target.value)}
                        className="rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-2.5 py-1.5 text-xs"
                      >
                        <option value="room_rent">Room Rent</option>
                        <option value="icu">ICU</option>
                        <option value="nursing">Nursing</option>
                        <option value="doctor">Doctor</option>
                        <option value="surgeon">Surgeon</option>
                        <option value="ot">OT Charges</option>
                        <option value="pharmacy">Pharmacy</option>
                        <option value="implants">Implants</option>
                        <option value="diagnostics">Diagnostics</option>
                        <option value="non_payable">Non-payable (5.1)</option>
                      </select>
                      <input
                        type="number"
                        value={newTotal}
                        onChange={(e) => setNewTotal(e.target.value)}
                        placeholder="INR"
                        className="w-24 rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-2.5 py-1.5 text-xs font-mono"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#d4e1e0] bg-white px-3 py-1.5 text-xs font-medium text-[#122625] hover:bg-[#f5f8f8] cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </button>
                    </form>
                  </div>

                  {/* Officer Decision & Override Box */}
                  <form onSubmit={handleDecision} className="border-t border-[#e8f0ef] pt-4 space-y-3">
                    <h3 className="text-sm font-semibold text-[#122625]">Officer Decision & Override</h3>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] font-medium text-[#4b6160]">Decision</label>
                        <select
                          value={decisionChoice}
                          onChange={(e) => setDecisionChoice(e.target.value as Decision)}
                          className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs"
                        >
                          <option value="approve">Approve</option>
                          <option value="partial">Partially Approve</option>
                          <option value="query">Query</option>
                          <option value="reject">Reject</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[11px] font-medium text-[#4b6160]">Payable Amount (INR)</label>
                        <input
                          type="number"
                          min="0"
                          value={payableInput}
                          onChange={(e) => setPayableInput(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      required
                      minLength={5}
                      value={decisionReason}
                      onChange={(e) => setDecisionReason(e.target.value)}
                      placeholder="Mandatory reason for decision or override (audited)…"
                      className="w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busy !== null}
                      className="rounded-lg bg-[#133a34] px-4 py-2 text-xs font-medium text-white hover:bg-[#0c2622] cursor-pointer"
                    >
                      Save Decision
                    </button>
                  </form>
                </div>
              )}

              {activeTab === 'breakdown' && (
                <div className="space-y-4">
                  {latest_adjudication ? (
                    <>
                      <div className="rounded-xl bg-[#f5f8f8] p-4 space-y-1.5 text-xs">
                        <p className="font-semibold text-[#122625]">
                          Decision Explanation ({latest_adjudication.rules_version} · {latest_adjudication.claim_type})
                        </p>
                        <p className="text-[#4b6160]">{latest_adjudication.reason}</p>
                        <p className="text-[#6d8281]">
                          Co-pay: {latest_adjudication.age_copay_pct}% plan/age + {latest_adjudication.network_copay_pct}% network = {latest_adjudication.total_copay_pct}% (capped at 30%)
                        </p>
                      </div>

                      <div className="space-y-2.5">
                        {latest_adjudication.breakdown.map((b, i) => (
                          <div key={i} className="rounded-xl border border-[#e8f0ef] p-3.5 text-xs space-y-1">
                            <div className="flex items-center justify-between font-medium text-[#122625]">
                              <span>{b.description}</span>
                              <span className="font-mono tabular-nums text-[#a12c24]">
                                −{formatInr(b.deduction_amount)}
                              </span>
                            </div>
                            <p className="text-[#4b6160]">{b.reason}</p>
                            <div className="flex items-center justify-between text-[11px] text-[#6d8281]">
                              <span>
                                Citation: {b.policy_citation.document} · Clause {b.policy_citation.clause} · p.{b.policy_citation.page}
                              </span>
                              <span className="font-mono tabular-nums">
                                Remaining {formatInr(b.payable_amount)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-[#6d8281]">No adjudication snapshot recorded yet. Run Rules to calculate.</p>
                  )}
                </div>
              )}

              {activeTab === 'fraud' && (
                <div className="space-y-3">
                  {fraud_signals.length === 0 ? (
                    <div className="flex items-center gap-2 text-xs text-[#166550]">
                      <CheckCircle2 className="h-4 w-4" />
                      No fraud or document quality signals triggered.
                    </div>
                  ) : (
                    fraud_signals.map((sig) => (
                      <div key={sig.id} className="rounded-xl border border-[#e8f0ef] p-3.5 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[#a12c24]">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {formatFlagLabel(sig.flag_type)} · {sig.severity}
                          </span>
                          <span className="text-[#6d8281]">
                            {sig.resolved ? `Resolved by ${sig.resolved_by}` : 'Unresolved'}
                          </span>
                        </div>
                        <p className="font-medium text-[#122625]">{sig.title}</p>
                        <p className="text-[#4b6160]">{sig.evidence}</p>
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeTab === 'soap' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() =>
                        runAction('soap-submit', async () => {
                          await apiRequest(`/claims/${encodeURIComponent(claim.id)}/soap-submit`, {
                            method: 'POST',
                            body: JSON.stringify({}),
                          });
                          setActionMsg({ type: 'ok', text: 'Decision submitted & confirmed by SOAP core.' });
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#133a34] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0c2622] cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Submit Decision to SOAP Core
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() =>
                        runAction('soap-reconcile', async () => {
                          const r = await apiRequest<any>(`/claims/${encodeURIComponent(claim.id)}/soap-reconcile`, {
                            method: 'POST',
                          });
                          setActionMsg({
                            type: 'ok',
                            text: `Core status: ${r.status} · Ref: ${r.referenceNumber || '—'} · Payable: ${r.payableAmountInr ?? '—'}`,
                          });
                        })
                      }
                      className="rounded-lg border border-[#d4e1e0] px-3.5 py-2 text-xs font-medium text-[#122625] hover:bg-[#f5f8f8] cursor-pointer"
                    >
                      Reconcile Status
                    </button>
                  </div>
                  <div className="space-y-2">
                    {soap_submissions.map((s) => (
                      <div key={s.id} className="rounded-xl border border-[#e8f0ef] p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <StatusText status={s.status} />
                          <span className="font-mono text-[#6d8281]">Ref: {s.reference_number || '—'}</span>
                        </div>
                        <p className="font-mono text-[11px] text-[#6d8281]">
                          RequestId: {s.request_id} · Attempt {s.attempt_count}
                        </p>
                        {s.error_message && <p className="text-[#a12c24]">{s.error_message}</p>}
                      </div>
                    ))}
                    {soap_submissions.length === 0 && (
                      <p className="text-xs text-[#6d8281]">No SOAP submissions attempted for this claim yet.</p>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'audit' && (
                <div className="space-y-2.5 max-h-[440px] overflow-y-auto">
                  {officer_actions.map((act) => (
                    <div key={act.id} className="rounded-xl bg-[#f5f8f8] p-3 text-xs">
                      <p className="font-medium text-[#122625]">
                        Officer {act.action_type}: {act.old_decision || '—'} → {act.new_decision || '—'}
                      </p>
                      <p className="text-[#4b6160]">{act.reason}</p>
                      <p className="text-[11px] text-[#6d8281] mt-1">
                        {act.actor_name} · {formatDateTime(act.created_at)}
                      </p>
                    </div>
                  ))}
                  {audit_events.map((ev) => (
                    <div key={ev.id} className="border-b border-[#eef3f3] pb-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-medium text-[#122625]">{ev.event_type}</span>
                        <span className="text-[11px] text-[#6d8281]">{formatDateTime(ev.created_at)}</span>
                      </div>
                      <p className="text-[11px] text-[#4b6160]">Actor: {ev.actor}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
