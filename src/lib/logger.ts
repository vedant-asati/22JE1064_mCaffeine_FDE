import { randomUUID } from "crypto";
import { NextResponse } from "next/server";

export type LogLevel = "info" | "warn" | "error";

export function logEvent(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>
): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...meta,
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function getRequestId(req?: Request): string {
  return req?.headers.get("x-request-id") || randomUUID().slice(0, 8);
}

export function apiError(
  status: number,
  message: string,
  extras?: Record<string, unknown>
): NextResponse {
  return NextResponse.json({ error: message, ...extras }, { status });
}

export function handleUnexpectedError(
  err: unknown,
  route: string,
  requestId: string
): NextResponse {
  const errObj = err instanceof Error ? err : new Error(String(err));
  logEvent("error", "Unhandled API error", {
    route,
    requestId,
    errorName: errObj.name,
    errorMessage: errObj.message,
    stack: errObj.stack,
  });

  return NextResponse.json(
    {
      error: "An unexpected server error occurred. Please try again.",
      requestId,
    },
    { status: 500 }
  );
}
