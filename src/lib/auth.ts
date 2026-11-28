import bcrypt from "bcryptjs";
import { eq, or } from "drizzle-orm";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { getDb } from "@/db";
import { users, type UserRole } from "@/db/schema";
import { requireEnv } from "@/lib/env";

export const AUTH_COOKIE_NAME = "pep_po_session";
const TOKEN_TTL_SECONDS = 60 * 60 * 24; // 24 hours

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  roles: UserRole[];
}

function getJwtKey(): Uint8Array {
  return new TextEncoder().encode(requireEnv("AUTH_JWT_SECRET"));
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export async function signSessionToken(user: AuthUser): Promise<string> {
  return new SignJWT({
    sub: user.id,
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    roles: user.roles,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${TOKEN_TTL_SECONDS}s`)
    .sign(getJwtKey());
}

export async function verifySessionToken(token: string): Promise<AuthUser | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtKey(), {
      algorithms: ["HS256"],
    });
    if (
      typeof payload.sub !== "string" ||
      typeof payload.username !== "string" ||
      typeof payload.email !== "string" ||
      !Array.isArray(payload.roles)
    ) {
      return null;
    }
    return {
      id: payload.sub,
      username: payload.username,
      email: payload.email,
      displayName:
        typeof payload.displayName === "string" ? payload.displayName : payload.username,
      roles: payload.roles as UserRole[],
    };
  } catch {
    return null;
  }
}

export async function extractTokenFromRequest(req?: Request): Promise<string | null> {
  if (req) {
    const authHeader = req.headers.get("authorization");
    if (authHeader?.toLowerCase().startsWith("bearer ")) {
      const bearer = authHeader.slice(7).trim();
      if (bearer) return bearer;
    }
    const cookieHeader = req.headers.get("cookie");
    if (cookieHeader) {
      const cookiesList = cookieHeader.split(";");
      for (const item of cookiesList) {
        const [rawName, ...rest] = item.trim().split("=");
        if (rawName === AUTH_COOKIE_NAME) {
          try {
            return decodeURIComponent(rest.join("="));
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  }

  const cookieStore = await cookies();
  return cookieStore.get(AUTH_COOKIE_NAME)?.value ?? null;
}

export async function getAuthenticatedUser(req?: Request): Promise<AuthUser | null> {
  const token = await extractTokenFromRequest(req);
  if (!token) return null;
  const parsed = await verifySessionToken(token);
  if (!parsed) return null;

  // Verify user still exists & get current roles from DB
  const db = getDb();
  const [dbUser] = await db
    .select({
      id: users.id,
      username: users.username,
      email: users.email,
      displayName: users.displayName,
      roles: users.roles,
    })
    .from(users)
    .where(eq(users.id, parsed.id))
    .limit(1);

  if (!dbUser) return null;

  return {
    id: dbUser.id,
    username: dbUser.username,
    email: dbUser.email,
    displayName: dbUser.displayName,
    roles: dbUser.roles as UserRole[],
  };
}

export async function authenticateCredentials(
  identifier: string,
  password: string
): Promise<AuthUser | null> {
  const normalized = identifier.trim().toLowerCase();
  if (!normalized || !password) return null;

  const db = getDb();
  const [user] = await db
    .select()
    .from(users)
    .where(or(eq(users.username, normalized), eq(users.email, normalized)))
    .limit(1);

  if (!user) return null;
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) return null;

  return {
    id: user.id,
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    roles: user.roles as UserRole[],
  };
}

export function hasRole(user: AuthUser, role: UserRole): boolean {
  return user.roles.includes(role);
}
