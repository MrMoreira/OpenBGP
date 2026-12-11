import { getDatabase } from "@/lib/control-plane/db";
import { verifyPassword } from "@/lib/control-plane/crypto";
import { buildSessionCookie, createUserSession } from "@/lib/control-plane/auth";
import { errorResponse, jsonResponse, readJson } from "@/lib/control-plane/http";
import { isValidEmail } from "@/lib/control-plane/users";

// Authenticates an existing user with email + password and sets an HttpOnly session cookie.
export async function POST(request: Request) {
  const body = await readJson(request, 8 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const raw = body.value as Record<string, unknown>;
  if (Object.keys(raw).some((k) => !["email", "password"].includes(k))) {
    return errorResponse("INVALID_REQUEST", 400);
  }
  if (!isValidEmail(raw.email) || typeof raw.password !== "string" || raw.password.length === 0) {
    return errorResponse("INVALID_CREDENTIALS", 401);
  }

  const email = raw.email.trim().toLowerCase();
  const password = raw.password;

  try {
    const db = await getDatabase();
    const result = await db.execute({
      sql: "SELECT id, email, password_hash, role, is_active FROM users WHERE email = ?",
      args: [email],
    });
    const row = result.rows[0];
    if (!row || Number(row.is_active) !== 1 || typeof row.password_hash !== "string") {
      return errorResponse("INVALID_CREDENTIALS", 401);
    }

    const valid = await verifyPassword(password, row.password_hash);
    if (!valid) {
      return errorResponse("INVALID_CREDENTIALS", 401);
    }

    const role = row.role === "admin" ? "admin" : "user";
    const session = await createUserSession(String(row.id));
    const response = jsonResponse({
      user: { id: String(row.id), email: String(row.email), role },
    });
    response.headers.append("Set-Cookie", buildSessionCookie(session.token));
    return response;
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
