import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser, hasRole } from "@/lib/auth";
import {
  apiError,
  getRequestId,
  handleUnexpectedError,
  logEvent,
} from "@/lib/logger";
import { getOcrGovernanceStatus, setAiOcrEnabled } from "@/lib/settings";

const patchSchema = z.object({
  aiOcrEnabled: z.boolean(),
});

export async function GET(req: Request) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");

    const status = await getOcrGovernanceStatus();
    return NextResponse.json(status);
  } catch (err) {
    return handleUnexpectedError(err, "GET /api/settings/ocr", requestId);
  }
}

export async function PATCH(req: Request) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");
    if (!hasRole(user, "ADMIN")) {
      logEvent("warn", "Unauthorized AI OCR settings change attempt", {
        route: "PATCH /api/settings/ocr",
        requestId,
        userId: user.id,
        roles: user.roles,
      });
      return apiError(
        403,
        "Only Superadmins (ADMIN role) can enable or disable external AI OCR."
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "aiOcrEnabled boolean is required.");
    }

    const updated = await setAiOcrEnabled(parsed.data.aiOcrEnabled, user.id);
    logEvent("info", "AI OCR governance setting updated", {
      route: "PATCH /api/settings/ocr",
      requestId,
      userId: user.id,
      aiOcrEnabled: updated.aiOcrEnabled,
    });

    return NextResponse.json(updated);
  } catch (err) {
    return handleUnexpectedError(err, "PATCH /api/settings/ocr", requestId);
  }
}
