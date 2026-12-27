import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse } from "@/lib/control-plane/http";

// Lists nodes visible to the caller: all nodes for admins, or only nodes owned by the user.
export async function GET(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  const isAdmin = auth.isMachineAdmin || auth.user?.role === "admin";

  try {
    const db = await getDatabase();
    const result = isAdmin
      ? await db.execute(`
          SELECT id, owner_user_id, hostname, location, created_at, last_seen_at,
                 desired_revision, applied_revision, status, error_code, status_json, status_at, agent_version
          FROM nodes ORDER BY created_at DESC LIMIT 500
        `)
      : await db.execute({
          sql: `SELECT id, owner_user_id, hostname, location, created_at, last_seen_at,
                       desired_revision, applied_revision, status, error_code, status_json, status_at, agent_version
                FROM nodes WHERE owner_user_id = ? ORDER BY created_at DESC LIMIT 500`,
          args: [auth.user!.id],
        });

    const nodes = result.rows.map((row) => {
      let sessions: unknown = [];
      if (typeof row.status_json === "string") {
        try {
          sessions = JSON.parse(row.status_json);
        } catch {
          sessions = [];
        }
      }
      return {
        id: row.id,
        owner_user_id: row.owner_user_id ?? null,
        hostname: row.hostname,
        location: row.location ?? "",
        created_at: row.created_at,
        last_seen_at: row.last_seen_at,
        desired_revision: Number(row.desired_revision),
        applied_revision: Number(row.applied_revision),
        status: row.status,
        error_code: row.error_code,
        sessions,
        status_at: row.status_at,
        agent_version: row.agent_version ? String(row.agent_version) : "",
      };
    });
    return jsonResponse({ nodes });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
