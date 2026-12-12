// Server-side traffic analytics loader for the /traffic page and /api/v1/traffic endpoint.
import { getDatabase } from "./control-plane/db";
import type { SessionUser } from "./control-plane/auth";
import { isOnline, sessionsUp } from "./format";
import { getNodeConfig, listAuthorizedPrefixes, listNodes } from "./panel-data";
import type {
  TrafficFlow,
  TrafficNode,
  TrafficNodeStatus,
  TrafficPayload,
  TrafficPrefix,
} from "./traffic-types";

// Maps an hour string ("YYYY-MM-DDTHH:00:00Z") or numeric hour to a 0..23 slot index.
function bucketHourIndex(bucketHour: string): number {
  const parsed = Date.parse(bucketHour);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).getUTCHours();
  }
  const match = /T(\d{2}):/.exec(bucketHour);
  if (match) {
    const h = Number(match[1]);
    if (h >= 0 && h <= 23) return h;
  }
  return 0;
}

// Loads the last 24 hours of traffic metrics and flows scoped to the signed-in user.
export async function loadTrafficPayload(user: SessionUser): Promise<TrafficPayload> {
  const db = await getDatabase();
  const [rawNodes, authPrefixes] = await Promise.all([
    listNodes(user),
    listAuthorizedPrefixes(user),
  ]);

  const nodeIds = rawNodes.map((n) => n.id);
  if (nodeIds.length === 0) {
    return { hasRealData: false, nodes: [], prefixes: [], flows: [] };
  }

  // Load node configs in parallel to know each node's ASN and router_id (never secrets).
  const configs = await Promise.all(rawNodes.map((n) => getNodeConfig(n.id)));
  const configByNode = new Map(rawNodes.map((n, i) => [n.id, configs[i]]));

  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const placeholders = nodeIds.map(() => "?").join(", ");

  const [hourlyRes, flowsRes] = await Promise.all([
    db.execute({
      sql: `SELECT node_id, prefix, bucket_hour, in_mbps, out_mbps, requests
            FROM traffic_hourly
            WHERE node_id IN (${placeholders}) AND bucket_hour >= ?
            ORDER BY bucket_hour ASC`,
      args: [...nodeIds, sinceIso],
    }),
    db.execute({
      sql: `SELECT node_id, prefix, dst_ip, src_ip, src_asn, src_as_name, src_cc, requests, bytes_mb
            FROM traffic_flows
            WHERE node_id IN (${placeholders})
            ORDER BY requests DESC
            LIMIT 1000`,
      args: [...nodeIds],
    }),
  ]);

  const hasRealData = hourlyRes.rows.length > 0 || flowsRes.rows.length > 0;

  const nodes: TrafficNode[] = rawNodes.map((n) => {
    const online = isOnline(n.last_seen_at);
    const up = sessionsUp(n);
    const total = n.sessions.length;
    let status: TrafficNodeStatus = "offline";
    if (online) {
      status = n.status === "failed" || (total > 0 && up < total) ? "warn" : "online";
    } else if (n.status === "applied") {
      status = "warn";
    }
    const cfg = configByNode.get(n.id);
    return {
      id: n.id,
      hostname: n.hostname,
      location: n.location.trim(),
      status,
      up,
      total,
      ip: cfg?.router_id || "—",
    };
  });

  const nodeNameById = new Map(rawNodes.map((n) => [n.id, n.hostname]));

  // Build prefix map from both authorized prefixes and any prefix present in hourly metrics.
  const prefixMap = new Map<string, TrafficPrefix>();

  function ensurePrefix(nodeId: string, cidr: string): TrafficPrefix {
    const key = `${nodeId}|${cidr}`;
    let entry = prefixMap.get(key);
    if (!entry) {
      const cfg = configByNode.get(nodeId);
      entry = {
        cidr,
        nodeId,
        nodeLabel: nodeNameById.get(nodeId) ?? nodeId.slice(0, 8),
        rpki: "unknown",
        origin: cfg?.asn ? `AS${cfg.asn}` : "—",
        inMbps: Array(24).fill(0),
        outMbps: Array(24).fill(0),
        reqHourly: Array(24).fill(0),
      };
      prefixMap.set(key, entry);
    }
    return entry;
  }

  for (const ap of authPrefixes) {
    ensurePrefix(ap.node_id, ap.prefix);
  }

  for (const row of hourlyRes.rows) {
    const entry = ensurePrefix(String(row.node_id), String(row.prefix));
    const hour = bucketHourIndex(String(row.bucket_hour));
    entry.inMbps[hour] = Number(row.in_mbps ?? 0);
    entry.outMbps[hour] = Number(row.out_mbps ?? 0);
    entry.reqHourly[hour] = Number(row.requests ?? 0);
  }

  const flows: TrafficFlow[] = flowsRes.rows.map((row) => ({
    prefix: String(row.prefix),
    dst: String(row.dst_ip),
    srcIp: String(row.src_ip),
    asn: Number(row.src_asn ?? 0),
    asName: String(row.src_as_name ?? ""),
    cc: String(row.src_cc ?? ""),
    req: Number(row.requests ?? 0),
    bytes: Number(row.bytes_mb ?? 0),
  }));

  return {
    hasRealData,
    nodes,
    prefixes: Array.from(prefixMap.values()),
    flows,
  };
}
