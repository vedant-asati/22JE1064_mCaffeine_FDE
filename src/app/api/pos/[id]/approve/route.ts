import { NextResponse } from "next/server";
import { getAuthenticatedUser, hasRole } from "@/lib/auth";
import {
  apiError,
  getRequestId,
  handleUnexpectedError,
  logEvent,
} from "@/lib/logger";
import { decidePurchaseOrderForUser } from "@/lib/po-service";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");
    if (!hasRole(user, "APPROVER")) {
      return apiError(403, "Only Approvers can approve Purchase Orders.");
    }

    const body = await req.json().catch(() => ({}));
    const remark = typeof body?.remark === "string" ? body.remark : undefined;

    const { id } = await context.params;
    const result = await decidePurchaseOrderForUser({
      poId: id,
      user,
      decision: "APPROVE",
      remark,
    });

    if (!result.ok) {
      logEvent("warn", "Approve PO blocked", {
        route: "POST /api/pos/[id]/approve",
        requestId,
        poId: id,
        actorId: user.id,
        status: result.status,
        reason: result.error,
      });
      return apiError(result.status, result.error);
    }

    logEvent("info", "Purchase Order approved", {
      route: "POST /api/pos/[id]/approve",
      requestId,
      poId: id,
      actorId: user.id,
      actorUsername: user.username,
    });

    return NextResponse.json(result.data);
  } catch (err) {
    return handleUnexpectedError(err, "POST /api/pos/[id]/approve", requestId);
  }
}
