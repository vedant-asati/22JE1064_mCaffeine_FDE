import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { apiError, getRequestId, handleUnexpectedError } from "@/lib/logger";
import { getPurchaseOrderDetailForUser } from "@/lib/po-service";
import { createSignedPdfDownloadUrl } from "@/lib/storage";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");

    const { id } = await context.params;
    const detail = await getPurchaseOrderDetailForUser(id, user);
    if (!detail.ok) {
      return apiError(detail.status, detail.error);
    }

    const signedUrl = await createSignedPdfDownloadUrl(
      detail.data.po.pdfStoragePath,
      60
    );

    const url = new URL(req.url);
    if (url.searchParams.get("mode") === "json") {
      return NextResponse.json({
        url: signedUrl,
        filename: detail.data.po.pdfOriginalName,
      });
    }

    return NextResponse.redirect(signedUrl);
  } catch (err) {
    return handleUnexpectedError(err, "GET /api/pos/[id]/pdf", requestId);
  }
}
