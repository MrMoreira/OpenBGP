import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { errorResponse, jsonResponse } from "@/lib/control-plane/http";
import { loadTrafficPayload } from "@/lib/traffic-data";

// Returns 24h traffic analytics scoped to the signed-in user (or all nodes for admins).
export async function GET(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  const sessionUser = auth.user ?? {
    id: "machine-admin",
    email: "admin",
    role: "admin" as const,
  };

  try {
    const payload = await loadTrafficPayload(sessionUser);
    return jsonResponse(payload);
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
