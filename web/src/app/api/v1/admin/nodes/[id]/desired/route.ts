import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { encryptJson } from "@/lib/control-plane/crypto";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, readJson, validNodeId } from "@/lib/control-plane/http";
import { isHostCidrWithinPrefixes, parseDesired } from "@/lib/control-plane/validation";
import { runPrefixMonitoring } from "@/lib/monitoring/worker";

type Context = { params: Promise<{ id: string }> };

// Saves and increments the encrypted desired BGP state revision for a single node.
export async function PUT(request: Request, { params }: Context) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  const { id } = await params;
  if (!validNodeId(id)) return errorResponse("INVALID_REQUEST", 400);

  const body = await readJson(request);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);

  const desired = parseDesired(body.value);
  if (!desired) return errorResponse("INVALID_DESIRED_STATE", 422);

  const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";

  try {
    const db = await getDatabase();
    const tx = await db.transaction("write");
    try {
      const node = await tx.execute({
        sql: "SELECT id, owner_user_id FROM nodes WHERE id = ?",
        args: [id],
      });
      if (node.rows.length !== 1) {
        await tx.rollback();
        return errorResponse("NODE_NOT_FOUND", 404);
      }

      // Enforce per-user node ownership so users cannot push BGP config to other users' VPSes.
      if (!isAdmin && node.rows[0].owner_user_id !== auth.user?.id) {
        await tx.rollback();
        return errorResponse("FORBIDDEN", 403);
      }

      const authorized = await tx.execute({
        sql: "SELECT prefix FROM prefix_authorizations WHERE node_id = ?",
        args: [id],
      });
      const allowed = new Set(authorized.rows.map((row) => String(row.prefix)));
      const allowedList = Array.from(allowed);
      if (
        desired.prefixes.some((prefix) => !allowed.has(prefix)) ||
        (desired.loopback_ips ?? []).some((ip) => !isHostCidrWithinPrefixes(ip, allowedList))
      ) {
        await tx.rollback();
        return errorResponse("PREFIX_NOT_AUTHORIZED", 403);
      }

      const current = await tx.execute({
        sql: "SELECT revision FROM desired_states WHERE node_id = ?",
        args: [id],
      });
      const revision = current.rows.length ? Number(current.rows[0].revision) + 1 : 1;
      const nextDesired = { ...desired, revision };
      const encrypted = await encryptJson(nextDesired, `node:${id}:revision:${revision}`);
      const updatedAt = new Date().toISOString();

      await tx.execute({
        sql: `INSERT INTO desired_states (node_id, revision, nonce, ciphertext, updated_at)
              VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(node_id) DO UPDATE SET revision = excluded.revision,
                nonce = excluded.nonce, ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`,
        args: [id, revision, encrypted.nonce, encrypted.ciphertext, updatedAt],
      });
      await tx.execute({
        sql: "UPDATE nodes SET desired_revision = ? WHERE id = ?",
        args: [revision, id],
      });
      await tx.commit();
      if (process.env.NODE_ENV !== "test") {
        void runPrefixMonitoring({ nodeId: id }).catch(() => undefined);
      }
      return jsonResponse({ revision, updated_at: updatedAt });
    } catch {
      await tx.rollback();
      return errorResponse("SERVICE_UNAVAILABLE", 503);
    }
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
