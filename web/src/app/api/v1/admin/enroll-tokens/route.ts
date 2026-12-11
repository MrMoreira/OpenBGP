import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { hashSecret, randomSecret } from "@/lib/control-plane/crypto";
import { errorResponse, jsonResponse } from "@/lib/control-plane/http";

// Creates a single-use 15-minute enrollment token bound to the caller (or admin).
export async function POST(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  try {
    const db = await getDatabase();
    const token = randomSecret();
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + 15 * 60 * 1000);
    const ownerUserId = auth.user?.id ?? null;

    await db.execute({
      sql: "INSERT INTO enroll_tokens (token_hash, owner_user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
      args: [await hashSecret(token), ownerUserId, expiresAt.toISOString(), createdAt.toISOString()],
    });
    return jsonResponse({ token, expires_at: expiresAt.toISOString() }, 201);
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
