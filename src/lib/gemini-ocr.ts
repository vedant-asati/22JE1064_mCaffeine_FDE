import { getOptionalEnv } from "@/lib/env";
import {
  parseCurrencyToPaise,
  parsePoDateToIso,
  parseQuantityMilli,
  validatePoChecks,
  type PoCheckResult,
} from "@/lib/money-and-dates";
import type { ParsedLineItem } from "@/lib/pdf-parser";

export interface RawGeminiPoJson {
  po_number?: string | null;
  po_date?: string | null;
  vendor_name?: string | null;
  document_total?: string | number | null;
  line_items?: Array<{
    sku?: string | null;
    description?: string | null;
    quantity?: string | number | null;
    unit_price?: string | number | null;
    line_total?: string | number | null;
  }>;
}

export interface GeminiOcrExtractionResult {
  ok: true;
  poNumber: string;
  poDateIso: string;
  vendorName: string;
  documentTotalPaise: number | null;
  lineItems: ParsedLineItem[];
  checks: PoCheckResult;
  model: string;
}

export type GeminiOcrOutcome =
  | GeminiOcrExtractionResult
  | { ok: false; error: string; status: number };

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    po_number: { type: "STRING" },
    po_date: { type: "STRING" },
    vendor_name: { type: "STRING" },
    document_total: { type: "STRING" },
    line_items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          sku: { type: "STRING" },
          description: { type: "STRING" },
          quantity: { type: "STRING" },
          unit_price: { type: "STRING" },
          line_total: { type: "STRING" },
        },
        required: ["sku", "description", "quantity", "unit_price", "line_total"],
      },
    },
  },
  required: ["po_number", "po_date", "vendor_name", "document_total", "line_items"],
};

const SYSTEM_PROMPT = `You are a strict Purchase Order OCR transcriber.
Read the attached PDF visually and extract the printed fields into JSON.
CRITICAL RULES:
1. Transcribe every number, quantity, unit price, line total, and PO/Grand Total EXACTLY as printed on the document.
2. NEVER auto-correct or recalculate a mismatched total or line amount. If the printed total disagrees with the line items, preserve the exact printed total.
3. Extract po_date verbatim or normalized as DD-MM-YYYY (day-month-year).
4. Extract vendor_name as the supplier company name only (exclude street address lines).
5. Ignore serial number columns (Sr., S.No) when extracting sku/item code.`;

/**
 * Normalize raw JSON returned by Gemini through deterministic date, currency,
 * and arithmetic validators so bad/invented values are caught cleanly.
 */
export function normalizeGeminiOcrPayload(
  raw: RawGeminiPoJson,
  model = "gemini-3.5-flash-lite"
): GeminiOcrExtractionResult {
  const poNumber = (raw.po_number ?? "").trim();
  const poDateIso = parsePoDateToIso(raw.po_date ?? "") ?? "";
  const vendorName = (raw.vendor_name ?? "").trim();
  const documentTotalPaise = parseCurrencyToPaise(raw.document_total);

  const lineItems: ParsedLineItem[] = [];
  for (const item of Array.isArray(raw.line_items) ? raw.line_items : []) {
    if (!item || typeof item !== "object") continue;
    const sku = (item.sku ?? "").trim();
    const description = (item.description ?? "").trim();
    const qtyMilli = parseQuantityMilli(item.quantity);
    const unitPricePaise = parseCurrencyToPaise(item.unit_price);
    const lineTotalPaise = parseCurrencyToPaise(item.line_total);

    if (
      sku &&
      description &&
      qtyMilli !== null &&
      qtyMilli > 0 &&
      unitPricePaise !== null &&
      unitPricePaise > 0 &&
      lineTotalPaise !== null &&
      lineTotalPaise >= 0
    ) {
      lineItems.push({
        sku,
        description,
        quantity: qtyMilli / 1000,
        unitPricePaise,
        lineTotalPaise,
      });
    }
  }

  const checks = validatePoChecks({
    poNumber,
    poDateIso,
    vendorName,
    documentTotalPaise,
    lineItems: lineItems.map((l) => ({
      sku: l.sku,
      description: l.description,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      lineTotalPaise: l.lineTotalPaise,
    })),
  });

  return {
    ok: true,
    poNumber,
    poDateIso,
    vendorName,
    documentTotalPaise,
    lineItems,
    checks,
    model,
  };
}

export async function extractPoWithGeminiOcr(
  pdfBytes: Uint8Array
): Promise<GeminiOcrOutcome> {
  const apiKey = getOptionalEnv("GEMINI_API_KEY");
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: "Gemini API key is not configured on the server.",
    };
  }

  const model = getOptionalEnv("GEMINI_OCR_MODEL", "gemini-3.5-flash-lite");
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const base64Pdf = Buffer.from(pdfBytes).toString("base64");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                inlineData: {
                  mimeType: "application/pdf",
                  data: base64Pdf,
                },
              },
              {
                text: SYSTEM_PROMPT,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
          responseSchema: RESPONSE_SCHEMA,
        },
      }),
    });

    if (res.status === 429) {
      return {
        ok: false,
        status: 429,
        error: "AI OCR free-tier rate limit reached. Please try again in a moment or enter manually.",
      };
    }

    if (!res.ok) {
      await res.text().catch(() => "");
      return {
        ok: false,
        status: 502,
        error: `AI OCR provider returned an error (HTTP ${res.status}). Please enter details manually.`,
      };
    }

    const payload = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return {
        ok: false,
        status: 422,
        error: "AI OCR returned an empty response. Please enter details manually.",
      };
    }

    const parsedJson = JSON.parse(rawText) as RawGeminiPoJson | null;
    if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
      return {
        ok: false,
        status: 422,
        error: "AI OCR returned an unreadable structure. Please enter details manually.",
      };
    }
    return normalizeGeminiOcrPayload(parsedJson, model);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        ok: false,
        status: 504,
        error: "AI OCR timed out. Please enter details manually.",
      };
    }
    return {
      ok: false,
      status: 502,
      error: "Failed to parse AI OCR response. Please enter details manually.",
    };
  } finally {
    clearTimeout(timeout);
  }
}
