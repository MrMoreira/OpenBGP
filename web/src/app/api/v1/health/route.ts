import { getDatabase } from "@/lib/control-plane/db";
import { errorResponse, jsonResponse } from "@/lib/control-plane/http";

// Lightweight readiness probe for Coolify, Docker, and load balancers.
// Verifies that the libSQL database is reachable and schema initialization succeeded.
export async function GET() {
  try {
    const db = await getDatabase();
    await db.execute("SELECT 1");
    return jsonResponse({ status: "ok" });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
