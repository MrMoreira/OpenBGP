import { getDatabase } from "@/lib/control-plane/db";
import { hashSecret, randomSecret } from "@/lib/control-plane/crypto";
import { errorResponse, jsonResponse, readJson } from "@/lib/control-plane/http";
import { isValidLocation } from "@/lib/control-plane/users";

// Exchanges a valid single-use enrollment token for a node ID and secret, assigning ownership.
export async function POST(request: Request) {
  const body = await readJson(request, 8 * 1024);
  if (!body.ok) return errorResponse(body.code, body.code === "BODY_TOO_LARGE" ? 413 : 400);
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
    return errorResponse("INVALID_REQUEST", 400);
  }
  const value = body.value as Record<string, unknown>;
  const token = value.token;
  const hostname = value.hostname;
  const location = value.location ?? "";

  if (
    Object.keys(value).some((key) => !["token", "hostname", "location"].includes(key)) ||
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]{32,128}$/.test(token) ||
    typeof hostname !== "string" ||
    hostname.length > 253 ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(hostname) ||
    !isValidLocation(location)
  ) {
    return errorResponse("INVALID_REQUEST", 400);
  }

  try {
    const db = await getDatabase();
    const now = new Date();
    const timestamp = now.toISOString();
    const nodeId = crypto.randomUUID();
    const secret = randomSecret();
    const tx = await db.transaction("write");

    try {
      const consumed = await tx.execute({
        sql: `UPDATE enroll_tokens SET used_at = ?
              WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
              RETURNING token_hash, owner_user_id`,
        args: [timestamp, await hashSecret(token), timestamp],
      });
      if (consumed.rows.length !== 1) {
        await tx.rollback();
        return errorResponse("ENROLL_TOKEN_INVALID", 401);
      }
      const ownerUserId = consumed.rows[0].owner_user_id
        ? String(consumed.rows[0].owner_user_id)
        : null;

      await tx.execute({
        sql: `INSERT INTO nodes (id, owner_user_id, hostname, location, secret_hash, created_at)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [nodeId, ownerUserId, hostname, String(location).trim(), await hashSecret(secret), timestamp],
      });
      await tx.commit();
      return jsonResponse({ node_id: nodeId, secret });
    } catch {
      await tx.rollback();
      return errorResponse("SERVICE_UNAVAILABLE", 503);
    }
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
