import { authenticateNode } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, readJson, validNodeId } from "@/lib/control-plane/http";
import { parseSessionStates } from "@/lib/control-plane/validation";

type Context = { params: Promise<{ id: string }> };
const agentErrorCodes = new Set([
  "CONFIG_INVALID", "TEMPLATE_ERROR", "WRITE_FAILED", "BIRD_SYNTAX_ERROR",
  "BIRD_RELOAD_FAILED", "SESSION_DOWN", "BIRD_CONFIRM_FAILED", "APPLY_FAILED",
]);

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  if (!validNodeId(id)) return errorResponse("INVALID_REQUEST", 400);
  if (!(await authenticateNode(request, id))) return errorResponse("UNAUTHORIZED", 401);
  const body = await readJson(request, 16 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const value = body.value as Record<string, unknown>;
  if (Object.keys(value).some((key) => !["revision", "status", "code", "sessions"].includes(key)) ||
      !Number.isSafeInteger(value.revision) || Number(value.revision) < 1 ||
      (value.status !== "applied" && value.status !== "failed") ||
      typeof value.code !== "string" ||
      (value.status === "applied" && value.code !== "") ||
      (value.status === "failed" && !agentErrorCodes.has(value.code))) {
    return errorResponse("INVALID_REQUEST", 400);
  }
  const sessions = parseSessionStates(value.sessions);
  if (!sessions) return errorResponse("INVALID_REQUEST", 400);

  try {
    const db = await getDatabase();
    const revision = Number(value.revision);
    const desired = await db.execute({ sql: "SELECT revision FROM desired_states WHERE node_id = ?", args: [id] });
    if (!desired.rows.length || revision > Number(desired.rows[0].revision)) {
      return errorResponse("INVALID_REQUEST", 409);
    }
    await db.execute({
      sql: `UPDATE nodes SET reported_revision = ?,
              applied_revision = CASE WHEN ? = 'applied' THEN ? ELSE applied_revision END,
              status = ?, error_code = ?, status_json = ?, status_at = ?
            WHERE id = ? AND reported_revision <= ?`,
      args: [revision, value.status, revision, value.status, value.code || null,
        JSON.stringify(sessions), new Date().toISOString(), id, revision],
    });
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
