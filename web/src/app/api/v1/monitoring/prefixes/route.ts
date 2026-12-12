import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse } from "@/lib/control-plane/http";
import { ensureMonitoringScheduler } from "@/lib/monitoring/worker";

// Lists monitored prefixes scoped to the signed-in user (or all nodes for admins).
// Supports query filters: node_id, location, state (ok|warn|crit), and q (prefix or ASN).
export async function GET(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  ensureMonitoringScheduler();

  const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";
  const url = new URL(request.url);
  const filterNodeId = url.searchParams.get("node_id")?.trim() || "";
  const filterLocation = url.searchParams.get("location")?.trim() || "";
  const filterState = url.searchParams.get("state")?.trim() || "";
  const filterQ = url.searchParams.get("q")?.trim().toLowerCase() || "";

  try {
    const db = await getDatabase();
    const res = await db.execute({
      sql: `SELECT m.node_id, n.hostname, n.location, m.prefix, m.expected_asn, m.seen_asns_json,
                   m.rpki_status, m.irr_status, m.authorized, m.external_status, m.state,
                   m.reasons_json, m.details_json, m.checked_at, m.updated_at
            FROM prefix_monitors m
            JOIN nodes n ON n.id = m.node_id
            WHERE (? = 1 OR n.owner_user_id = ?)
            ORDER BY CASE m.state WHEN 'crit' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END, m.prefix ASC
            LIMIT 500`,
      args: [isAdmin ? 1 : 0, auth.user?.id ?? ""],
    });

    const items = res.rows
      .map((r) => {
        let seenAsns: number[] = [];
        let reasons: string[] = [];
        try {
          const parsed = JSON.parse(String(r.seen_asns_json ?? "[]"));
          if (Array.isArray(parsed)) seenAsns = parsed.map(Number);
        } catch {
          seenAsns = [];
        }
        try {
          const parsed = JSON.parse(String(r.reasons_json ?? "[]"));
          if (Array.isArray(parsed)) reasons = parsed.map(String);
        } catch {
          reasons = [];
        }
        return {
          node_id: String(r.node_id),
          hostname: String(r.hostname),
          location: String(r.location ?? ""),
          prefix: String(r.prefix),
          expected_asn: Number(r.expected_asn ?? 0),
          seen_asns: seenAsns,
          rpki_status: String(r.rpki_status ?? "unknown"),
          irr_status: String(r.irr_status ?? "unknown"),
          authorized: Number(r.authorized ?? 0) === 1,
          external_status: String(r.external_status ?? "unknown"),
          state: String(r.state ?? "warn"),
          reasons,
          checked_at: r.checked_at ? String(r.checked_at) : null,
        };
      })
      .filter((item) => {
        if (filterNodeId && item.node_id !== filterNodeId) return false;
        if (filterLocation && item.location !== filterLocation) return false;
        if (filterState && item.state !== filterState) return false;
        if (filterQ) {
          const hay = `${item.prefix} as${item.expected_asn} ${item.expected_asn} ${item.seen_asns
            .map((a) => `as${a} ${a}`)
            .join(" ")} ${item.hostname} ${item.location}`.toLowerCase();
          if (!hay.includes(filterQ)) return false;
        }
        return true;
      });

    return jsonResponse({ monitors: items });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
