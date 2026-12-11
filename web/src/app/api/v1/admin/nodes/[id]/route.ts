import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, readJson, validNodeId } from "@/lib/control-plane/http";
import { isValidLocation } from "@/lib/control-plane/users";

type Context = { params: Promise<{ id: string }> };

// Updates mutable node metadata (location label) for the node owner or an administrator.
export async function PATCH(request: Request, { params }: Context) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  const { id } = await params;
  if (!validNodeId(id)) return errorResponse("INVALID_REQUEST", 400);

  const body = await readJson(request, 4 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const raw = body.value as Record<string, unknown>;
  if (Object.keys(raw).some((k) => k !== "location") || !isValidLocation(raw.location)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const location = raw.location.trim();
  const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";

  try {
    const db = await getDatabase();
    const existing = await db.execute({
      sql: "SELECT id, owner_user_id FROM nodes WHERE id = ?",
      args: [id],
    });
    if (existing.rows.length !== 1) return errorResponse("NODE_NOT_FOUND", 404);
    if (!isAdmin && existing.rows[0].owner_user_id !== auth.user?.id) {
      return errorResponse("FORBIDDEN", 403);
    }

    await db.execute({
      sql: "UPDATE nodes SET location = ? WHERE id = ?",
      args: [location, id],
    });
    return jsonResponse({ id, location });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}

// Deletes a node and cascades its desired states and prefix authorizations.
export async function DELETE(request: Request, { params }: Context) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  const { id } = await params;
  if (!validNodeId(id)) return errorResponse("INVALID_REQUEST", 400);

  const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";

  try {
    const db = await getDatabase();
    const existing = await db.execute({
      sql: "SELECT id, owner_user_id FROM nodes WHERE id = ?",
      args: [id],
    });
    if (existing.rows.length !== 1) return errorResponse("NODE_NOT_FOUND", 404);
    if (!isAdmin && existing.rows[0].owner_user_id !== auth.user?.id) {
      return errorResponse("FORBIDDEN", 403);
    }

    await db.execute({ sql: "DELETE FROM nodes WHERE id = ?", args: [id] });
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
