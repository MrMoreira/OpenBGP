import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { decryptJson } from "@/lib/control-plane/crypto";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, readJson, validNodeId } from "@/lib/control-plane/http";
import { parseAuthorizedPrefixes } from "@/lib/control-plane/validation";
import { runPrefixMonitoring } from "@/lib/monitoring/worker";

type Context = { params: Promise<{ id: string }> };

// Authorizes IPv4 prefixes that a node is permitted to announce.
// Only administrators can grant prefix authorizations (regular users submit requests instead).
export async function POST(request: Request, { params }: Context) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";
  if (!isAdmin) return errorResponse("FORBIDDEN", 403);

  const { id } = await params;
  if (!validNodeId(id)) return errorResponse("INVALID_REQUEST", 400);

  const body = await readJson(request, 16 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);

  const prefixes = parseAuthorizedPrefixes(body.value);
  if (!prefixes) return errorResponse("INVALID_REQUEST", 400);

  try {
    const db = await getDatabase();
    const node = await db.execute({
      sql: "SELECT id FROM nodes WHERE id = ?",
      args: [id],
    });
    if (node.rows.length !== 1) return errorResponse("NODE_NOT_FOUND", 404);

    const timestamp = new Date().toISOString();
    const reviewerId = auth.user?.id ?? null;
    const tx = await db.transaction("write");
    try {
      for (const prefix of prefixes) {
        await tx.execute({
          sql: `INSERT INTO prefix_authorizations (node_id, prefix, authorized_at)
                VALUES (?, ?, ?) ON CONFLICT(node_id, prefix) DO NOTHING`,
          args: [id, prefix, timestamp],
        });
        // Mark any pending request for the same node + prefix as approved.
        await tx.execute({
          sql: `UPDATE prefix_authorization_requests
                SET status = 'approved', reviewed_by_user_id = ?, reviewed_at = ?
                WHERE node_id = ? AND prefix = ? AND status = 'pending'`,
          args: [reviewerId, timestamp, id, prefix],
        });
      }
      await tx.commit();
      if (process.env.NODE_ENV !== "test") {
        void runPrefixMonitoring({ nodeId: id }).catch(() => undefined);
      }
      return jsonResponse({ authorized_prefixes: prefixes });
    } catch {
      await tx.rollback();
      return errorResponse("SERVICE_UNAVAILABLE", 503);
    }
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}

// Revokes prefixes only after the node has applied a desired state without them.
export async function DELETE(request: Request, { params }: Context) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";
  if (!isAdmin) return errorResponse("FORBIDDEN", 403);

  const { id } = await params;
  if (!validNodeId(id)) return errorResponse("INVALID_REQUEST", 400);

  const body = await readJson(request, 16 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);

  const prefixes = parseAuthorizedPrefixes(body.value);
  if (!prefixes) return errorResponse("INVALID_REQUEST", 400);

  try {
    const db = await getDatabase();
    const tx = await db.transaction("write");
    try {
      const nodeResult = await tx.execute({
        sql: "SELECT applied_revision FROM nodes WHERE id = ?",
        args: [id],
      });
      if (nodeResult.rows.length !== 1) {
        await tx.rollback();
        return errorResponse("NODE_NOT_FOUND", 404);
      }

      const desiredResult = await tx.execute({
        sql: "SELECT revision, nonce, ciphertext FROM desired_states WHERE node_id = ?",
        args: [id],
      });
      if (desiredResult.rows.length) {
        const row = desiredResult.rows[0];
        const revision = Number(row.revision);
        const appliedRevision = Number(nodeResult.rows[0].applied_revision);
        if (appliedRevision < revision) {
          await tx.rollback();
          return errorResponse("PREFIX_WITHDRAWAL_PENDING", 409);
        }

        const desired = await decryptJson<Record<string, unknown>>(
          String(row.nonce),
          String(row.ciphertext),
          `node:${id}:revision:${revision}`
        );
        if (!Array.isArray(desired.prefixes) || desired.prefixes.some((prefix) => prefixes.includes(String(prefix)))) {
          await tx.rollback();
          return errorResponse("PREFIX_STILL_CONFIGURED", 409);
        }
      }

      const placeholders = prefixes.map(() => "?").join(", ");
      await tx.execute({
        sql: `DELETE FROM prefix_authorizations WHERE node_id = ? AND prefix IN (${placeholders})`,
        args: [id, ...prefixes],
      });
      await tx.commit();
      return jsonResponse({ revoked_prefixes: prefixes });
    } catch {
      await tx.rollback();
      return errorResponse("SERVICE_UNAVAILABLE", 503);
    }
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
