import { NextResponse } from "next/server";
import { z } from "zod";
import {
  AUTH_COOKIE_NAME,
  authenticateCredentials,
  signSessionToken,
} from "@/lib/auth";
import {
  apiError,
  getRequestId,
  handleUnexpectedError,
  logEvent,
} from "@/lib/logger";

const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Username or email is required"),
  password: z.string().min(1, "Password is required"),
});

export async function POST(req: Request) {
  const requestId = getRequestId(req);
  try {
    const body = await req.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "Username/email and password are required.");
    }

    const user = await authenticateCredentials(
      parsed.data.identifier,
      parsed.data.password
    );
    if (!user) {
      logEvent("warn", "Failed login attempt", {
        route: "/api/auth/login",
        requestId,
        identifier: parsed.data.identifier,
      });
      return apiError(401, "Invalid username/email or password.");
    }

    const token = await signSessionToken(user);
    const res = NextResponse.json({
      user,
      token,
    });

    res.cookies.set(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24,
    });

    logEvent("info", "User logged in", {
      route: "/api/auth/login",
      requestId,
      userId: user.id,
      username: user.username,
    });

    return res;
  } catch (err) {
    return handleUnexpectedError(err, "/api/auth/login", requestId);
  }
}
