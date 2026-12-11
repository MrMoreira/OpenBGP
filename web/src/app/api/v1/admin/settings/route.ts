import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, readJson } from "@/lib/control-plane/http";
import { normalizeRegistrationMode } from "@/lib/control-plane/users";

// Reads current registration policy and, for admins, lists invite codes and user accounts.
export async function GET(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  try {
    const db = await getDatabase();
    const modeRow = await db.execute({
      sql: "SELECT value FROM app_settings WHERE key = 'registration_mode'",
    });
    const registrationMode = normalizeRegistrationMode(modeRow.rows[0]?.value);

    const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";
    if (!isAdmin) {
      return jsonResponse({ registration_mode: registrationMode });
    }

    const usersResult = await db.execute(
      "SELECT id, email, role, is_active, created_at FROM users ORDER BY created_at DESC LIMIT 200"
    );
    const invitesResult = await db.execute(
      `SELECT expires_at, used_at, created_at
       FROM invite_codes ORDER BY created_at DESC LIMIT 100`
    );

    return jsonResponse({
      registration_mode: registrationMode,
      users: usersResult.rows.map((u) => ({
        id: String(u.id),
        email: String(u.email),
        role: u.role === "admin" ? "admin" : "user",
        is_active: Number(u.is_active) === 1,
        created_at: String(u.created_at),
      })),
      invites: invitesResult.rows.map((inv) => ({
        expires_at: String(inv.expires_at),
        used_at: inv.used_at ? String(inv.used_at) : null,
        created_at: String(inv.created_at),
      })),
    });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}

// Updates registration_mode ("open" | "invite" | "disabled") as an administrator.
export async function PATCH(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);
  if (!auth.isMachineAdmin && auth.user?.role !== "admin") {
    return errorResponse("FORBIDDEN", 403);
  }

  const body = await readJson(request, 4 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const raw = body.value as Record<string, unknown>;
  if (Object.keys(raw).some((k) => k !== "registration_mode")) {
    return errorResponse("INVALID_REQUEST", 400);
  }
  const validModes = new Set(["open", "invite", "disabled"]);
  if (typeof raw.registration_mode !== "string" || !validModes.has(raw.registration_mode)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  try {
    const db = await getDatabase();
    const now = new Date().toISOString();
    await db.execute({
      sql: `INSERT INTO app_settings (key, value, updated_at)
            VALUES ('registration_mode', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: [raw.registration_mode, now],
    });
    return jsonResponse({ registration_mode: raw.registration_mode, updated_at: now });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
