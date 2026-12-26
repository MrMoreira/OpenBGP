import { authenticateNode } from "@/lib/control-plane/auth";
import { decryptJson } from "@/lib/control-plane/crypto";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, validNodeId } from "@/lib/control-plane/http";

type Context = { params: Promise<{ id: string }> };

function longPollSeconds(): number {
  const configured = Number.parseInt(process.env.LONGPOLL_SECONDS ?? "25", 10);
  if (!Number.isFinite(configured)) return 0;
  return Math.max(0, Math.min(25, configured));
}

export const maxDuration = 30;

export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  if (!validNodeId(id)) return errorResponse("INVALID_REQUEST", 400);
  if (!(await authenticateNode(request, id))) return errorResponse("UNAUTHORIZED", 401);
  const requestedRevision = new URL(request.url).searchParams.get("rev");
  if (!requestedRevision || !/^(0|[1-9][0-9]{0,14})$/.test(requestedRevision)) {
    return errorResponse("INVALID_REQUEST", 400);
  }
  const revision = Number(requestedRevision);
  if (!Number.isSafeInteger(revision)) return errorResponse("INVALID_REQUEST", 400);

  const deadline = Date.now() + longPollSeconds() * 1000;
  try {
    const db = await getDatabase();
    while (true) {
      const result = await db.execute({
        sql: "SELECT revision, nonce, ciphertext FROM desired_states WHERE node_id = ?",
        args: [id],
      });
      const row = result.rows[0];
      if (row && Number(row.revision) > revision) {
        const desired = await decryptJson<Record<string, unknown>>(
          String(row.nonce),
          String(row.ciphertext),
          `node:${id}:revision:${Number(row.revision)}`
        );
        if (desired.revision !== Number(row.revision)) return errorResponse("SERVICE_UNAVAILABLE", 503);
        // Cloned configs clear router_id by default to prevent Anycast collisions;
        // hold delivery until the operator sets a unique router_id on this node.
        if (typeof desired.router_id !== "string" || desired.router_id.trim() === "") {
          break;
        }
        return jsonResponse(desired);
      }
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(750, deadline - Date.now())));
    }
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
