const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export const MAX_PAISE = 9_999_999_999_999; // Safely fits JS safe integer & PostgreSQL bigint
export const MAX_QTY_MILLI = 999_999_999_000; // Fits PostgreSQL numeric(12,3)

/**
 * Parse currency strings like "₹1,24,500.00", "Rs. 124500", "INR 1,24,500",
 * "Rs. 1,24,500/-", "-₹1,200.00", or numbers into integer paise without float drift.
 */
export function parseCurrencyToPaise(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    const scaled = Math.round(input * 100);
    if (!Number.isSafeInteger(scaled) || Math.abs(scaled) > MAX_PAISE) return null;
    return scaled;
  }

  let trimmed = input.trim();
  if (!trimmed) return null;

  let isLeadingNeg = false;
  if (trimmed.startsWith("-")) {
    isLeadingNeg = true;
    trimmed = trimmed.slice(1).trim();
  }

  // Strip currency prefixes/suffixes, trailing "/-", and whitespace/commas
  const cleaned = trimmed
    .replace(/^(?:₹|rs\.?|inr)\s*/i, "")
    .replace(/\s*(?:₹|rs\.?|inr)$/i, "")
    .replace(/\s*\/-\s*$/, "")
    .replace(/,/g, "")
    .trim();

  const match = cleaned.match(/^(-?\d*)(?:\.(\d+))?$/);
  if (!match || (!match[1] && !match[2])) return null;

  const isNeg = isLeadingNeg || match[1].startsWith("-");
  const wholePart = match[1].startsWith("-") ? match[1].slice(1) : match[1];
  if (wholePart.length > 13) return null;
  const whole = wholePart ? Number.parseInt(wholePart, 10) : 0;
  if (!Number.isSafeInteger(whole)) return null;

  const fracRaw = match[2] ?? "";
  const padded = (fracRaw + "000").slice(0, 3);
  let paiseFrac = Number.parseInt(padded.slice(0, 2), 10);
  if (Number.parseInt(padded[2], 10) >= 5) {
    paiseFrac += 1;
  }

  const total = whole * 100 + paiseFrac;
  if (!Number.isSafeInteger(total) || total > MAX_PAISE) return null;
  return isNeg ? -total : total;
}

/**
 * Parse quantity string/number into milli-units (1000 = 1.000) to avoid float error.
 */
export function parseQuantityMilli(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    const scaled = Math.round(input * 1000);
    if (!Number.isSafeInteger(scaled) || Math.abs(scaled) > MAX_QTY_MILLI) return null;
    return scaled;
  }
  const cleaned = input.trim().replace(/,/g, "");
  const match = cleaned.match(/^(-?\d+)(?:\.(\d+))?$/);
  if (!match) return null;

  const isNeg = match[1].startsWith("-");
  const wholePart = isNeg ? match[1].slice(1) : match[1];
  if (wholePart.length > 9) return null;
  const whole = Number.parseInt(wholePart, 10);
  if (!Number.isSafeInteger(whole)) return null;

  const fracRaw = match[2] ?? "";
  const padded = (fracRaw + "0000").slice(0, 4);
  let milli = Number.parseInt(padded.slice(0, 3), 10);
  if (Number.parseInt(padded[3], 10) >= 5) milli += 1;
  const total = whole * 1000 + milli;
  if (!Number.isSafeInteger(total) || total > MAX_QTY_MILLI) return null;
  return isNeg ? -total : total;
}

export function computeExpectedLineTotalPaise(
  quantity: number | string,
  unitPricePaise: number
): number | null {
  const qtyMilli = parseQuantityMilli(quantity);
  if (
    qtyMilli === null ||
    qtyMilli <= 0 ||
    !Number.isSafeInteger(unitPricePaise) ||
    unitPricePaise <= 0 ||
    unitPricePaise > MAX_PAISE
  ) {
    return null;
  }
  // Exact integer arithmetic via BigInt: (qtyMilli * unitPricePaise + 500) / 1000
  const expected =
    (BigInt(qtyMilli) * BigInt(unitPricePaise) + BigInt(500)) / BigInt(1000);
  if (expected > BigInt(MAX_PAISE)) return null;
  return Number(expected);
}

export function formatPaiseToInr(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const formattedRupees = rupees.toLocaleString("en-IN");
  return `${sign}₹${formattedRupees}.${String(rem).padStart(2, "0")}`;
}

export function paiseToDecimalString(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${sign}${rupees}.${String(rem).padStart(2, "0")}`;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function toIso(year: number, month: number, day: number): string | null {
  if (!isValidCalendarDate(year, month, day)) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Parse DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY, DD Mon YYYY, or YYYY-MM-DD into ISO YYYY-MM-DD.
 * Assumes day-month-year for numeric DMY formats.
 */
export function parsePoDateToIso(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.trim();
  if (!s) return null;

  // ISO YYYY-MM-DD
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    return toIso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY
  const dmyMatch = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmyMatch) {
    return toIso(Number(dmyMatch[3]), Number(dmyMatch[2]), Number(dmyMatch[1]));
  }

  // DD Mon YYYY, DD-Mon-YYYY, or DD/Mon/YYYY (optional comma)
  const textMatch = s.match(/^(\d{1,2})[\s\-\/\.]+([A-Za-z]+),?[\s\-\/\.]+(\d{4})$/);
  if (textMatch) {
    const mon = MONTHS[textMatch[2].toLowerCase()];
    if (!mon) return null;
    return toIso(Number(textMatch[3]), mon, Number(textMatch[1]));
  }

  return null;
}

export function formatIsoToDisplayDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

const EXTRACTION_LABELS: Record<string, string> = {
  text_layer: "Digital PDF",
  ocr_tesseract: "Local OCR",
  ocr_gemini: "Gemini AI OCR",
  manual: "Manual Entry",
};

export function formatExtractionMethod(method: string | null | undefined): string {
  if (!method) return "Unknown";
  return EXTRACTION_LABELS[method] ?? method;
}

export interface LineItemCheckInput {
  sku: string;
  description: string;
  quantity: number | string;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export interface PoCheckResult {
  validForSubmit: boolean;
  calculatedTotalPaise: number;
  totalsMatch: boolean | null; // null when there are 0 line items ("Line items not checked")
  lineItemsChecked: boolean;
  fieldErrors: Record<string, string>;
  lineErrors: Array<{ index: number; message: string }>;
  warnings: string[];
}

export const RUPEE_TOLERANCE_PAISE = 100; // ₹1

export function validatePoChecks(params: {
  poNumber?: string | null;
  poDateIso?: string | null;
  vendorName?: string | null;
  documentTotalPaise?: number | null;
  lineItems: LineItemCheckInput[];
}): PoCheckResult {
  const fieldErrors: Record<string, string> = {};
  const lineErrors: Array<{ index: number; message: string }> = [];
  const warnings: string[] = [];

  if (!params.poNumber || !params.poNumber.trim()) {
    fieldErrors.poNumber = "PO number is required.";
  }
  if (!params.poDateIso || !parsePoDateToIso(params.poDateIso)) {
    fieldErrors.poDate = "Valid PO date is required (DD-MM-YYYY or YYYY-MM-DD).";
  }
  if (!params.vendorName || !params.vendorName.trim()) {
    fieldErrors.vendorName = "Vendor name is required.";
  }
  if (
    params.documentTotalPaise === null ||
    params.documentTotalPaise === undefined ||
    !Number.isSafeInteger(params.documentTotalPaise) ||
    params.documentTotalPaise <= 0 ||
    params.documentTotalPaise > MAX_PAISE
  ) {
    fieldErrors.documentTotal = "PO total must be a valid positive amount.";
  }

  let calculatedTotalPaise = 0;
  params.lineItems.forEach((item, index) => {
    const qtyMilli = parseQuantityMilli(item.quantity);
    const msgs: string[] = [];

    if (!item.sku.trim()) msgs.push("SKU is required");
    if (!item.description.trim()) msgs.push("Description is required");
    if (qtyMilli === null || qtyMilli <= 0) msgs.push("Quantity must be positive");
    if (
      !Number.isSafeInteger(item.unitPricePaise) ||
      item.unitPricePaise <= 0 ||
      item.unitPricePaise > MAX_PAISE
    ) {
      msgs.push("Unit price must be a valid positive amount");
    }
    if (
      !Number.isSafeInteger(item.lineTotalPaise) ||
      item.lineTotalPaise < 0 ||
      item.lineTotalPaise > MAX_PAISE
    ) {
      msgs.push("Line total must be a valid non-negative amount");
    }

    if (qtyMilli !== null && qtyMilli > 0 && item.unitPricePaise > 0) {
      const expected = computeExpectedLineTotalPaise(item.quantity, item.unitPricePaise);
      if (
        expected !== null &&
        ((expected > 0 && item.lineTotalPaise === 0) ||
          Math.abs(expected - item.lineTotalPaise) > RUPEE_TOLERANCE_PAISE)
      ) {
        msgs.push(
          `Line math mismatch: expected ${formatPaiseToInr(expected)}, got ${formatPaiseToInr(item.lineTotalPaise)}`
        );
      }
    }

    if (Number.isFinite(item.lineTotalPaise) && item.lineTotalPaise >= 0) {
      calculatedTotalPaise += item.lineTotalPaise;
    }

    if (msgs.length > 0) {
      lineErrors.push({ index, message: msgs.join("; ") });
    }
  });

  let totalsMatch: boolean | null = null;
  let lineItemsChecked = false;

  if (params.lineItems.length === 0) {
    totalsMatch = null;
    lineItemsChecked = false;
    warnings.push("Line items not checked");
  } else {
    lineItemsChecked = true;
    if (
      params.documentTotalPaise !== null &&
      params.documentTotalPaise !== undefined &&
      params.documentTotalPaise > 0
    ) {
      const diff = Math.abs(calculatedTotalPaise - params.documentTotalPaise);
      totalsMatch = diff <= RUPEE_TOLERANCE_PAISE;
      if (!totalsMatch) {
        fieldErrors.documentTotal = `PO maths mismatch: lines sum to ${formatPaiseToInr(
          calculatedTotalPaise
        )} vs PO total ${formatPaiseToInr(params.documentTotalPaise)}`;
      }
    } else {
      totalsMatch = false;
    }
  }

  const validForSubmit =
    Object.keys(fieldErrors).length === 0 &&
    lineErrors.length === 0 &&
    (totalsMatch === true || params.lineItems.length === 0);

  return {
    validForSubmit,
    calculatedTotalPaise,
    totalsMatch,
    lineItemsChecked,
    fieldErrors,
    lineErrors,
    warnings,
  };
}
