import { GoogleGenAI } from '@google/genai';
import fs from 'node:fs';
import type { LineItemCategory, PageClass, PolicyClauseRecord } from '../types.js';

export interface ExtractedDocumentPayload {
  provider: 'gemini' | 'unavailable';
  page_classification: PageClass;
  raw_text: string;
  confidence: number | null;
  requires_manual_review: boolean;
  error?: string;
  fields: {
    patient_name?: string | null;
    patient_age?: number | null;
    patient_gender?: string | null;
    patient_dob?: string | null;
    hospital_name?: string | null;
    hospital_reg_no?: string | null;
    claim_id?: string | null;
    policy_number?: string | null;
    bill_number?: string | null;
    admission_date?: string | null;
    discharge_date?: string | null;
    diagnosis?: string | null;
    discharge_summary_excerpt?: string | null;
    total_billed_inr?: number | null;
    room_days?: number | null;
    icu_days?: number | null;
    room_rent_per_day_inr?: number | null;
    icu_rent_per_day_inr?: number | null;
  };
  line_items: Array<{
    description: string;
    category: LineItemCategory;
    quantity?: number | null;
    unit_price_inr?: number | null;
    total_inr: number;
    confidence: number;
  }>;
}

export interface ClauseExplanationResult {
  provider: 'gemini' | 'unavailable';
  explanation: string;
  citations: Array<{
    document: string;
    clause: string;
    page: number;
    supporting_text: string;
  }>;
  unresolved: boolean;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if ((process.env.OCR_PROVIDER || 'gemini') === 'disabled') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getModel(): string {
  return process.env.GEMINI_MODEL || 'gemini-2.5-flash';
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
}

export async function extractDocumentWithProvider(params: {
  filePath: string;
  mimeType: string;
  filename: string;
}): Promise<ExtractedDocumentPayload> {
  const ai = getGeminiClient();
  if (!ai) {
    // Graceful fallback: NEVER fabricate extraction results!
    return {
      provider: 'unavailable',
      page_classification: 'other',
      raw_text: '',
      confidence: null,
      requires_manual_review: true,
      error: 'OCR/LLM provider is not configured (missing GEMINI_API_KEY). Document preserved for officer manual review.',
      fields: {},
      line_items: [],
    };
  }

  try {
    const fileBuf = fs.readFileSync(params.filePath);
    const base64 = fileBuf.toString('base64');
    const isPdf = params.mimeType === 'application/pdf';
    const contentType = isPdf ? 'document' : 'image';

    const interaction = await ai.interactions.create({
      model: getModel(),
      system_instruction:
        'You are a careful health insurance document extraction engine. Extract ONLY values visibly printed or handwritten in the document. NEVER invent missing values—use null if uncertain or absent. NEVER calculate payable amounts. Classify the page as bill, discharge, prescription, ID, or other. Return strict JSON matching the schema.',
      input: [
        {
          type: contentType as any,
          mime_type: params.mimeType,
          data: base64,
        },
        {
          type: 'text',
          text: `Extract structured insurance claim fields, line items, and a verbatim text summary from "${params.filename}". For dates use YYYY-MM-DD when readable. Note if the discharge summary contains "day care" or "day-care".`,
        },
      ],
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            page_classification: {
              type: 'string',
              enum: ['bill', 'discharge', 'prescription', 'ID', 'other'],
            },
            raw_text: { type: 'string' },
            confidence: { type: 'number' },
            fields: {
              type: 'object',
              properties: {
                patient_name: { type: 'string' },
                patient_age: { type: 'number' },
                patient_gender: { type: 'string' },
                patient_dob: { type: 'string' },
                hospital_name: { type: 'string' },
                hospital_reg_no: { type: 'string' },
                policy_number: { type: 'string' },
                bill_number: { type: 'string' },
                admission_date: { type: 'string' },
                discharge_date: { type: 'string' },
                diagnosis: { type: 'string' },
                discharge_summary_excerpt: { type: 'string' },
                total_billed_inr: { type: 'number' },
                room_days: { type: 'number' },
                icu_days: { type: 'number' },
                room_rent_per_day_inr: { type: 'number' },
                icu_rent_per_day_inr: { type: 'number' },
              },
            },
            line_items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  description: { type: 'string' },
                  category: {
                    type: 'string',
                    enum: [
                      'room_rent',
                      'icu',
                      'nursing',
                      'doctor',
                      'surgeon',
                      'anaesthetist',
                      'ot',
                      'pharmacy',
                      'implants',
                      'consumables',
                      'diagnostics',
                      'non_payable',
                      'other',
                    ],
                  },
                  quantity: { type: 'number' },
                  unit_price_inr: { type: 'number' },
                  total_inr: { type: 'number' },
                  confidence: { type: 'number' },
                },
                required: ['description', 'category', 'total_inr'],
              },
            },
          },
          required: ['page_classification', 'raw_text', 'fields', 'line_items'],
        },
      },
    });

    const text = interaction.output_text?.trim();
    if (!text) {
      throw new Error('Empty structured output from Gemini interaction');
    }
    const parsed = JSON.parse(text);
    const conf = typeof parsed.confidence === 'number' ? parsed.confidence : 0.8;

    return {
      provider: 'gemini',
      page_classification: parsed.page_classification || 'other',
      raw_text: parsed.raw_text || '',
      confidence: conf,
      requires_manual_review: conf < 0.7,
      fields: parsed.fields || {},
      line_items: Array.isArray(parsed.line_items)
        ? parsed.line_items.map((li: any) => ({
            description: String(li.description || ''),
            category: (li.category || 'other') as LineItemCategory,
            quantity: typeof li.quantity === 'number' ? li.quantity : null,
            unit_price_inr: typeof li.unit_price_inr === 'number' ? li.unit_price_inr : null,
            total_inr: Number(li.total_inr || 0),
            confidence: typeof li.confidence === 'number' ? li.confidence : conf,
          }))
        : [],
    };
  } catch (err: any) {
    return {
      provider: 'unavailable',
      page_classification: 'other',
      raw_text: '',
      confidence: null,
      requires_manual_review: true,
      error: `Extraction failed: ${err?.message || 'Unknown error'}. Marked for officer manual review.`,
      fields: {},
      line_items: [],
    };
  }
}

/**
 * Explains relevant policy clauses strictly using supplied verbatim policy text.
 * NEVER calculates or modifies payable amounts.
 */
export async function explainPolicyClauses(params: {
  question: string;
  matchedClauses: PolicyClauseRecord[];
}): Promise<ClauseExplanationResult> {
  if (params.matchedClauses.length === 0) {
    return {
      provider: 'unavailable',
      explanation: 'No matching clause could be located in the imported policy wordings. Marked unresolved for officer review.',
      citations: [],
      unresolved: true,
    };
  }

  const ai = getGeminiClient();
  const baseCitations = params.matchedClauses.slice(0, 5).map((c) => ({
    document: c.document_name,
    clause: c.clause_id,
    page: c.page_number,
    supporting_text: c.clause_text,
  }));

  if (!ai) {
    return {
      provider: 'unavailable',
      explanation:
        'Showing verbatim matched policy clauses directly from the imported PDFs (LLM reasoning is unavailable because GEMINI_API_KEY is not configured).',
      citations: baseCitations,
      unresolved: false,
    };
  }

  try {
    const context = baseCitations
      .map((c) => `[${c.document} | Clause ${c.clause} | Page ${c.page}]: ${c.supporting_text}`)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: getModel(),
      system_instruction:
        'You are a Starr Health policy clause analyst. Explain only what the provided verbatim clauses state. Cite exact clause numbers. NEVER calculate, estimate, or alter claim payable amounts.',
      input: `Question: ${params.question}\n\nPolicy Clauses:\n${context}`,
      store: false,
    });

    return {
      provider: 'gemini',
      explanation:
        interaction.output_text?.trim() ||
        'Matched policy clauses retrieved; please verify verbatim text below.',
      citations: baseCitations,
      unresolved: false,
    };
  } catch {
    return {
      provider: 'unavailable',
      explanation: 'LLM explanation call failed; returning verbatim matched policy clauses for officer review.',
      citations: baseCitations,
      unresolved: false,
    };
  }
}
