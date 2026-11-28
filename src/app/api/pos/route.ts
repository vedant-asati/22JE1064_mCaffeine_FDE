import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser, hasRole } from "@/lib/auth";
import {
  apiError,
  getRequestId,
  handleUnexpectedError,
  logEvent,
} from "@/lib/logger";
import {
  createPurchaseOrderForUser,
  listPurchaseOrdersForUser,
} from "@/lib/po-service";
import {
  computeSha256Hex,
  downloadPdfBytes,
  isOwnedStoragePath,
  isValidPdfMagicHeader,
  MAX_PDF_BYTES,
} from "@/lib/storage";
import type { ExtractionMethod } from "@/db/schema";

const lineItemSchema = z.object({
  sku: z.string(),
  description: z.string(),
  quantity: z.union([z.number(), z.string()]),
  unitPrice: z.union([z.number(), z.string()]),
  lineTotal: z.union([z.number(), z.string()]),
});

const createPoSchema = z.object({
  poNumber: z.string(),
  poDate: z.string(),
  vendorName: z.string(),
  documentTotal: z.union([z.number(), z.string()]),
  extractionMethod: z
    .enum(["text_layer", "manual", "ocr_tesseract", "ocr_gemini"])
    .optional(),
  pdfStoragePath: z.string(),
  pdfOriginalName: z.string(),
  lineItems: z.array(lineItemSchema).default([]),
});

export async function GET(req: Request) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");

    const rows = await listPurchaseOrdersForUser(user);
    return NextResponse.json({ purchaseOrders: rows });
  } catch (err) {
    return handleUnexpectedError(err, "GET /api/pos", requestId);
  }
}

export async function POST(req: Request) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");
    if (!hasRole(user, "CREATOR")) {
      return apiError(403, "Only Creators can create Purchase Orders.");
    }

    const body = await req.json().catch(() => null);
    const parsed = createPoSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "Invalid Purchase Order payload.", {
        issues: parsed.error.flatten(),
      });
    }

    if (!isOwnedStoragePath(parsed.data.pdfStoragePath, user.id)) {
      return apiError(403, "Unauthorized storage object path.");
    }

    const pdfBytes = await downloadPdfBytes(parsed.data.pdfStoragePath);
    if (pdfBytes.byteLength === 0 || pdfBytes.byteLength > MAX_PDF_BYTES) {
      return apiError(400, "Uploaded PDF is empty or exceeds the 5 MB limit.");
    }
    if (!isValidPdfMagicHeader(pdfBytes)) {
      return apiError(400, "Uploaded file is not a valid PDF document.");
    }
    const pdfSha256 = computeSha256Hex(pdfBytes);

    const result = await createPurchaseOrderForUser(user, {
      ...parsed.data,
      pdfSha256,
      extractionMethod: parsed.data.extractionMethod as ExtractionMethod | undefined,
    });

    if (!result.ok) {
      logEvent("warn", "Create PO rejected", {
        route: "POST /api/pos",
        requestId,
        userId: user.id,
        status: result.status,
        reason: result.error,
      });
      return apiError(result.status, result.error, { details: result.details });
    }

    logEvent("info", "Purchase Order created", {
      route: "POST /api/pos",
      requestId,
      poId: result.data.id,
      userId: user.id,
    });

    return NextResponse.json({ id: result.data.id }, { status: 201 });
  } catch (err) {
    return handleUnexpectedError(err, "POST /api/pos", requestId);
  }
}
