import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

process.env.DATABASE_URL = ":memory:";
process.env.CONTROL_PLANE_TOKEN = crypto.randomBytes(32).toString("hex");
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
process.env.LONGPOLL_SECONDS = "0";
process.env.APP_URL = "http://localhost:3000";

import { parseAuthorizedPrefixes, parseDesired } from "@/lib/control-plane/validation";
import { getDatabase } from "@/lib/control-plane/db";
import { hashSecret, randomSecret } from "@/lib/control-plane/crypto";
import { PATCH as adminNodePatch } from "@/app/api/v1/admin/nodes/[id]/route";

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

test("parseAuthorizedPrefixes accepts public IPv4/IPv6 and rejects bogons and non-canonical prefixes", () => {
  assert.deepEqual(
    parseAuthorizedPrefixes({ prefixes: ["1.1.1.0/24", "2606:4700:4700::/48"] }),
    ["1.1.1.0/24", "2606:4700:4700::/48"]
  );
  // Canonicalizes expanded IPv6 to lowercase RFC 5952 compressed form.
  assert.deepEqual(
    parseAuthorizedPrefixes({ prefixes: ["2606:4700:0000:0000::/32"] }),
    ["2606:4700::/32"]
  );
  // Duplicate after canonicalization rejected.
  assert.equal(
    parseAuthorizedPrefixes({ prefixes: ["2606:4700::/32", "2606:4700:0000:0000::/32"] }),
    null
  );
  // Host bits set rejected.
  assert.equal(parseAuthorizedPrefixes({ prefixes: ["2606:4700::1/48"] }), null);
  // IPv6 bogons rejected.
  for (const bogon of [
    "::/128",
    "::1/128",
    "fc00::/7",
    "fd12:3456:789a::/48",
    "fe80::/10",
    "ff00::/8",
    "2001:db8::/32",
  ]) {
    assert.equal(parseAuthorizedPrefixes({ prefixes: [bogon] }), null, `expected reject: ${bogon}`);
  }
});

test("parseDesired supports dual-stack IPv4+IPv6 sessions and rejects family mismatches", () => {
  const dual = parseDesired({
    asn: 64512,
    router_id: "198.51.100.1",
    prefixes: ["1.1.1.0/24", "2606:4700:4700::/48"],
    communities: ["65535:65281"],
    sessions: [
      {
        name: "upstream_v4",
        neighbor_ip: "169.254.169.254",
        neighbor_asn: 64515,
        source_address: "198.51.100.2",
        multihop: 2,
      },
      {
        name: "upstream_v6",
        neighbor_ip: "2606:4700:0000::1",
        neighbor_asn: 64515,
        source_address: "2606:4700:0000::2",
        multihop: 2,
      },
    ],
  });
  assert.ok(dual !== null);
  assert.equal(dual?.sessions[1].neighbor_ip, "2606:4700::1");
  assert.equal(dual?.sessions[1].source_address, "2606:4700::2");

  // router_id must remain strict IPv4.
  assert.equal(
    parseDesired({
      asn: 64512,
      router_id: "2606:4700::1",
      prefixes: [],
      communities: [],
      sessions: [{ name: "up_v6", neighbor_ip: "2606:4700::1", neighbor_asn: 64515 }],
    }),
    null
  );

  // Family mismatch between neighbor_ip and source_address must be rejected.
  assert.equal(
    parseDesired({
      asn: 64512,
      router_id: "198.51.100.1",
      prefixes: [],
      communities: [],
      sessions: [
        {
          name: "mismatch",
          neighbor_ip: "2606:4700::1",
          neighbor_asn: 64515,
          source_address: "198.51.100.2",
        },
      ],
    }),
    null
  );

  // Unspecified, loopback, and multicast IPv6 neighbors rejected.
  for (const badPeer of ["::", "::1", "ff02::1"]) {
    assert.equal(
      parseDesired({
        asn: 64512,
        router_id: "198.51.100.1",
        prefixes: [],
        communities: [],
        sessions: [{ name: "bad_v6", neighbor_ip: badPeer, neighbor_asn: 64515 }],
      }),
      null,
      `expected reject peer: ${badPeer}`
    );
  }
});

test("PATCH /api/v1/admin/nodes/[id] renames hostname and updates location", async () => {
  const adminBearer = { authorization: `Bearer ${process.env.CONTROL_PLANE_TOKEN}` };
  const db = await getDatabase();
  const nodeId = crypto.randomUUID();
  const now = new Date().toISOString();

  await db.execute({
    sql: `INSERT INTO nodes (id, owner_user_id, hostname, location, secret_hash, created_at)
          VALUES (?, NULL, ?, ?, ?, ?)`,
    args: [nodeId, "old-name.example.com", "gru-1", await hashSecret(randomSecret()), now],
  });

  // Rename hostname only (location preserved).
  const res1 = await adminNodePatch(
    jsonRequest(
      `http://localhost/api/v1/admin/nodes/${nodeId}`,
      "PATCH",
      { hostname: "edge-gru-01" },
      adminBearer
    ),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(res1.status, 200);
  const body1 = (await res1.json()) as { id: string; hostname: string; location: string };
  assert.equal(body1.hostname, "edge-gru-01");
  assert.equal(body1.location, "gru-1");

  // Update both hostname and location.
  const res2 = await adminNodePatch(
    jsonRequest(
      `http://localhost/api/v1/admin/nodes/${nodeId}`,
      "PATCH",
      { hostname: "edge-fra-01.example.com", location: "fra-1" },
      adminBearer
    ),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(res2.status, 200);
  const body2 = (await res2.json()) as { id: string; hostname: string; location: string };
  assert.equal(body2.hostname, "edge-fra-01.example.com");
  assert.equal(body2.location, "fra-1");

  // Invalid hostname or empty body rejected.
  const badRes = await adminNodePatch(
    jsonRequest(
      `http://localhost/api/v1/admin/nodes/${nodeId}`,
      "PATCH",
      { hostname: "bad host name!" },
      adminBearer
    ),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(badRes.status, 400);

  const emptyRes = await adminNodePatch(
    jsonRequest(`http://localhost/api/v1/admin/nodes/${nodeId}`, "PATCH", {}, adminBearer),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(emptyRes.status, 400);
});
