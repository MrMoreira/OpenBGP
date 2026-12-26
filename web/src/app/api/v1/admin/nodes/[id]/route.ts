import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, readJson, validNodeId } from "@/lib/control-plane/http";
import { isValidLocation } from "@/lib/control-plane/users";

type Context = { params: Promise<{ id: string }> };

const HOSTNAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;

function isValidHostname(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 253 && HOSTNAME_RE.test(value);
}

// Updates mutable node metadata (hostname and/or location label) for the node owner or an admin.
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
  const keys = Object.keys(raw);
  if (keys.length === 0 || keys.some((k) => k !== "location" && k !== "hostname")) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const hasLocation = raw.location !== undefined;
  const hasHostname = raw.hostname !== undefined;
  if (hasLocation && !isValidLocation(raw.location)) {
    return errorResponse("INVALID_REQUEST", 400);
  }
  if (hasHostname && !isValidHostname(raw.hostname)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";

  try {
    const db = await getDatabase();
    const existing = await db.execute({
      sql: "SELECT id, owner_user_id, hostname, location FROM nodes WHERE id = ?",
      args: [id],
    });
    if (existing.rows.length !== 1) return errorResponse("NODE_NOT_FOUND", 404);
    if (!isAdmin && existing.rows[0].owner_user_id !== auth.user?.id) {
      return errorResponse("FORBIDDEN", 403);
    }

    const nextHostname = hasHostname ? String(raw.hostname).trim() : String(existing.rows[0].hostname);
    const nextLocation = hasLocation ? String(raw.location).trim() : String(existing.rows[0].location);

    await db.execute({
      sql: "UPDATE nodes SET hostname = ?, location = ? WHERE id = ?",
      args: [nextHostname, nextLocation, id],
    });
    return jsonResponse({ id, hostname: nextHostname, location: nextLocation });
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
