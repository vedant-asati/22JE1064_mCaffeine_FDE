import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser, hasRole } from "@/lib/auth";
import { extractPoWithGeminiOcr } from "@/lib/gemini-ocr";
import {
  apiError,
  getRequestId,
  handleUnexpectedError,
  logEvent,
} from "@/lib/logger";
import {
  checkDuplicatePdfHash,
  checkDuplicatePoNumber,
  resolveOwnedExcludePoId,
} from "@/lib/po-service";
import { getOcrGovernanceStatus } from "@/lib/settings";
import { fetchValidatedCreatorPdf } from "@/lib/storage";

const requestSchema = z.object({
  storagePath: z.string().trim().min(1),
  originalFilename: z.string().trim().min(1),
  excludePoId: z.string().trim().optional(),
});

export async function POST(req: Request) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");
    if (!hasRole(user, "CREATOR")) {
      return apiError(403, "Only Creators can run PO extraction.");
    }

    const governance = await getOcrGovernanceStatus();
    if (!governance.aiOcrEnabled) {
      logEvent("warn", "Blocked AI OCR attempt because feature is disabled", {
        route: "POST /api/pos/ocr-ai",
        requestId,
        userId: user.id,
        geminiConfigured: governance.geminiConfigured,
      });
      return apiError(
        403,
        "External AI OCR is disabled by the organization administrator."
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "storagePath and originalFilename are required.");
    }

    const { storagePath, originalFilename } = parsed.data;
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
    if (duplicateFile) {
      return NextResponse.json({
        storagePath,
        originalFilename,
        pdfSha256,
        readable: false,
        extractionMethod: "manual",
        poNumber: "",
        poDateIso: "",
        vendorName: "",
        documentTotalPaise: null,
        lineItems: [],
        duplicateFile: true,
        duplicatePo: false,
        duplicateError:
          "An identical PDF file (matching SHA-256 content hash) has already been uploaded.",
      });
    }

    const aiResult = await extractPoWithGeminiOcr(pdfRes.bytes);
    if (!aiResult.ok) {
      logEvent("warn", "Gemini AI OCR failed", {
        route: "POST /api/pos/ocr-ai",
        requestId,
        userId: user.id,
        status: aiResult.status,
        error: aiResult.error,
      });
      return apiError(aiResult.status, aiResult.error);
    }

    let duplicatePo = false;
    if (aiResult.poNumber.trim()) {
      duplicatePo = await checkDuplicatePoNumber(aiResult.poNumber, ownedExcludeId);
    }

    let duplicateError: string | undefined;
    if (duplicatePo) {
      duplicateError = `PO number ${aiResult.poNumber} already exists in the system.`;
    }

    logEvent("info", "Gemini AI OCR completed", {
      route: "POST /api/pos/ocr-ai",
      requestId,
      userId: user.id,
      model: aiResult.model,
      lineCount: aiResult.lineItems.length,
      totalsMatch: aiResult.checks.totalsMatch,
      duplicatePo,
      duplicateFile,
    });

    return NextResponse.json({
      storagePath,
      originalFilename,
      pdfSha256,
      readable: true,
      extractionMethod: "ocr_gemini",
      poNumber: aiResult.poNumber,
      poDateIso: aiResult.poDateIso,
      vendorName: aiResult.vendorName,
      documentTotalPaise: aiResult.documentTotalPaise,
      lineItems: aiResult.lineItems,
      checks: aiResult.checks,
      duplicateFile,
      duplicatePo,
      duplicateError,
    });
  } catch (err) {
    return handleUnexpectedError(err, "POST /api/pos/ocr-ai", requestId);
  }
}
