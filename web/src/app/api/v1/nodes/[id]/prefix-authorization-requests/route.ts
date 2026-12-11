import { authenticatePanelRequest, newUuid } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, readJson, validNodeId } from "@/lib/control-plane/http";
import { parseAuthorizedPrefixes } from "@/lib/control-plane/validation";

type Context = { params: Promise<{ id: string }> };

// Requests operator review for prefixes the node should be allowed to announce.
export async function POST(request: Request, { params }: Context) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok || !auth.user) return errorResponse("UNAUTHORIZED", 401);

  const { id } = await params;
  if (!validNodeId(id)) return errorResponse("INVALID_REQUEST", 400);
  const body = await readJson(request, 16 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  const prefixes = parseAuthorizedPrefixes(body.value);
  if (!prefixes) return errorResponse("INVALID_REQUEST", 400);

  try {
    const db = await getDatabase();
    const node = await db.execute({ sql: "SELECT owner_user_id FROM nodes WHERE id = ?", args: [id] });
    if (node.rows.length !== 1) return errorResponse("NODE_NOT_FOUND", 404);
    const isAdmin = auth.user.role === "admin";
    if (!isAdmin && node.rows[0].owner_user_id !== auth.user.id) return errorResponse("FORBIDDEN", 403);

    const tx = await db.transaction("write");
    try {
      const results: Array<{ prefix: string; status: string }> = [];
      const now = new Date().toISOString();
      for (const prefix of prefixes) {
        const authorized = await tx.execute({
          sql: "SELECT prefix FROM prefix_authorizations WHERE node_id = ? AND prefix = ?",
          args: [id, prefix],
        });
        if (authorized.rows.length) {
          results.push({ prefix, status: "authorized" });
          continue;
        }
        await tx.execute({
          sql: `INSERT INTO prefix_authorization_requests
                  (node_id, prefix, requested_by_user_id, requested_at, status)
                VALUES (?, ?, ?, ?, 'pending')
                ON CONFLICT(node_id, prefix) DO UPDATE SET
                  requested_by_user_id = excluded.requested_by_user_id,
                  requested_at = excluded.requested_at,
                  status = 'pending', reviewed_by_user_id = NULL, reviewed_at = NULL`,
          args: [id, prefix, auth.user.id, now],
        });
        results.push({ prefix, status: "pending" });
      }
      await tx.commit();
      return jsonResponse({ requests: results }, 202);
    } catch {
      await tx.rollback();
      return errorResponse("SERVICE_UNAVAILABLE", 503);
    }
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
