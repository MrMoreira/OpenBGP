import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { decryptJson, encryptJson } from "@/lib/control-plane/crypto";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, readJson, validNodeId } from "@/lib/control-plane/http";
import { type DesiredInput, isHostCidrWithinPrefixes, isValidIpv4 } from "@/lib/control-plane/validation";

type Context = { params: Promise<{ id: string }> };

// Copies a source node's desired BGP configuration (ASN, sessions, communities,
// and authorized prefixes) onto a target node while preserving target identity.
// By default router_id is cleared to avoid Anycast collisions until set by the operator.
export async function POST(request: Request, { params }: Context) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  const { id: sourceId } = await params;
  if (!validNodeId(sourceId)) return errorResponse("INVALID_REQUEST", 400);

  const body = await readJson(request, 8 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const raw = body.value as Record<string, unknown>;
  const allowedKeys = new Set(["target_node_id", "keepRouterId", "keep_router_id", "router_id"]);
  if (Object.keys(raw).some((key) => !allowedKeys.has(key))) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const targetId = raw.target_node_id;
  if (typeof targetId !== "string" || !validNodeId(targetId) || targetId === sourceId) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const keepRouterIdRaw = raw.keepRouterId ?? raw.keep_router_id ?? false;
  if (typeof keepRouterIdRaw !== "boolean") {
    return errorResponse("INVALID_REQUEST", 400);
  }

  let explicitRouterId: string | null = null;
  if (raw.router_id !== undefined && raw.router_id !== "") {
    if (!isValidIpv4(raw.router_id)) return errorResponse("INVALID_REQUEST", 400);
    explicitRouterId = raw.router_id;
  }

  const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";

  try {
    const db = await getDatabase();
    const tx = await db.transaction("write");
    try {
      const nodes = await tx.execute({
        sql: "SELECT id, owner_user_id FROM nodes WHERE id IN (?, ?)",
        args: [sourceId, targetId],
      });
      const sourceNode = nodes.rows.find((row) => String(row.id) === sourceId);
      const targetNode = nodes.rows.find((row) => String(row.id) === targetId);
      if (!sourceNode || !targetNode) {
        await tx.rollback();
        return errorResponse("NODE_NOT_FOUND", 404);
      }

      if (
        !isAdmin &&
        (sourceNode.owner_user_id !== auth.user?.id || targetNode.owner_user_id !== auth.user?.id)
      ) {
        await tx.rollback();
        return errorResponse("FORBIDDEN", 403);
      }

      const sourceDesiredRow = await tx.execute({
        sql: "SELECT revision, nonce, ciphertext FROM desired_states WHERE node_id = ?",
        args: [sourceId],
      });
      if (sourceDesiredRow.rows.length !== 1) {
        await tx.rollback();
        return errorResponse("DESIRED_STATE_NOT_FOUND", 409);
      }

      const srcRow = sourceDesiredRow.rows[0];
      const sourceDesired = await decryptJson<DesiredInput>(
        String(srcRow.nonce),
        String(srcRow.ciphertext),
        `node:${sourceId}:revision:${Number(srcRow.revision)}`
      );

      // Copy only prefixes already authorized on the target node; report skipped ones
      // so ownership approval is never bypassed silently.
      const targetAuthRows = await tx.execute({
        sql: "SELECT prefix FROM prefix_authorizations WHERE node_id = ?",
        args: [targetId],
      });
      const targetAllowed = new Set(targetAuthRows.rows.map((row) => String(row.prefix)));
      const sourcePrefixes = Array.isArray(sourceDesired.prefixes) ? sourceDesired.prefixes : [];
      const copiedPrefixes = sourcePrefixes.filter((prefix) => targetAllowed.has(prefix));
      const skippedPrefixes = sourcePrefixes.filter((prefix) => !targetAllowed.has(prefix));
      const sourceLoopbacks = Array.isArray(sourceDesired.loopback_ips)
        ? sourceDesired.loopback_ips
        : [];
      const copiedLoopbacks = sourceLoopbacks.filter((ip) =>
        isHostCidrWithinPrefixes(ip, copiedPrefixes)
      );

      const targetRouterId = explicitRouterId ?? (keepRouterIdRaw ? sourceDesired.router_id : "");

      const targetCurrent = await tx.execute({
        sql: "SELECT revision FROM desired_states WHERE node_id = ?",
        args: [targetId],
      });
      const revision = targetCurrent.rows.length ? Number(targetCurrent.rows[0].revision) + 1 : 1;

      const nextDesired: DesiredInput = {
        revision,
        asn: sourceDesired.asn,
        router_id: targetRouterId,
        prefixes: copiedPrefixes,
        ...(copiedLoopbacks.length > 0 ? { loopback_ips: copiedLoopbacks } : {}),
        ...(sourceDesired.manage_dummy_iface === true ? { manage_dummy_iface: true } : {}),
        communities: Array.isArray(sourceDesired.communities) ? [...sourceDesired.communities] : [],
        sessions: Array.isArray(sourceDesired.sessions)
          ? sourceDesired.sessions.map((session) => ({ ...session }))
          : [],
      };

      const encrypted = await encryptJson(nextDesired, `node:${targetId}:revision:${revision}`);
      const updatedAt = new Date().toISOString();

      await tx.execute({
        sql: `INSERT INTO desired_states (node_id, revision, nonce, ciphertext, updated_at)
              VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(node_id) DO UPDATE SET revision = excluded.revision,
                nonce = excluded.nonce, ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`,
        args: [targetId, revision, encrypted.nonce, encrypted.ciphertext, updatedAt],
      });
      await tx.execute({
        sql: "UPDATE nodes SET desired_revision = ? WHERE id = ?",
        args: [revision, targetId],
      });

      await tx.commit();
      return jsonResponse({
        source_node_id: sourceId,
        target_node_id: targetId,
        revision,
        updated_at: updatedAt,
        needs_router_id: targetRouterId === "",
        copied_prefixes: copiedPrefixes,
        skipped_prefixes: skippedPrefixes,
        desired: nextDesired,
      });
    } catch {
      await tx.rollback();
      return errorResponse("SERVICE_UNAVAILABLE", 503);
    }
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
