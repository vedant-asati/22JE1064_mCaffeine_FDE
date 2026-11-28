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
  resolveOwnedExcludePoId,
} from "@/lib/po-service";
import { fetchValidatedCreatorPdf } from "@/lib/storage";

const itemSchema = z.object({
  str: z.string().max(500),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

const requestSchema = z.object({
  storagePath: z.string().trim().min(1),
  originalFilename: z.string().trim().min(1),
  excludePoId: z.string().trim().optional(),
  pages: z.array(z.array(itemSchema).max(2500)).min(1).max(20),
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
    const pdfRes = await fetchValidatedCreatorPdf(storagePath, user.id);
    if (!pdfRes.ok) {
      return apiError(pdfRes.status, pdfRes.error);
    }

    const ownedExcludeId = await resolveOwnedExcludePoId(
      user.id,
      parsed.data.excludePoId
    );
    const pdfSha256 = pdfRes.sha256;
    const duplicateFile = await checkDuplicatePdfHash(pdfSha256, ownedExcludeId);

    const extracted = parsePositionedTextItems(pages, "ocr_tesseract");

    let duplicatePo = false;
    if (extracted.poNumber.trim()) {
      duplicatePo = await checkDuplicatePoNumber(extracted.poNumber, ownedExcludeId);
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
