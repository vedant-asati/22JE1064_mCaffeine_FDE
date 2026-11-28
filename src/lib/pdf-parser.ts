import { extractTextItems, type StructuredTextItem } from "unpdf";
import {
  parseCurrencyToPaise,
  parsePoDateToIso,
  parseQuantityMilli,
  validatePoChecks,
  type PoCheckResult,
} from "@/lib/money-and-dates";

export interface ParsedLineItem {
  sku: string;
  description: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export interface ParsedPoResult {
  readable: boolean;
  extractionMethod: "text_layer" | "manual" | "ocr_tesseract";
  unreadableReason?: string;
  poNumber: string;
  poDateIso: string;
  vendorName: string;
  documentTotalPaise: number | null;
  lineItems: ParsedLineItem[];
  checks: PoCheckResult;
  rawPreview?: string;
}

export interface OcrBoxItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Segment {
  x: number;
  rightX: number;
  y: number;
  text: string;
}

interface TextRow {
  y: number;
  items: OcrBoxItem[];
  segments: Segment[];
}

const PO_VOCAB = [
  "po",
  "p.o",
  "purchase",
  "order",
  "date",
  "vendor",
  "supplier",
  "sku",
  "description",
  "qty",
  "quantity",
  "price",
  "rate",
  "amount",
  "total",
];

/**
 * Group positioned text items into visual rows by Y coordinate (top-to-bottom),
 * and split horizontally distant items on the same row into distinct segments.
 */
function groupItemsIntoRows(pages: OcrBoxItem[][]): TextRow[] {
  const allRows: TextRow[] = [];

  for (const pageItems of pages) {
    const nonEmpty = pageItems
      .filter((it) => it.str && it.str.trim().length > 0)
      .sort((a, b) => {
        if (Math.abs(b.y - a.y) > 4) return b.y - a.y;
        return a.x - b.x;
      });

    const rows: TextRow[] = [];
    for (const item of nonEmpty) {
      let existing: TextRow | undefined;
      for (const r of rows) {
        let nearest = r.items[0];
        let minDx = Math.abs(item.x - nearest.x);
        for (let i = 1; i < r.items.length; i++) {
          const dx = Math.abs(item.x - r.items[i].x);
          if (dx < minDx) {
            minDx = dx;
            nearest = r.items[i];
          }
        }
        // Adapt Y tolerance slightly with horizontal distance so tilted scans stay grouped
        // while keeping small vertical tolerance when items stack at the same X coordinate.
        const adaptiveTol = 5.5 + Math.min(8, minDx * 0.035);
        if (Math.abs(nearest.y - item.y) <= adaptiveTol) {
          existing = r;
          break;
        }
      }
      if (existing) {
        existing.items.push(item);
      } else {
        rows.push({ y: item.y, items: [item], segments: [] });
      }
    }

    for (const row of rows) {
      row.items.sort((a, b) => a.x - b.x);
      const segments: Segment[] = [];
      for (const item of row.items) {
        const text = item.str.trim();
        const itemRight = item.x + Math.max(item.width, text.length * 4);
        const last = segments[segments.length - 1];
        if (last && item.x - last.rightX <= 22) {
          last.text = `${last.text} ${text}`.replace(/\s+/g, " ").trim();
          last.rightX = Math.max(last.rightX, itemRight);
        } else {
          segments.push({
            x: item.x,
            rightX: itemRight,
            y: row.y,
            text,
          });
        }
      }
      row.segments = segments;
      allRows.push(row);
    }
  }

  return allRows;
}

/**
 * Assess whether extracted PDF text is readable English/PO text vs garbled mojibake or empty scan.
 */
export function assessTextReadability(rawText: string): {
  readable: boolean;
  reason?: string;
} {
  const nonWs = rawText.replace(/\s+/g, "");
  if (nonWs.length < 40) {
    return {
      readable: false,
      reason:
        "This PDF has no usable text layer (it appears to be a scanned image). Please review or enter details manually.",
    };
  }

  let cleanChars = 0;
  let alphaNumChars = 0;
  for (const ch of nonWs) {
    const code = ch.charCodeAt(0);
    const isAsciiPrintable = code >= 0x20 && code <= 0x7e;
    const isAllowedSymbol =
      ch === "₹" ||
      ch === "–" ||
      ch === "—" ||
      ch === "‘" ||
      ch === "’" ||
      ch === "“" ||
      ch === "”" ||
      ch === "•";
    if (isAsciiPrintable || isAllowedSymbol) {
      cleanChars += 1;
    }
    if (/[A-Za-z0-9]/.test(ch)) {
      alphaNumChars += 1;
    }
  }

  const cleanRatio = cleanChars / nonWs.length;
  const alphaRatio = alphaNumChars / nonWs.length;

  if (cleanRatio < 0.85 || alphaRatio < 0.45) {
    return {
      readable: false,
      reason:
        "This PDF's text layer is garbled and cannot be read reliably.",
    };
  }

  const lower = rawText.toLowerCase();
  const matchedKeywords = PO_VOCAB.filter((kw) => lower.includes(kw));
  if (matchedKeywords.length < 2) {
    return {
      readable: false,
      reason:
        "Could not detect recognizable Purchase Order text in this PDF.",
    };
  }

  return { readable: true };
}

const HEADER_LABEL_GUARD =
  /^(?:purchase\s*order\s*no\.?|po\s*number|p\.?o\.?\s*(?:no\.?|#)|order\s*no\.?|po\s*date|order\s*date|date|currency|vendor|supplier|deliver\s*to|delivery|payment)\b/i;

function extractHeaderValue(
  rows: TextRow[],
  labelRegex: RegExp,
  options?: { maxX?: number; fromBottom?: boolean }
): string {
  const step = options?.fromBottom ? -1 : 1;
  const start = options?.fromBottom ? rows.length - 1 : 0;
  for (
    let rIdx = start;
    options?.fromBottom ? rIdx >= 0 : rIdx < rows.length;
    rIdx += step
  ) {
    const row = rows[rIdx];
    for (let sIdx = 0; sIdx < row.segments.length; sIdx++) {
      const seg = row.segments[sIdx];
      if (options?.maxX !== undefined && seg.x > options.maxX) continue;

      const match = seg.text.match(labelRegex);
      if (match) {
        const inlineValue = (match[1] ?? "").replace(/^[:#\-\s]+/, "").trim();
        if (inlineValue) return inlineValue;

        const nextSeg = row.segments[sIdx + 1];
        if (
          nextSeg &&
          (options?.maxX === undefined || nextSeg.x <= options.maxX) &&
          nextSeg.x - seg.rightX < 140 &&
          !HEADER_LABEL_GUARD.test(nextSeg.text.trim())
        ) {
          return nextSeg.text.replace(/^[:\-\s]+/, "").trim();
        }

        const nextRow = rows[rIdx + 1];
        if (nextRow) {
          const belowSeg = nextRow.segments.find(
            (ns) => Math.abs(ns.x - seg.x) < 60
          );
          if (belowSeg) return belowSeg.text.trim();
        }
      }
    }
  }
  return "";
}

interface TableColumnBounds {
  srCenter?: number;
  skuLeft: number;
  descLeft: number;
  qtyLeft: number;
  qtyCenter: number;
  priceCenter: number;
  amountCenter: number;
}

function detectTableColumns(row: TextRow): TableColumnBounds | null {
  type HeaderBox = { x: number; rightX: number };
  let skuBox: HeaderBox | undefined;
  let descBox: HeaderBox | undefined;
  let qtyBox: HeaderBox | undefined;
  let priceBox: HeaderBox | undefined;
  let amountBox: HeaderBox | undefined;
  let srBox: HeaderBox | undefined;

  const candidates: Array<{ x: number; rightX: number; text: string }> = row.items.map(
    (it) => ({
      x: it.x,
      rightX: it.x + Math.max(it.width, it.str.trim().length * 5),
      text: it.str,
    })
  );

  // Also include tight two-word pairs (word spacing <= 10px) for OCR boxes like "Unit" + "Price"
  for (let i = 0; i < row.items.length - 1; i++) {
    const a = row.items[i];
    const b = row.items[i + 1];
    const aRight = a.x + Math.max(a.width, a.str.trim().length * 5);
    if (b.x - aRight <= 10) {
      const bRight = b.x + Math.max(b.width, b.str.trim().length * 5);
      candidates.push({
        x: a.x,
        rightX: bRight,
        text: `${a.str.trim()} ${b.str.trim()}`,
      });
    }
  }

  for (const box of candidates) {
    const t = box.text.trim().toLowerCase();
    const compact = t.replace(/\s+/g, "");
    if (!t) continue;
    if (!srBox && (t === "sr." || t === "sr" || t === "s.no." || t === "s.no")) {
      srBox = { x: box.x, rightX: box.rightX };
    } else if (
      !skuBox &&
      (t === "sku" || t === "item code" || compact === "itemcode" || t === "code")
    ) {
      skuBox = { x: box.x, rightX: box.rightX };
    } else if (!descBox && t.includes("description")) {
      descBox = { x: box.x, rightX: box.rightX };
    } else if (!qtyBox && (t === "qty" || t === "quantity")) {
      qtyBox = { x: box.x, rightX: box.rightX };
    } else if (
      !priceBox &&
      (t.includes("unit price") ||
        compact.includes("unitprice") ||
        t.includes("rate") ||
        t === "price")
    ) {
      priceBox = { x: box.x, rightX: box.rightX };
    } else if (
      !amountBox &&
      (t.includes("amount") || t.includes("line total") || compact.includes("linetotal"))
    ) {
      amountBox = { x: box.x, rightX: box.rightX };
    }
  }

  if (!skuBox || !descBox || !qtyBox || !priceBox || !amountBox) {
    return null;
  }

  const centerOf = (b: HeaderBox) => (b.x + b.rightX) / 2;

  return {
    srCenter: srBox ? centerOf(srBox) : undefined,
    skuLeft: skuBox.x,
    descLeft: descBox.x,
    qtyLeft: qtyBox.x,
    qtyCenter: centerOf(qtyBox),
    priceCenter: centerOf(priceBox),
    amountCenter: centerOf(amountBox),
  };
}

function isFooterOrStopRow(rowTextLower: string): boolean {
  return (
    /\bpo\s*total\b/.test(rowTextLower) ||
    /\bgrand\s*total\b/.test(rowTextLower) ||
    /\btotal\s*amount\b/.test(rowTextLower) ||
    /\bsub\s*total\b/.test(rowTextLower) ||
    rowTextLower.startsWith("terms:") ||
    rowTextLower.startsWith("notes:") ||
    rowTextLower.includes("authorised signatory") ||
    rowTextLower.includes("authorized signatory")
  );
}

function extractLineItems(rows: TextRow[]): ParsedLineItem[] {
  const items: ParsedLineItem[] = [];
  let cols: TableColumnBounds | null = null;

  for (const row of rows) {
    const detected = detectTableColumns(row);
    if (detected) {
      cols = detected;
      continue;
    }
    if (!cols) continue;

    const rowText = row.items.map((i) => i.str.trim()).join(" ").trim();
    if (!rowText) continue;

    if (isFooterOrStopRow(rowText.toLowerCase())) {
      cols = null;
      continue;
    }

    const skuParts: string[] = [];
    const descParts: string[] = [];
    const qtyParts: string[] = [];
    const priceParts: string[] = [];
    const amountParts: string[] = [];

    const skuDescBoundary = (cols.skuLeft + cols.descLeft) / 2;
    const numericZoneStart = cols.qtyLeft - 38;

    const numericTokens: OcrBoxItem[] = [];

    for (const item of row.items) {
      const txt = item.str.trim();
      if (!txt) continue;

      if (cols.srCenter !== undefined && item.x < (cols.srCenter + cols.skuLeft) / 2) {
        continue;
      }

      const isPureNumericToken = /^[\d,]+(?:\.\d+)?$/.test(txt);
      const belongsToDescription =
        item.x < skuDescBoundary
          ? false
          : item.x < numericZoneStart ||
            (item.x < cols.qtyLeft && !isPureNumericToken);

      if (item.x < skuDescBoundary) {
        skuParts.push(txt);
      } else if (belongsToDescription) {
        descParts.push(txt);
      } else {
        numericTokens.push(item);
      }
    }

    // Merge currency prefix + number ("Rs." + "3,200.00") or number + suffix ("3,200" + "/-") without merging across columns
    const numericCells: Array<{ x: number; rightX: number; text: string }> = [];
    const prefixCurrencyRe = /^(?:₹|rs\.?|inr)$/i;
    const suffixCurrencyRe = /^(?:\/-|inr)$/i;
    for (const tok of numericTokens) {
      const txt = tok.str.trim();
      const rightX = tok.x + Math.max(tok.width, txt.length * 4);
      const last = numericCells[numericCells.length - 1];
      if (
        last &&
        tok.x - last.rightX <= 20 &&
        (prefixCurrencyRe.test(last.text.trim()) || suffixCurrencyRe.test(txt))
      ) {
        last.text = `${last.text} ${txt}`;
        last.rightX = Math.max(last.rightX, rightX);
      } else {
        numericCells.push({ x: tok.x, rightX, text: txt });
      }
    }

    for (const cell of numericCells) {
      const cellCenter = (cell.x + cell.rightX) / 2;
      const distQty = Math.abs(cellCenter - cols.qtyCenter);
      const distPrice = Math.abs(cellCenter - cols.priceCenter);
      const distAmount = Math.abs(cellCenter - cols.amountCenter);
      const minDist = Math.min(distQty, distPrice, distAmount);
      if (minDist === distQty) {
        qtyParts.push(cell.text);
      } else if (minDist === distPrice) {
        priceParts.push(cell.text);
      } else {
        amountParts.push(cell.text);
      }
    }

    const sku = skuParts.join(" ").trim();
    const desc = descParts.join(" ").trim();
    const qtyStr = qtyParts.join(" ").trim();
    const priceStr = priceParts.join(" ").trim();
    const amountStr = amountParts.join(" ").trim();

    if (!sku && desc && !qtyStr && !priceStr && !amountStr && items.length > 0) {
      items[items.length - 1].description = `${items[items.length - 1].description} ${desc}`.trim();
      continue;
    }

    const qtyMilli = parseQuantityMilli(qtyStr);
    const unitPricePaise = parseCurrencyToPaise(priceStr);
    const lineTotalPaise = parseCurrencyToPaise(amountStr);

    if (
      sku &&
      desc &&
      qtyMilli !== null &&
      qtyMilli > 0 &&
      unitPricePaise !== null &&
      unitPricePaise > 0 &&
      lineTotalPaise !== null &&
      lineTotalPaise >= 0
    ) {
      items.push({
        sku,
        description: desc,
        quantity: qtyMilli / 1000,
        unitPricePaise,
        lineTotalPaise,
      });
    }
  }

  return items;
}

/**
 * Shared coordinate-aware PO parser used by both unpdf text-layer extraction
 * and browser Tesseract OCR bounding boxes.
 */
export function parsePositionedTextItems(
  pages: OcrBoxItem[][],
  method: "text_layer" | "ocr_tesseract" = "text_layer"
): ParsedPoResult {
  const rows = groupItemsIntoRows(pages);

  const rawText = rows
    .map((r) => r.segments.map((s) => s.text).join(" "))
    .join("\n");

  const readability = assessTextReadability(rawText);
  if (!readability.readable) {
    const emptyChecks = validatePoChecks({
      poNumber: "",
      poDateIso: "",
      vendorName: "",
      documentTotalPaise: null,
      lineItems: [],
    });
    return {
      readable: false,
      extractionMethod: "manual",
      unreadableReason: readability.reason,
      poNumber: "",
      poDateIso: "",
      vendorName: "",
      documentTotalPaise: null,
      lineItems: [],
      checks: emptyChecks,
    };
  }

  const poNumberRaw = extractHeaderValue(
    rows,
    /^(?:purchase\s*order\s*no\.?|po\s*number|p\.?o\.?\s*(?:no\.?|#)|order\s*no\.?)\s*:?\s*(.*)$/i,
    { maxX: 400 }
  );

  const poDateRaw = extractHeaderValue(
    rows,
    /^(?:po\s*date|order\s*date|date)\s*:?\s*(.*)$/i
  );
  const poDateIso = parsePoDateToIso(poDateRaw) ?? "";

  const vendorName = extractHeaderValue(
    rows,
    /^(?:vendor|supplier)(?:\s*name)?\s*:?\s*(.*)$/i,
    { maxX: 350 }
  );

  const totalRaw = extractHeaderValue(
    rows,
    /^(?:po\s*total|grand\s*total|total\s*amount|net\s*total|total)\s*:?\s*(.*)$/i,
    { fromBottom: true }
  );
  const documentTotalPaise = parseCurrencyToPaise(totalRaw);

  const lineItems = extractLineItems(rows);

  const checks = validatePoChecks({
    poNumber: poNumberRaw,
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
    readable: true,
    extractionMethod: method,
    poNumber: poNumberRaw,
    poDateIso,
    vendorName,
    documentTotalPaise,
    lineItems,
    checks,
    rawPreview: rawText.slice(0, 800),
  };
}

export async function parsePurchaseOrderPdf(
  pdfBytes: Uint8Array
): Promise<ParsedPoResult> {
  try {
    // Pass a copy because pdf.js transfers/detaches the underlying ArrayBuffer
    const { items: pageItems } = await extractTextItems(new Uint8Array(pdfBytes));
    const normalizedPages: OcrBoxItem[][] = pageItems.map((items) =>
      (items as StructuredTextItem[]).map((it) => ({
        str: it.str,
        x: it.x,
        y: it.y,
        width: it.width,
        height: it.height,
      }))
    );
    return parsePositionedTextItems(normalizedPages, "text_layer");
  } catch {
    const emptyChecks = validatePoChecks({
      poNumber: "",
      poDateIso: "",
      vendorName: "",
      documentTotalPaise: null,
      lineItems: [],
    });
    return {
      readable: false,
      extractionMethod: "manual",
      unreadableReason:
        "This PDF could not be read automatically (malformed, corrupt, or password-protected). Please verify or enter details manually.",
      poNumber: "",
      poDateIso: "",
      vendorName: "",
      documentTotalPaise: null,
      lineItems: [],
      checks: emptyChecks,
    };
  }
}
