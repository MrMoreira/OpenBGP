import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

// Configure isolated in-memory libSQL and cryptographic env vars before importing route handlers.
process.env.DATABASE_URL = ":memory:";
process.env.CONTROL_PLANE_TOKEN = crypto.randomBytes(32).toString("hex");
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
process.env.LONGPOLL_SECONDS = "0";
process.env.APP_URL = "http://localhost:3000";

import { normalizeCommunity, parseDesired } from "@/lib/control-plane/validation";
import { getDatabase } from "@/lib/control-plane/db";
import { hashSecret, randomSecret } from "@/lib/control-plane/crypto";
import { POST as adminDesiredClonePost } from "@/app/api/v1/nodes/[id]/clone/route";
import { GET as agentDesiredGet } from "@/app/api/v1/nodes/[id]/desired/route";
import { PUT as adminDesiredPut } from "@/app/api/v1/admin/nodes/[id]/desired/route";

function jsonRequest(
  url: string,
  method: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Request {
  return new Request(url, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

test("normalizeCommunity and parseDesired accept both ASN:VALUE and ASN,VALUE formats", () => {
  assert.equal(normalizeCommunity("65535:65281"), "65535,65281"); // NO_EXPORT
  assert.equal(normalizeCommunity("65535:65282"), "65535,65282"); // NO_ADVERTISE
  assert.equal(normalizeCommunity("65535:666"), "65535,666"); // BLACKHOLE (RTBH)
  assert.equal(normalizeCommunity("64515,100"), "64515,100");
  assert.equal(normalizeCommunity(" 64515:100 "), "64515,100");
  assert.equal(normalizeCommunity("65536:1"), null);
  assert.equal(normalizeCommunity("64515:65536"), null);
  assert.equal(normalizeCommunity("bad"), null);

  const parsed = parseDesired({
    asn: 64512,
    router_id: "198.51.100.1",
    prefixes: ["1.1.1.0/24"],
    communities: ["65535:65281", "65535:666", "64515,100"],
    sessions: [
      {
        name: "upstream1",
        neighbor_ip: "169.254.169.254",
        neighbor_asn: 64515,
        multihop: 2,
      },
    ],
  });
  assert.ok(parsed !== null);
  assert.deepEqual(parsed?.communities, ["65535,65281", "65535,666", "64515,100"]);

  // Duplicates across colon/comma notation must be rejected.
  const dup = parseDesired({
    asn: 64512,
    router_id: "198.51.100.1",
    prefixes: ["1.1.1.0/24"],
    communities: ["65535:666", "65535,666"],
    sessions: [{ name: "upstream1", neighbor_ip: "169.254.169.254", neighbor_asn: 64515 }],
  });
  assert.equal(dup, null);
});

test("POST /api/v1/nodes/[id]/clone copies BGP config, respects router_id and prefix authorizations", async () => {
  const adminBearer = { authorization: `Bearer ${process.env.CONTROL_PLANE_TOKEN}` };
  const db = await getDatabase();
  const now = new Date().toISOString();

  const sourceId = crypto.randomUUID();
  const targetId = crypto.randomUUID();
  const sourceSecret = randomSecret();
  const targetSecret = randomSecret();

  await db.execute({
    sql: `INSERT INTO nodes (id, owner_user_id, hostname, location, secret_hash, created_at)
          VALUES (?, NULL, ?, ?, ?, ?)`,
    args: [sourceId, "pop-gru-1.example.com", "gru-1", await hashSecret(sourceSecret), now],
  });
  await db.execute({
    sql: `INSERT INTO nodes (id, owner_user_id, hostname, location, secret_hash, created_at)
          VALUES (?, NULL, ?, ?, ?, ?)`,
    args: [targetId, "pop-fra-1.example.com", "fra-1", await hashSecret(targetSecret), now],
  });

  // Unauthenticated request rejected.
  const unauthRes = await adminDesiredClonePost(
    jsonRequest(`http://localhost/api/v1/nodes/${sourceId}/clone`, "POST", {
      target_node_id: targetId,
    }),
    { params: Promise.resolve({ id: sourceId }) }
  );
  assert.equal(unauthRes.status, 401);

  // Source node without desired config returns 409.
  const emptyRes = await adminDesiredClonePost(
    jsonRequest(`http://localhost/api/v1/nodes/${sourceId}/clone`, "POST", {
      target_node_id: targetId,
    }, adminBearer),
    { params: Promise.resolve({ id: sourceId }) }
  );
  assert.equal(emptyRes.status, 409);

  // Same source and target rejected.
  const selfRes = await adminDesiredClonePost(
    jsonRequest(`http://localhost/api/v1/nodes/${sourceId}/clone`, "POST", {
      target_node_id: sourceId,
    }, adminBearer),
    { params: Promise.resolve({ id: sourceId }) }
  );
  assert.equal(selfRes.status, 400);

  // Authorize two prefixes on source, only one on target.
  await db.execute({
    sql: "INSERT INTO prefix_authorizations (node_id, prefix, authorized_at) VALUES (?, ?, ?)",
    args: [sourceId, "1.1.1.0/24", now],
  });
  await db.execute({
    sql: "INSERT INTO prefix_authorizations (node_id, prefix, authorized_at) VALUES (?, ?, ?)",
    args: [sourceId, "8.8.8.0/24", now],
  });
  await db.execute({
    sql: "INSERT INTO prefix_authorizations (node_id, prefix, authorized_at) VALUES (?, ?, ?)",
    args: [targetId, "1.1.1.0/24", now],
  });

  // Save desired BGP state on source using colon-formatted well-known communities.
  const putRes = await adminDesiredPut(
    jsonRequest(
      `http://localhost/api/v1/admin/nodes/${sourceId}/desired`,
      "PUT",
      {
        asn: 64512,
        router_id: "198.51.100.10",
        prefixes: ["1.1.1.0/24", "8.8.8.0/24"],
        communities: ["65535:65281", "65535:666"],
        sessions: [
          {
            name: "upstream1",
            neighbor_ip: "169.254.169.254",
            neighbor_asn: 64515,
            multihop: 2,
            password: "bgp-secret-password",
          },
        ],
      },
      adminBearer
    ),
    { params: Promise.resolve({ id: sourceId }) }
  );
  assert.equal(putRes.status, 200);

  // 1. Default clone clears router_id (prevents Anycast collision) and copies only authorized prefixes.
  const cloneRes = await adminDesiredClonePost(
    jsonRequest(
      `http://localhost/api/v1/nodes/${sourceId}/clone`,
      "POST",
      { target_node_id: targetId },
      adminBearer
    ),
    { params: Promise.resolve({ id: sourceId }) }
  );
  assert.equal(cloneRes.status, 200);
  const cloned = await cloneRes.json() as {
    revision: number;
    needs_router_id: boolean;
    copied_prefixes: string[];
    skipped_prefixes: string[];
    desired: { router_id: string; asn: number; prefixes: string[]; communities: string[] };
  };
  assert.equal(cloned.revision, 1);
  assert.equal(cloned.needs_router_id, true);
  assert.equal(cloned.desired.router_id, "");
  assert.equal(cloned.desired.asn, 64512);
  assert.deepEqual(cloned.copied_prefixes, ["1.1.1.0/24"]);
  assert.deepEqual(cloned.skipped_prefixes, ["8.8.8.0/24"]);
  assert.deepEqual(cloned.desired.communities, ["65535,65281", "65535,666"]);

  // Target hostname and location remain unchanged.
  const targetMeta = await db.execute({
    sql: "SELECT hostname, location, desired_revision FROM nodes WHERE id = ?",
    args: [targetId],
  });
  assert.equal(targetMeta.rows[0].hostname, "pop-fra-1.example.com");
  assert.equal(targetMeta.rows[0].location, "fra-1");
  assert.equal(Number(targetMeta.rows[0].desired_revision), 1);

  // Target agent long-poll holds delivery (204) while router_id is cleared.
  const holdRes = await agentDesiredGet(
    new Request(`http://localhost/api/v1/nodes/${targetId}/desired?rev=0`, {
      headers: { authorization: `Bearer ${targetSecret}` },
    }),
    { params: Promise.resolve({ id: targetId }) }
  );
  assert.equal(holdRes.status, 204);

  // 2. Clone with explicit router_id enables immediate delivery to the target agent.
  const cloneWithRidRes = await adminDesiredClonePost(
    jsonRequest(
      `http://localhost/api/v1/nodes/${sourceId}/clone`,
      "POST",
      { target_node_id: targetId, router_id: "198.51.100.20" },
      adminBearer
    ),
    { params: Promise.resolve({ id: sourceId }) }
  );
  assert.equal(cloneWithRidRes.status, 200);
  const clonedWithRid = await cloneWithRidRes.json() as {
    revision: number;
    needs_router_id: boolean;
    desired: { router_id: string };
  };
  assert.equal(clonedWithRid.revision, 2);
  assert.equal(clonedWithRid.needs_router_id, false);
  assert.equal(clonedWithRid.desired.router_id, "198.51.100.20");

  const deliverRes = await agentDesiredGet(
    new Request(`http://localhost/api/v1/nodes/${targetId}/desired?rev=0`, {
      headers: { authorization: `Bearer ${targetSecret}` },
    }),
    { params: Promise.resolve({ id: targetId }) }
  );
  assert.equal(deliverRes.status, 200);
  const delivered = await deliverRes.json() as { revision: number; router_id: string; asn: number };
  assert.equal(delivered.revision, 2);
  assert.equal(delivered.router_id, "198.51.100.20");
  assert.equal(delivered.asn, 64512);
});
