import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { apiError, getRequestId, handleUnexpectedError } from "@/lib/logger";

export async function GET(req: Request) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return apiError(401, "Authentication required.");
    }
    return NextResponse.json({ user });
  } catch (err) {
    return handleUnexpectedError(err, "/api/auth/me", requestId);
  }
}
