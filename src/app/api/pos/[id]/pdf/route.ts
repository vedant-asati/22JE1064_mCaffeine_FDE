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

    const url = new URL(req.url);
    const versionId = url.searchParams.get("versionId")?.trim();

    let targetPath = detail.data.po.pdfStoragePath;
    let targetName = detail.data.po.pdfOriginalName;

    if (versionId) {
      const matched = detail.data.documentVersions.find((v) => v.id === versionId);
      if (!matched) {
        return apiError(404, "Requested document version not found.");
      }
      targetPath = matched.pdfStoragePath;
      targetName = matched.pdfOriginalName;
    }

    const signedUrl = await createSignedPdfDownloadUrl(targetPath, 60);

    if (url.searchParams.get("mode") === "json") {
      return NextResponse.json({
        url: signedUrl,
        filename: targetName,
      });
    }

    return NextResponse.redirect(signedUrl);
  } catch (err) {
    return handleUnexpectedError(err, "GET /api/pos/[id]/pdf", requestId);
  }
}
