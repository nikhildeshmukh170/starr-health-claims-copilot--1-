import type { ClaimLineItemRecord, LineItemCategory } from '../types.js';

/**
 * Clause 5.1 non-payable items from all three actual Starr Health policy wordings:
 * admission kit, toiletries, attendant charges, documentation charges, gloves,
 * diet charges for attendant, telephone charges, cosmetic charges.
 */
export const NON_PAYABLE_KEYWORDS = [
  'admission kit',
  'toiletries',
  'toiletry',
  'attendant charge',
  'attendant fee',
  'attendant diet',
  'diet charges for attendant',
  'documentation charge',
  'documentation fee',
  'mrd charge',
  'gloves',
  'telephone charge',
  'phone charge',
  'cosmetic',
  'registration fee',
  'service charge',
  'towel',
  'sanitizer',
  'tissue',
];

export function isNonPayableItem(item: {
  description: string;
  category?: LineItemCategory;
}): boolean {
  if (item.category === 'non_payable') return true;
  const desc = item.description.toLowerCase();
  return NON_PAYABLE_KEYWORDS.some((kw) => desc.includes(kw));
}

export interface NonPayableResult {
  totalNonPayablePaise: number;
  items: ClaimLineItemRecord[];
}

export function calculateNonPayables(lineItems: ClaimLineItemRecord[]): NonPayableResult {
  const matched = lineItems.filter((item) => isNonPayableItem(item));
  const totalNonPayablePaise = matched.reduce((sum, item) => sum + Math.round(item.total_paise), 0);
  return {
    totalNonPayablePaise,
    items: matched,
  };
}
