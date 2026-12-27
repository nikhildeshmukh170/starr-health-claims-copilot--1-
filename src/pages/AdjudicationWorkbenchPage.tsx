import React, { useMemo, useState } from 'react';
import { formatInr } from '../utils/format';

/**
 * Interactive deterministic M7 rules calculator mirroring the server rules engine
 * (strictly arithmetic — zero LLM calls).
 */
export function AdjudicationWorkbenchPage() {
  const [plan, setPlan] = useState<'SMART' | 'FAMILY' | 'SENIOR'>('SENIOR');
  const [admissionDate, setAdmissionDate] = useState('2027-01-15');
  const [dischargeDate, setDischargeDate] = useState('2027-01-15');
  const [summaryText, setSummaryText] = useState('Day-care procedure completed');
  const [memberAge, setMemberAge] = useState(66);
  const [sumInsured, setSumInsured] = useState(500000);
  const [network, setNetwork] = useState(false);
  const [isCataract, setIsCataract] = useState(false);
  const [roomCharged, setRoomCharged] = useState(8000);
  const [associatedCharged, setAssociatedCharged] = useState(20000);
  const [pharmacyCharged, setPharmacyCharged] = useState(22000);
  const [nonPayableCharged, setNonPayableCharged] = useState(1000);

  const calc = useMemo(() => {
    const version = admissionDate >= '2027-01-01' ? 'v2' : 'v1';
    const isDaycare =
      version === 'v2' &&
      (/\bday[\s-]care\b/i.test(summaryText) || (admissionDate && admissionDate === dischargeDate));

    const billed = roomCharged + associatedCharged + pharmacyCharged + nonPayableCharged;
    let running = Math.max(0, billed - nonPayableCharged);

    const roomLimit =
      plan === 'FAMILY' ? 6000 : plan === 'SENIOR' ? 5000 : Math.round(sumInsured * 0.01);

    let roomDed = 0;
    let propDed = 0;
    if (!isDaycare && roomCharged > roomLimit) {
      roomDed = roomCharged - roomLimit;
      const ratio = roomLimit / roomCharged;
      propDed = associatedCharged - Math.round(associatedCharged * ratio);
      running = Math.max(0, running - roomDed - propDed);
    }

    let cataractDed = 0;
    if (isCataract) {
      const cap = plan === 'SMART' ? 40000 : plan === 'FAMILY' ? 35000 : 30000;
      if (running > cap) {
        cataractDed = running - cap;
        running = cap;
      }
    }

    const ageCopay = plan === 'SENIOR' ? 20 : plan === 'SMART' && memberAge >= 61 ? 10 : 0;
    const netCopay = version === 'v2' && !network ? 15 : 0;
    const totalCopayPct = Math.min(ageCopay + netCopay, 30);
    const copayDed = Math.round((running * totalCopayPct) / 100);
    const finalPayable = Math.max(0, running - copayDed);

    return {
      version,
      claimType: isDaycare ? 'daycare' : 'inpatient',
      billed,
      roomLimit,
      roomDed,
      propDed,
      cataractDed,
      ageCopay,
      netCopay,
      totalCopayPct,
      copayDed,
      finalPayable,
      payableBeforeCopay: running,
    };
  }, [
    plan, admissionDate, dischargeDate, summaryText, memberAge, sumInsured,
    network, isCataract, roomCharged, associatedCharged, pharmacyCharged, nonPayableCharged,
  ]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#122625]">Adjudication Workbench</h1>
        <p className="text-sm text-[#4b6160]">
          Interactive deterministic simulator for M7 boundary dates (2026-12-31 vs 2027-01-01), day-care classification, and 30%-capped co-pay.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 rounded-2xl border border-[#d4e1e0] bg-white p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="font-medium text-[#4b6160]">Policy Plan</label>
              <select
                value={plan}
                onChange={(e) => setPlan(e.target.value as any)}
                className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2"
              >
                <option value="SMART">Smart Health</option>
                <option value="FAMILY">Family Floater</option>
                <option value="SENIOR">Senior Care</option>
              </select>
            </div>
            <div>
              <label className="font-medium text-[#4b6160]">Admission Date</label>
              <input
                type="date"
                value={admissionDate}
                onChange={(e) => setAdmissionDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="font-medium text-[#4b6160]">Discharge Date</label>
              <input
                type="date"
                value={dischargeDate}
                onChange={(e) => setDischargeDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="font-medium text-[#4b6160]">Member Age</label>
              <input
                type="number"
                value={memberAge}
                onChange={(e) => setMemberAge(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="font-medium text-[#4b6160]">Sum Insured (INR)</label>
              <input
                type="number"
                value={sumInsured}
                onChange={(e) => setSumInsured(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 font-mono"
              />
            </div>
            <div className="flex flex-col justify-end gap-1.5 pb-1">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={network} onChange={(e) => setNetwork(e.target.checked)} />
                Network hospital
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={isCataract} onChange={(e) => setIsCataract(e.target.checked)} />
                Cataract procedure
              </label>
            </div>
          </div>

          <div className="text-xs">
            <label className="font-medium text-[#4b6160]">Discharge Summary Text</label>
            <input
              type="text"
              value={summaryText}
              onChange={(e) => setSummaryText(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs border-t border-[#e8f0ef] pt-4">
            <div>
              <label className="font-medium text-[#4b6160]">Room (1 day)</label>
              <input
                type="number"
                value={roomCharged}
                onChange={(e) => setRoomCharged(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="font-medium text-[#4b6160]">Nursing/Doctor/OT</label>
              <input
                type="number"
                value={associatedCharged}
                onChange={(e) => setAssociatedCharged(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="font-medium text-[#4b6160]">Pharmacy/Implants</label>
              <input
                type="number"
                value={pharmacyCharged}
                onChange={(e) => setPharmacyCharged(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="font-medium text-[#4b6160]">Non-payable (5.1)</label>
              <input
                type="number"
                value={nonPayableCharged}
                onChange={(e) => setNonPayableCharged(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3 py-2 font-mono"
              />
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-2xl border border-[#d4e1e0] bg-white p-6 space-y-4">
          <div className="flex items-center justify-between text-xs text-[#4b6160]">
            <span>Rules Version: <strong className="font-mono text-[#122625]">{calc.version}</strong></span>
            <span>Claim Type: <strong className="font-mono text-[#122625]">{calc.claimType}</strong></span>
          </div>

          <div className="divide-y divide-[#eef3f3] text-xs">
            <div className="flex justify-between py-2">
              <span className="text-[#4b6160]">Total Billed</span>
              <span className="font-mono tabular-nums">{formatInr(calc.billed)}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#4b6160]">Non-payables (clause 5.1)</span>
              <span className="font-mono tabular-nums text-[#a12c24]">−{formatInr(nonPayableCharged)}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#4b6160]">
                Room rent cap ({formatInr(calc.roomLimit)}/day){calc.claimType === 'daycare' ? ' — waived' : ''}
              </span>
              <span className="font-mono tabular-nums text-[#a12c24]">−{formatInr(calc.roomDed)}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#4b6160]">Proportionate deduction (clause 4.2)</span>
              <span className="font-mono tabular-nums text-[#a12c24]">−{formatInr(calc.propDed)}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#4b6160]">Cataract sub-limit (clause 4.3)</span>
              <span className="font-mono tabular-nums text-[#a12c24]">−{formatInr(calc.cataractDed)}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#4b6160]">
                Co-pay: min({calc.ageCopay}% + {calc.netCopay}%, 30%) = {calc.totalCopayPct}%
              </span>
              <span className="font-mono tabular-nums text-[#a12c24]">−{formatInr(calc.copayDed)}</span>
            </div>
          </div>

          <div className="rounded-xl bg-[#133a34] p-4 text-white flex items-baseline justify-between">
            <span className="text-xs text-white/80">Deterministic Final Payable</span>
            <span className="font-mono text-2xl font-semibold tabular-nums">
              {formatInr(calc.finalPayable)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
