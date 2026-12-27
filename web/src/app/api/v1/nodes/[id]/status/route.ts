import { authenticateNode } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, readJson, validNodeId } from "@/lib/control-plane/http";
import { parseSessionStates } from "@/lib/control-plane/validation";

type Context = { params: Promise<{ id: string }> };
const agentErrorCodes = new Set([
  "CONFIG_INVALID", "TEMPLATE_ERROR", "WRITE_FAILED", "BIRD_SYNTAX_ERROR",
  "BIRD_RELOAD_FAILED", "SESSION_DOWN", "BIRD_CONFIRM_FAILED", "APPLY_FAILED",
  "DUMMY_IFACE_ERROR",
]);
const AGENT_VERSION_RE = /^[A-Za-z0-9._+-]{1,32}$/;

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
  const allowedKeys = ["revision", "status", "code", "sessions", "agent_version"];
  if (Object.keys(value).some((key) => !allowedKeys.includes(key)) ||
      !Number.isSafeInteger(value.revision) || Number(value.revision) < 1 ||
      (value.status !== "applied" && value.status !== "failed") ||
      typeof value.code !== "string" ||
      (value.status === "applied" && value.code !== "") ||
      (value.status === "failed" && !agentErrorCodes.has(value.code))) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  let agentVersion: string | null = null;
  if (value.agent_version !== undefined) {
    if (typeof value.agent_version !== "string" || !AGENT_VERSION_RE.test(value.agent_version)) {
      return errorResponse("INVALID_REQUEST", 400);
    }
    agentVersion = value.agent_version;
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
              status = ?, error_code = ?, status_json = ?, status_at = ?,
              agent_version = COALESCE(?, agent_version)
            WHERE id = ? AND reported_revision <= ?`,
      args: [revision, value.status, revision, value.status, value.code || null,
        JSON.stringify(sessions), new Date().toISOString(), agentVersion, id, revision],
    });
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
