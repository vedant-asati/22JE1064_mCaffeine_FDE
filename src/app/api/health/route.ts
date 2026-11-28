import { NextResponse } from "next/server";
import { checkDbHealth } from "@/db";
import { getRequestId, logEvent } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const requestId = getRequestId(req);
  const dbHealth = await checkDbHealth();

  if (!dbHealth.ok) {
    logEvent("error", "Health check failed: database unreachable", {
      route: "/api/health",
      requestId,
      latencyMs: dbHealth.latencyMs,
      error: dbHealth.error,
    });
    return NextResponse.json(
      {
        status: "error",
        db: "unreachable",
        timestamp: new Date().toISOString(),
        requestId,
      },
      { status: 503 }
    );
  }

  return NextResponse.json(
    {
      status: "ok",
      db: "connected",
      latencyMs: dbHealth.latencyMs,
      timestamp: new Date().toISOString(),
    },
    { status: 200 }
  );
}
