import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser, hasRole } from "@/lib/auth";
import {
  apiError,
  getRequestId,
  handleUnexpectedError,
  logEvent,
} from "@/lib/logger";
import { parsePositionedTextItems } from "@/lib/pdf-parser";
import {
  checkDuplicatePdfHash,
  checkDuplicatePoNumber,
} from "@/lib/po-service";
import {
  computeSha256Hex,
  downloadPdfBytes,
  isOwnedStoragePath,
  isValidPdfMagicHeader,
  MAX_PDF_BYTES,
} from "@/lib/storage";

const itemSchema = z.object({
  str: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

const requestSchema = z.object({
  storagePath: z.string().trim().min(1),
  originalFilename: z.string().trim().min(1),
  pages: z.array(z.array(itemSchema)).min(1),
});

export async function POST(req: Request) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");
    if (!hasRole(user, "CREATOR")) {
      return apiError(403, "Only Creators can parse PO documents.");
    }

    const body = await req.json().catch(() => null);
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "Invalid OCR text items payload.");
    }

    const { storagePath, originalFilename, pages } = parsed.data;
    if (!isOwnedStoragePath(storagePath, user.id)) {
      return apiError(403, "Unauthorized storage object path.");
    }

    const bytes = await downloadPdfBytes(storagePath);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_PDF_BYTES) {
      return apiError(400, "Uploaded PDF is empty or exceeds the 5 MB limit.");
    }
    if (!isValidPdfMagicHeader(bytes)) {
      return apiError(400, "Uploaded file is not a valid PDF document.");
    }

    const pdfSha256 = computeSha256Hex(bytes);
    const duplicateFile = await checkDuplicatePdfHash(pdfSha256);

    const extracted = parsePositionedTextItems(pages, "ocr_tesseract");

    let duplicatePo = false;
    if (extracted.poNumber.trim()) {
      duplicatePo = await checkDuplicatePoNumber(extracted.poNumber);
    }

    let duplicateError: string | undefined;
    if (duplicateFile) {
      duplicateError =
        "An identical PDF file (matching SHA-256 content hash) has already been uploaded.";
    } else if (duplicatePo) {
      duplicateError = `PO number ${extracted.poNumber} already exists in the system.`;
    }

    logEvent("info", "Local Tesseract OCR items parsed", {
      route: "POST /api/pos/parse-ocr-items",
      requestId,
      userId: user.id,
      readable: extracted.readable,
      extractionMethod: extracted.extractionMethod,
      lineCount: extracted.lineItems.length,
      duplicatePo,
      duplicateFile,
    });

    return NextResponse.json({
      storagePath,
      originalFilename,
      pdfSha256,
      ...extracted,
      duplicateFile,
      duplicatePo,
      duplicateError,
    });
  } catch (err) {
    return handleUnexpectedError(err, "POST /api/pos/parse-ocr-items", requestId);
  }
}
