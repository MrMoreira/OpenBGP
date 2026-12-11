import { getDatabase } from "@/lib/control-plane/db";
import { hashPassword, hashSecret, randomSecret } from "@/lib/control-plane/crypto";
import { buildSessionCookie, newUuid } from "@/lib/control-plane/auth";
import { errorResponse, jsonResponse, readJson } from "@/lib/control-plane/http";
import {
  isValidEmail,
  isValidPassword,
  normalizeRegistrationMode,
  type RegistrationMode,
} from "@/lib/control-plane/users";

// Registers a standard user account. Administrator accounts are created only by an existing
// administrator or the server-side CONTROL_PLANE_TOKEN, so public registration cannot claim admin.
export async function POST(request: Request) {
  const body = await readJson(request, 8 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const raw = body.value as Record<string, unknown>;
  const allowedKeys = ["email", "password", "invite_code"];
  if (Object.keys(raw).some((k) => !allowedKeys.includes(k))) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  if (!isValidEmail(raw.email) || !isValidPassword(raw.password)) {
    return errorResponse("INVALID_CREDENTIALS_FORMAT", 400);
  }

  const email = raw.email.trim().toLowerCase();
  const password = raw.password;
  const inviteCode = typeof raw.invite_code === "string" ? raw.invite_code.trim() : "";

  try {
    const db = await getDatabase();
    const now = new Date().toISOString();
    const userId = newUuid();
    const passwordHash = await hashPassword(password);
    const tx = await db.transaction("write");

    try {
      const modeRow = await tx.execute({
        sql: "SELECT value FROM app_settings WHERE key = 'registration_mode'",
      });
      const mode: RegistrationMode = normalizeRegistrationMode(modeRow.rows[0]?.value);

      if (mode === "disabled") {
        await tx.rollback();
        return errorResponse("REGISTRATION_DISABLED", 403);
      }

      if (mode === "invite" && !/^[A-Za-z0-9_-]{16,128}$/.test(inviteCode)) {
        await tx.rollback();
        return errorResponse("INVITE_CODE_REQUIRED", 400);
      }

      const duplicate = await tx.execute({
        sql: "SELECT id FROM users WHERE email = ?",
        args: [email],
      });
      if (duplicate.rows.length > 0) {
        await tx.rollback();
        return errorResponse("EMAIL_ALREADY_EXISTS", 409);
      }

      // Insert the user before marking the invite code used so the foreign key
      // (invite_codes.used_by_user_id -> users.id) is satisfied inside the transaction.
      await tx.execute({
        sql: `INSERT INTO users (id, email, password_hash, role, is_active, created_at)
              VALUES (?, ?, ?, ?, 1, ?)`,
        args: [userId, email, passwordHash, "user", now],
      });

      if (mode === "invite") {
        const inviteHash = await hashSecret(inviteCode);
        const consumed = await tx.execute({
          sql: `UPDATE invite_codes
                SET used_by_user_id = ?, used_at = ?
                WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?
                RETURNING code_hash`,
          args: [userId, now, inviteHash, now],
        });
        if (consumed.rows.length !== 1) {
          await tx.rollback();
          return errorResponse("INVITE_CODE_INVALID", 400);
        }
      }

      const sessionToken = randomSecret();
      const sessionExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await tx.execute({
        sql: "INSERT INTO user_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
        args: [await hashSecret(sessionToken), userId, sessionExpiresAt, now],
      });

      await tx.commit();

      const response = jsonResponse({ user: { id: userId, email, role: "user" } }, 201);
      response.headers.append("Set-Cookie", buildSessionCookie(sessionToken));
      return response;
    } catch {
      await tx.rollback();
      return errorResponse("SERVICE_UNAVAILABLE", 503);
    }
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
