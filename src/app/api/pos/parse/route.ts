import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser, hasRole } from "@/lib/auth";
import {
  apiError,
  getRequestId,
  handleUnexpectedError,
  logEvent,
} from "@/lib/logger";
import { parsePurchaseOrderPdf } from "@/lib/pdf-parser";
import { checkDuplicatePoNumber } from "@/lib/po-service";
import {
  downloadPdfBytes,
  isValidPdfMagicHeader,
  MAX_PDF_BYTES,
} from "@/lib/storage";

const parseRequestSchema = z.object({
  storagePath: z.string().trim().min(1),
  originalFilename: z.string().trim().min(1),
});

export async function POST(req: Request) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");
    if (!hasRole(user, "CREATOR")) {
      return apiError(403, "Only Creators can upload and parse PO PDFs.");
    }

    const body = await req.json().catch(() => null);
    const parsed = parseRequestSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "storagePath and originalFilename are required.");
    }

    const { storagePath, originalFilename } = parsed.data;
    if (!storagePath.startsWith(`pos/${user.id}/`)) {
      return apiError(403, "Unauthorized storage object path.");
    }

    const bytes = await downloadPdfBytes(storagePath);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_PDF_BYTES) {
      return apiError(400, "Uploaded PDF is empty or exceeds the 5 MB limit.");
    }
    if (!isValidPdfMagicHeader(bytes)) {
      return apiError(400, "Uploaded file is not a valid PDF document.");
    }

    const extracted = await parsePurchaseOrderPdf(bytes);

    let duplicatePo = false;
    let duplicateError: string | undefined;
    if (extracted.poNumber.trim()) {
      duplicatePo = await checkDuplicatePoNumber(extracted.poNumber);
      if (duplicatePo) {
        // Never leak whose PO it is or its contents
        duplicateError = `PO number ${extracted.poNumber} already exists in the system.`;
      }
    }

    logEvent("info", "PDF parsed", {
      route: "POST /api/pos/parse",
      requestId,
      userId: user.id,
      readable: extracted.readable,
      extractionMethod: extracted.extractionMethod,
      lineCount: extracted.lineItems.length,
      duplicatePo,
    });

    return NextResponse.json({
      storagePath,
      originalFilename,
      ...extracted,
      duplicatePo,
      duplicateError,
    });
  } catch (err) {
    return handleUnexpectedError(err, "POST /api/pos/parse", requestId);
  }
}
