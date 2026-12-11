import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, readJson, validNodeId } from "@/lib/control-plane/http";

type Context = { params: Promise<{ id: string }> };

// Toggles an existing user's active status (revoking all sessions when deactivated).
export async function PATCH(request: Request, { params }: Context) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);
  if (!auth.isMachineAdmin && auth.user?.role !== "admin") {
    return errorResponse("FORBIDDEN", 403);
  }

  const { id } = await params;
  if (!validNodeId(id)) return errorResponse("INVALID_REQUEST", 400);

  const body = await readJson(request, 4 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const raw = body.value as Record<string, unknown>;
  if (Object.keys(raw).some((k) => k !== "is_active") || typeof raw.is_active !== "boolean") {
    return errorResponse("INVALID_REQUEST", 400);
  }

  // Prevent an admin from locking themselves out of their own active session.
  if (auth.user?.id === id && !raw.is_active) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  try {
    const db = await getDatabase();
    const target = await db.execute({ sql: "SELECT id FROM users WHERE id = ?", args: [id] });
    if (target.rows.length !== 1) return errorResponse("INVALID_REQUEST", 404);

    const tx = await db.transaction("write");
    try {
      await tx.execute({
        sql: "UPDATE users SET is_active = ? WHERE id = ?",
        args: [raw.is_active ? 1 : 0, id],
      });
      if (!raw.is_active) {
        await tx.execute({ sql: "DELETE FROM user_sessions WHERE user_id = ?", args: [id] });
      }
      await tx.commit();
      return jsonResponse({ id, is_active: raw.is_active });
    } catch {
      await tx.rollback();
      return errorResponse("SERVICE_UNAVAILABLE", 503);
    }
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
