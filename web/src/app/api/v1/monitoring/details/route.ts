import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, validNodeId } from "@/lib/control-plane/http";

// Returns detailed check breakdown and alert history for a specific (node_id, prefix) pair.
export async function GET(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  const url = new URL(request.url);
  const nodeId = url.searchParams.get("node_id")?.trim() || "";
  const prefix = url.searchParams.get("prefix")?.trim() || "";

  if (!validNodeId(nodeId) || !prefix) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";

  try {
    const db = await getDatabase();
    const nodeRes = await db.execute({
      sql: "SELECT id, owner_user_id, hostname, location FROM nodes WHERE id = ?",
      args: [nodeId],
    });
    if (nodeRes.rows.length !== 1) return errorResponse("NODE_NOT_FOUND", 404);
    if (!isAdmin && String(nodeRes.rows[0].owner_user_id ?? "") !== auth.user?.id) {
      return errorResponse("FORBIDDEN", 403);
    }

    const [monRes, alertsRes] = await Promise.all([
      db.execute({
        sql: `SELECT expected_asn, seen_asns_json, rpki_status, irr_status, authorized,
                     external_status, state, reasons_json, details_json, checked_at
              FROM prefix_monitors WHERE node_id = ? AND prefix = ?`,
        args: [nodeId, prefix],
      }),
      db.execute({
        sql: `SELECT id, previous_state, new_state, reasons_json, notified_channels_json, created_at
              FROM prefix_alerts
              WHERE node_id = ? AND prefix = ?
              ORDER BY created_at DESC LIMIT 50`,
        args: [nodeId, prefix],
      }),
    ]);

    const m = monRes.rows[0];
    const monitor = m
      ? {
          node_id: nodeId,
          hostname: String(nodeRes.rows[0].hostname),
          location: String(nodeRes.rows[0].location ?? ""),
          prefix,
          expected_asn: Number(m.expected_asn ?? 0),
          seen_asns: JSON.parse(String(m.seen_asns_json ?? "[]")),
          rpki_status: String(m.rpki_status ?? "unknown"),
          irr_status: String(m.irr_status ?? "unknown"),
          authorized: Number(m.authorized ?? 0) === 1,
          external_status: String(m.external_status ?? "unknown"),
          state: String(m.state ?? "warn"),
          reasons: JSON.parse(String(m.reasons_json ?? "[]")),
          details: JSON.parse(String(m.details_json ?? "{}")),
          checked_at: m.checked_at ? String(m.checked_at) : null,
        }
      : null;

    const alerts = alertsRes.rows.map((a) => ({
      id: String(a.id),
      previous_state: String(a.previous_state),
      new_state: String(a.new_state),
      reasons: JSON.parse(String(a.reasons_json ?? "[]")),
      notified_channels: JSON.parse(String(a.notified_channels_json ?? "[]")),
      created_at: String(a.created_at),
    }));

    return jsonResponse({ monitor, alerts });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
