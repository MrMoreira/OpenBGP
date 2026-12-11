import crypto from "node:crypto";
import { cookies } from "next/headers";
import { constantTimeEqual, hashSecret, randomSecret } from "./crypto";
import { bearerToken, validNodeId } from "./http";
import { getDatabase } from "./db";

// Cookie name used to store the signed/hashed user session token in the browser.
export const SESSION_COOKIE_NAME = "openbgp_session";
// Session lifetime: 7 days.
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Builds a Set-Cookie header value, enabling Secure in production or when APP_URL uses HTTPS.
export function buildSessionCookie(token: string, maxAgeSeconds = 7 * 24 * 60 * 60): string {
  const isHttps =
    process.env.NODE_ENV === "production" ||
    (process.env.APP_URL ?? "").trim().toLowerCase().startsWith("https://");
  const secureFlag = isHttps ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secureFlag}`;
}

// Supported account roles in the panel.
export type UserRole = "admin" | "user";

// Authenticated session identity returned to protected panel endpoints and server actions.
export type SessionUser = {
  id: string;
  email: string;
  role: UserRole;
};

// Checks whether the request carries the static control-plane machine/admin Bearer token.
export function isAdminBearerAuthorized(request: Request): boolean {
  const expected = process.env.CONTROL_PLANE_TOKEN ?? "";
  const presented = bearerToken(request) ?? "";
  return expected.length >= 32 && constantTimeEqual(presented, expected);
}

// Creates a new server-side session row and returns the raw cookie token and expiration date.
export async function createUserSession(userId: string): Promise<{ token: string; expiresAt: string }> {
  const db = await getDatabase();
  const token = randomSecret();
  const tokenHash = await hashSecret(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  await db.execute({
    sql: "INSERT INTO user_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    args: [tokenHash, userId, expiresAt, now.toISOString()],
  });

  return { token, expiresAt };
}

// Deletes a session token from the database on logout.
export async function revokeUserSession(token: string | undefined): Promise<void> {
  if (!token) return;
  try {
    const db = await getDatabase();
    await db.execute({
      sql: "DELETE FROM user_sessions WHERE token_hash = ?",
      args: [await hashSecret(token)],
    });
  } catch {
    // Ignore errors during sign-out cleanup so the client can still clear its cookie.
  }
}

// Resolves a session token into an active user record, rejecting expired or inactive accounts.
export async function resolveSessionToken(token: string | undefined): Promise<SessionUser | null> {
  if (!token || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) return null;
  try {
    const db = await getDatabase();
    const now = new Date().toISOString();
    const result = await db.execute({
      sql: `SELECT u.id, u.email, u.role
            FROM user_sessions s
            INNER JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1`,
      args: [await hashSecret(token), now],
    });
    const row = result.rows[0];
    if (!row) return null;
    const role: UserRole = row.role === "admin" ? "admin" : "user";
    return {
      id: String(row.id),
      email: String(row.email),
      role,
    };
  } catch {
    return null;
  }
}

// Reads the session cookie from Next.js Server Components / Server Actions.
export async function getCurrentSessionUser(): Promise<SessionUser | null> {
  try {
    const store = await cookies();
    const token = store.get(SESSION_COOKIE_NAME)?.value;
    return resolveSessionToken(token);
  } catch {
    return null;
  }
}

// Extracts the session cookie value from a raw HTTP Request header.
function cookieTokenFromRequest(request: Request): string | undefined {
  const cookieHeader = request.headers.get("cookie") ?? "";
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${SESSION_COOKIE_NAME}=`)) {
      try {
        return decodeURIComponent(trimmed.slice(SESSION_COOKIE_NAME.length + 1));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

// Authenticates either a logged-in panel user cookie or the static CONTROL_PLANE_TOKEN.
export async function authenticatePanelRequest(
  request: Request
): Promise<{ ok: true; user: SessionUser | null; isMachineAdmin: boolean } | { ok: false }> {
  if (isAdminBearerAuthorized(request)) {
    return { ok: true, user: null, isMachineAdmin: true };
  }
  const token = cookieTokenFromRequest(request);
  const user = await resolveSessionToken(token);
  if (!user) return { ok: false };
  return { ok: true, user, isMachineAdmin: false };
}

// Authenticates a VPS agent request against its per-node secret hash and updates last_seen_at.
export async function authenticateNode(request: Request, nodeId: string): Promise<boolean> {
  if (!validNodeId(nodeId)) return false;
  const secret = bearerToken(request);
  if (!secret) return false;

  try {
    const db = await getDatabase();
    const result = await db.execute({
      sql: "SELECT secret_hash FROM nodes WHERE id = ?",
      args: [nodeId],
    });
    const row = result.rows[0];
    if (!row || typeof row.secret_hash !== "string") return false;
    const presentedHash = await hashSecret(secret);
    if (!constantTimeEqual(presentedHash, row.secret_hash)) return false;
    await db.execute({
      sql: "UPDATE nodes SET last_seen_at = ? WHERE id = ?",
      args: [new Date().toISOString(), nodeId],
    });
    return true;
  } catch {
    return false;
  }
}

// Generates a random UUID v4 for new entities.
export function newUuid(): string {
  return crypto.randomUUID();
}
