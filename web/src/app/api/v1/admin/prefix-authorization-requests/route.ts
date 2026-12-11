import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse } from "@/lib/control-plane/http";

// Lists pending prefix ownership reviews for the provider/operator dashboard.
export async function GET(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);
  if (!auth.isMachineAdmin && auth.user?.role !== "admin") return errorResponse("FORBIDDEN", 403);

  try {
    const db = await getDatabase();
    const result = await db.execute(`
      SELECT r.node_id, n.hostname, r.prefix, u.email AS requested_by_email, r.requested_at
      FROM prefix_authorization_requests r
      JOIN nodes n ON n.id = r.node_id
      LEFT JOIN users u ON u.id = r.requested_by_user_id
      WHERE r.status = 'pending'
      ORDER BY r.requested_at ASC
      LIMIT 500
    `);
    return jsonResponse({ requests: result.rows.map((row) => ({
      node_id: String(row.node_id),
      hostname: String(row.hostname),
      prefix: String(row.prefix),
      requested_by_email: row.requested_by_email ? String(row.requested_by_email) : null,
      requested_at: String(row.requested_at),
    })) });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
