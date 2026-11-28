import { NextResponse } from "next/server";
import { getAuthenticatedUser, hasRole } from "@/lib/auth";
import { apiError, getRequestId, handleUnexpectedError } from "@/lib/logger";
import { createSignedPdfDownloadUrl, isOwnedStoragePath } from "@/lib/storage";

export async function GET(req: Request) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");
    if (!hasRole(user, "CREATOR")) {
      return apiError(403, "Only Creators can preview uploaded PO PDFs.");
    }

    const url = new URL(req.url);
    const storagePath = url.searchParams.get("path")?.trim() ?? "";
    if (!isOwnedStoragePath(storagePath, user.id)) {
      return apiError(403, "Unauthorized storage object path.");
    }

    const signedUrl = await createSignedPdfDownloadUrl(storagePath, 60);
    return NextResponse.redirect(signedUrl);
  } catch (err) {
    return handleUnexpectedError(err, "GET /api/uploads/preview", requestId);
  }
}
