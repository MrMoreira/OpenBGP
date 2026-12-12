import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, validNodeId } from "@/lib/control-plane/http";
import { runPrefixMonitoring } from "@/lib/monitoring/worker";

// Triggers an immediate prefix monitoring sweep.
// Works both from the web UI and from external cron jobs (Vercel Cron, Cloudflare, crontab)
// using CONTROL_PLANE_TOKEN.
export async function POST(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";
  const url = new URL(request.url);
  const nodeId = url.searchParams.get("node_id")?.trim() || undefined;

  if (nodeId && !validNodeId(nodeId)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  try {
    if (nodeId && !isAdmin) {
      const db = await getDatabase();
      const row = await db.execute({
        sql: "SELECT owner_user_id FROM nodes WHERE id = ?",
        args: [nodeId],
      });
      if (row.rows.length !== 1) return errorResponse("NODE_NOT_FOUND", 404);
      if (String(row.rows[0].owner_user_id ?? "") !== auth.user?.id) {
        return errorResponse("FORBIDDEN", 403);
      }
    }

    if (!nodeId && !isAdmin) {
      // Regular users refresh only their own nodes.
      const db = await getDatabase();
      const ownNodes = await db.execute({
        sql: "SELECT id FROM nodes WHERE owner_user_id = ? LIMIT 100",
        args: [auth.user!.id],
      });
      let checked = 0;
      let alertsEmitted = 0;
      for (const n of ownNodes.rows) {
        const res = await runPrefixMonitoring({ nodeId: String(n.id) });
        checked += res.checked;
        alertsEmitted += res.alertsEmitted;
      }
      return jsonResponse({ checked, alerts_emitted: alertsEmitted });
    }

    const summary = await runPrefixMonitoring({ nodeId });
    return jsonResponse({ checked: summary.checked, alerts_emitted: summary.alertsEmitted });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
