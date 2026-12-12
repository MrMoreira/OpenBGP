import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse, readJson } from "@/lib/control-plane/http";
import { getMonitoringSettings } from "@/lib/monitoring/worker";

// Reads current monitoring and optional-module settings.
export async function GET(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  try {
    const settings = await getMonitoringSettings();
    return jsonResponse(settings);
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}

// Updates monitoring interval, IRR sources, RPKI source URL, and traffic_enabled (admin only).
export async function PATCH(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);
  if (!auth.isMachineAdmin && auth.user?.role !== "admin") {
    return errorResponse("FORBIDDEN", 403);
  }

  const body = await readJson(request, 8 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const raw = body.value as Record<string, unknown>;
  const allowedKeys = [
    "monitor_interval_seconds",
    "irr_sources",
    "rpki_source_url",
    "traffic_enabled",
  ];
  if (Object.keys(raw).some((k) => !allowedKeys.includes(k))) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  const updates: Array<[string, string]> = [];

  if (raw.monitor_interval_seconds !== undefined) {
    const n = Number(raw.monitor_interval_seconds);
    if (!Number.isInteger(n) || n < 60 || n > 86400) {
      return errorResponse("INVALID_REQUEST", 400);
    }
    updates.push(["monitor_interval_seconds", String(n)]);
  }

  if (raw.irr_sources !== undefined) {
    const list = Array.isArray(raw.irr_sources)
      ? raw.irr_sources.map((s) => String(s).trim().toUpperCase()).filter(Boolean)
      : typeof raw.irr_sources === "string"
        ? raw.irr_sources
            .split(",")
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        : null;
    if (!list || list.length > 20 || list.some((s) => !/^[A-Z0-9_-]{2,20}$/.test(s))) {
      return errorResponse("INVALID_REQUEST", 400);
    }
    updates.push(["irr_sources", list.join(",")]);
  }

  if (raw.rpki_source_url !== undefined) {
    if (typeof raw.rpki_source_url !== "string") return errorResponse("INVALID_REQUEST", 400);
    const trimmed = raw.rpki_source_url.trim();
    if (trimmed !== "" && !/^https?:\/\/\S+$/i.test(trimmed)) {
      return errorResponse("INVALID_REQUEST", 400);
    }
    updates.push(["rpki_source_url", trimmed]);
  }

  if (raw.traffic_enabled !== undefined) {
    if (typeof raw.traffic_enabled !== "boolean") return errorResponse("INVALID_REQUEST", 400);
    updates.push(["traffic_enabled", raw.traffic_enabled ? "true" : "false"]);
  }

  try {
    const db = await getDatabase();
    const now = new Date().toISOString();
    for (const [key, value] of updates) {
      await db.execute({
        sql: `INSERT INTO app_settings (key, value, updated_at)
              VALUES (?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        args: [key, value, now],
      });
    }
    const next = await getMonitoringSettings();
    return jsonResponse(next);
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
