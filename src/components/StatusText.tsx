import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MinusCircle,
  XCircle,
} from 'lucide-react';
import type { ClaimStatus, Decision } from '../types';

export function DecisionText({ decision }: { decision: Decision | null | undefined }) {
  if (!decision) {
    return <span className="text-xs text-[#6d8281]">Pending</span>;
  }
  switch (decision) {
    case 'approve':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#166550]">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          Approve
        </span>
      );
    case 'partial':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94600e]">
          <MinusCircle className="h-3.5 w-3.5 shrink-0" />
          Partial
        </span>
      );
    case 'query':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#a12c24]">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Query
        </span>
      );
    case 'reject':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569]">
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          Reject
        </span>
      );
  }
}

export function StatusText({ status }: { status: ClaimStatus | string }) {
  const normalized = status.toLowerCase();
  if (normalized === 'ready' || normalized === 'reviewed' || normalized === 'submitted' || normalized === 'confirmed') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#166550] capitalize">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        {status}
      </span>
    );
  }
  if (normalized === 'failed' || normalized === 'timeout') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#a12c24] capitalize">
        <XCircle className="h-3.5 w-3.5 shrink-0" />
        {status}
      </span>
    );
  }
  if (normalized === 'processing') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1b4f6e] capitalize">
        <Clock className="h-3.5 w-3.5 shrink-0" />
        Processing
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-[#4b6160] capitalize">
      <Clock className="h-3.5 w-3.5 shrink-0" />
      {status}
    </span>
  );
}
