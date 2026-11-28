import { NextResponse } from "next/server";
import { getAuthenticatedUser, hasRole } from "@/lib/auth";
import {
  apiError,
  getRequestId,
  handleUnexpectedError,
  logEvent,
} from "@/lib/logger";
import { submitPurchaseOrderForUser } from "@/lib/po-service";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");
    if (!hasRole(user, "CREATOR")) {
      return apiError(403, "Only Creators can submit Purchase Orders.");
    }

    const { id } = await context.params;
    const result = await submitPurchaseOrderForUser(id, user);
    if (!result.ok) {
      logEvent("warn", "Submit PO blocked", {
        route: "POST /api/pos/[id]/submit",
        requestId,
        poId: id,
        userId: user.id,
        status: result.status,
        reason: result.error,
      });
      return apiError(result.status, result.error, { checks: result.details });
    }

    logEvent("info", "Purchase Order submitted", {
      route: "POST /api/pos/[id]/submit",
      requestId,
      poId: id,
      userId: user.id,
    });

    return NextResponse.json(result.data);
  } catch (err) {
    return handleUnexpectedError(err, "POST /api/pos/[id]/submit", requestId);
  }
}
