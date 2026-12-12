import { authenticatePanelRequest, newUuid } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, readJson, validNodeId } from "@/lib/control-plane/http";
import {
  createAlertChannel,
  isValidChannelType,
  listMaskedAlertChannels,
  validateChannelConfig,
} from "@/lib/monitoring/alerts";

// Lists configured alert channels (admin only; secrets are never returned).
export async function GET(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);
  if (!auth.isMachineAdmin && auth.user?.role !== "admin") return errorResponse("FORBIDDEN", 403);

  try {
    const channels = await listMaskedAlertChannels();
    return jsonResponse({ channels });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}

// Creates a new encrypted alert channel (webhook, telegram, email_http, or email_smtp).
export async function POST(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);
  if (!auth.isMachineAdmin && auth.user?.role !== "admin") return errorResponse("FORBIDDEN", 403);

  const body = await readJson(request, 16 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const raw = body.value as Record<string, unknown>;
  if (!isValidChannelType(raw.type)) return errorResponse("INVALID_REQUEST", 400);
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (name.length < 1 || name.length > 64) return errorResponse("INVALID_REQUEST", 400);

  const validatedConfig = validateChannelConfig(raw.type, raw.config);
  if (!validatedConfig) return errorResponse("INVALID_REQUEST", 400);

  const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled);

  try {
    const id = newUuid();
    await createAlertChannel(id, raw.type, name, validatedConfig, enabled);
    const channels = await listMaskedAlertChannels();
    const created = channels.find((c) => c.id === id);
    return jsonResponse({ channel: created }, 201);
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}

// Enables/disables an existing alert channel.
export async function PATCH(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);
  if (!auth.isMachineAdmin && auth.user?.role !== "admin") return errorResponse("FORBIDDEN", 403);

  const body = await readJson(request, 4 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const raw = body.value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !validNodeId(raw.id) || typeof raw.enabled !== "boolean") {
    return errorResponse("INVALID_REQUEST", 400);
  }

  try {
    const db = await getDatabase();
    await db.execute({
      sql: "UPDATE alert_channels SET enabled = ?, updated_at = ? WHERE id = ?",
      args: [raw.enabled ? 1 : 0, new Date().toISOString(), raw.id],
    });
    return jsonResponse({ id: raw.id, enabled: raw.enabled });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}

// Removes an alert channel by id (?id=...).
export async function DELETE(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);
  if (!auth.isMachineAdmin && auth.user?.role !== "admin") return errorResponse("FORBIDDEN", 403);

  const id = new URL(request.url).searchParams.get("id")?.trim() || "";
  if (!validNodeId(id)) return errorResponse("INVALID_REQUEST", 400);

  try {
    const db = await getDatabase();
    await db.execute({ sql: "DELETE FROM alert_channels WHERE id = ?", args: [id] });
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
