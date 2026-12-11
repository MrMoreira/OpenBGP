import { authenticatePanelRequest, newUuid } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { hashPassword, hashSecret, randomSecret } from "@/lib/control-plane/crypto";
import { errorResponse, jsonResponse, readJson } from "@/lib/control-plane/http";
import { isValidEmail, isValidPassword } from "@/lib/control-plane/users";

// Allows an admin to create an individual user account directly or generate a one-time invite code.
export async function POST(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);
  if (!auth.isMachineAdmin && auth.user?.role !== "admin") {
    return errorResponse("FORBIDDEN", 403);
  }

  const body = await readJson(request, 8 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const raw = body.value as Record<string, unknown>;
  const action = raw.action;
  const now = new Date();
  const timestamp = now.toISOString();

  try {
    const db = await getDatabase();

    // Generate a one-time invite code valid for 7 days.
    if (action === "create_invite") {
      if (Object.keys(raw).some((k) => k !== "action")) {
        return errorResponse("INVALID_REQUEST", 400);
      }
      const inviteCode = randomSecret();
      const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await db.execute({
        sql: `INSERT INTO invite_codes (code_hash, created_by_user_id, expires_at, created_at)
              VALUES (?, ?, ?, ?)`,
        args: [await hashSecret(inviteCode), auth.user?.id ?? null, expiresAt, timestamp],
      });
      return jsonResponse({ invite_code: inviteCode, expires_at: expiresAt }, 201);
    }

    // Create an individual user account directly (useful when registration_mode is "disabled").
    if (action === "create_user") {
      if (Object.keys(raw).some((k) => !["action", "email", "password", "role"].includes(k))) {
        return errorResponse("INVALID_REQUEST", 400);
      }
      if (!isValidEmail(raw.email) || !isValidPassword(raw.password)) {
        return errorResponse("INVALID_CREDENTIALS_FORMAT", 400);
      }
      const role = raw.role === "admin" ? "admin" : "user";
      const email = raw.email.trim().toLowerCase();
      const userId = newUuid();
      const passwordHash = await hashPassword(raw.password);

      const exists = await db.execute({ sql: "SELECT id FROM users WHERE email = ?", args: [email] });
      if (exists.rows.length > 0) {
        return errorResponse("EMAIL_ALREADY_EXISTS", 409);
      }

      await db.execute({
        sql: `INSERT INTO users (id, email, password_hash, role, is_active, created_at)
              VALUES (?, ?, ?, ?, 1, ?)`,
        args: [userId, email, passwordHash, role, timestamp],
      });

      return jsonResponse({ user: { id: userId, email, role, is_active: true, created_at: timestamp } }, 201);
    }

    return errorResponse("INVALID_REQUEST", 400);
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
