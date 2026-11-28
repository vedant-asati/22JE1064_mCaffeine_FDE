import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser, hasRole } from "@/lib/auth";
import { apiError, getRequestId, handleUnexpectedError } from "@/lib/logger";
import { createSignedPdfUpload, MAX_PDF_BYTES } from "@/lib/storage";

const signUploadSchema = z.object({
  filename: z.string().trim().min(1),
  sizeBytes: z.number().int().positive(),
  contentType: z.string().trim().optional(),
});

export async function POST(req: Request) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");
    if (!hasRole(user, "CREATOR")) {
      return apiError(403, "Only Creators can upload Purchase Order PDFs.");
    }

    const body = await req.json().catch(() => null);
    const parsed = signUploadSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "Filename and positive file size are required.");
    }

    const { filename, sizeBytes, contentType } = parsed.data;
    if (sizeBytes > MAX_PDF_BYTES) {
      return apiError(400, "PDF exceeds maximum allowed size of 5 MB.");
    }

    const isPdfName = filename.toLowerCase().endsWith(".pdf");
    const isPdfMime = !contentType || contentType === "application/pdf";
    if (!isPdfName || !isPdfMime) {
      return apiError(400, "Only PDF files (.pdf) are allowed.");
    }

    const storagePath = `pos/${user.id}/${randomUUID()}.pdf`;
    const signed = await createSignedPdfUpload(storagePath);

    return NextResponse.json({
      signedUrl: signed.signedUrl,
      token: signed.token,
      storagePath: signed.path,
      maxBytes: MAX_PDF_BYTES,
    });
  } catch (err) {
    return handleUnexpectedError(err, "POST /api/uploads/sign", requestId);
  }
}
