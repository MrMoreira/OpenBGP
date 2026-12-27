import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

process.env.DATABASE_URL = ":memory:";
process.env.CONTROL_PLANE_TOKEN = crypto.randomBytes(32).toString("hex");
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
process.env.LONGPOLL_SECONDS = "0";
process.env.APP_URL = "http://localhost:3000";

import {
  isHostCidrWithinPrefixes,
  parseDesired,
  parseLoopbackIps,
} from "@/lib/control-plane/validation";
import { getDatabase } from "@/lib/control-plane/db";
import { hashSecret, randomSecret } from "@/lib/control-plane/crypto";
import { PUT as adminDesiredPut } from "@/app/api/v1/admin/nodes/[id]/desired/route";
import { POST as adminDesiredClonePost } from "@/app/api/v1/nodes/[id]/clone/route";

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

test("parseLoopbackIps accepts canonical public /32 and /128 host CIDRs and rejects invalid entries", () => {
  assert.deepEqual(
    parseLoopbackIps(["1.1.1.1/32", "2606:4700:0000:0000::53/128"]),
    ["1.1.1.1/32", "2606:4700::53/128"]
  );

  // Duplicate after canonicalization rejected.
  assert.equal(
    parseLoopbackIps(["2606:4700::53/128", "2606:4700:0000::53/128"]),
    null
  );

  // Non-host masks rejected.
  assert.equal(parseLoopbackIps(["1.1.1.0/24"]), null);
  assert.equal(parseLoopbackIps(["2606:4700::/64"]), null);
  assert.equal(parseLoopbackIps(["1.1.1.1"]), null);

  // Private, loopback, link-local, documentation, and multicast rejected.
  for (const bad of [
    "10.0.0.1/32",
    "127.0.0.1/32",
    "169.254.1.1/32",
    "192.168.1.1/32",
    "203.0.113.1/32",
    "224.0.0.1/32",
    "::/128",
    "::1/128",
    "fe80::1/128",
    "fc00::1/128",
    "2001:db8::1/128",
    "ff02::1/128",
  ]) {
    assert.equal(parseLoopbackIps([bad]), null, `expected reject: ${bad}`);
  }
});

test("isHostCidrWithinPrefixes enforces same family and prefix containment", () => {
  const prefixes = ["1.1.1.0/24", "2606:4700:4700::/48"];
  assert.equal(isHostCidrWithinPrefixes("1.1.1.53/32", prefixes), true);
  assert.equal(isHostCidrWithinPrefixes("1.1.2.1/32", prefixes), false);
  assert.equal(isHostCidrWithinPrefixes("2606:4700:4700::53/128", prefixes), true);
  assert.equal(isHostCidrWithinPrefixes("2606:4700:4701::53/128", prefixes), false);
  assert.equal(isHostCidrWithinPrefixes("1.1.1.1/32", ["2606:4700:4700::/48"]), false);
});

test("parseDesired omits empty loopback_ips for backward compatibility", () => {
  const parsed = parseDesired({
    asn: 64512,
    router_id: "198.51.100.1",
    prefixes: ["1.1.1.0/24"],
    loopback_ips: [],
    communities: [],
    sessions: [{ name: "up1", neighbor_ip: "169.254.169.254", neighbor_asn: 64515 }],
  });
  assert.ok(parsed !== null);
  assert.equal("loopback_ips" in parsed!, false);
});

test("PUT desired enforces authorized containment and POST clone filters loopback_ips", async () => {
  const adminBearer = { authorization: `Bearer ${process.env.CONTROL_PLANE_TOKEN}` };
  const db = await getDatabase();
  const now = new Date().toISOString();

  const sourceId = crypto.randomUUID();
  const targetId = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO nodes (id, owner_user_id, hostname, location, secret_hash, created_at)
          VALUES (?, NULL, ?, ?, ?, ?)`,
    args: [sourceId, "pop-src.example.com", "gru-1", await hashSecret(randomSecret()), now],
  });
  await db.execute({
    sql: `INSERT INTO nodes (id, owner_user_id, hostname, location, secret_hash, created_at)
          VALUES (?, NULL, ?, ?, ?, ?)`,
    args: [targetId, "pop-dst.example.com", "fra-1", await hashSecret(randomSecret()), now],
  });

  // Authorize both prefixes on source, only 1.1.1.0/24 on target.
  await db.execute({
    sql: "INSERT INTO prefix_authorizations (node_id, prefix, authorized_at) VALUES (?, ?, ?)",
    args: [sourceId, "1.1.1.0/24", now],
  });
  await db.execute({
    sql: "INSERT INTO prefix_authorizations (node_id, prefix, authorized_at) VALUES (?, ?, ?)",
    args: [sourceId, "2606:4700:4700::/48", now],
  });
  await db.execute({
    sql: "INSERT INTO prefix_authorizations (node_id, prefix, authorized_at) VALUES (?, ?, ?)",
    args: [targetId, "1.1.1.0/24", now],
  });

  // Reject loopback IP outside authorized prefixes.
  const deniedPut = await adminDesiredPut(
    jsonRequest(
      `http://localhost/api/v1/admin/nodes/${sourceId}/desired`,
      "PUT",
      {
        asn: 64512,
        router_id: "198.51.100.1",
        prefixes: ["1.1.1.0/24"],
        loopback_ips: ["8.8.8.8/32"],
        communities: [],
        sessions: [{ name: "up1", neighbor_ip: "169.254.169.254", neighbor_asn: 64515 }],
      },
      adminBearer
    ),
    { params: Promise.resolve({ id: sourceId }) }
  );
  assert.equal(deniedPut.status, 403);

  // Accept valid dual-stack loopback IPs inside authorized prefixes.
  const okPut = await adminDesiredPut(
    jsonRequest(
      `http://localhost/api/v1/admin/nodes/${sourceId}/desired`,
      "PUT",
      {
        asn: 64512,
        router_id: "198.51.100.1",
        prefixes: ["1.1.1.0/24", "2606:4700:4700::/48"],
        loopback_ips: ["1.1.1.53/32", "2606:4700:4700::53/128"],
        communities: [],
        sessions: [{ name: "up1", neighbor_ip: "169.254.169.254", neighbor_asn: 64515 }],
      },
      adminBearer
    ),
    { params: Promise.resolve({ id: sourceId }) }
  );
  assert.equal(okPut.status, 200);

  // Clone to target: only 1.1.1.53/32 is copied (2606:4700:4700::53/128 filtered out).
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
  const cloned = (await cloneRes.json()) as {
    copied_prefixes: string[];
    skipped_prefixes: string[];
    desired: { loopback_ips?: string[] };
  };
  assert.deepEqual(cloned.copied_prefixes, ["1.1.1.0/24"]);
  assert.deepEqual(cloned.skipped_prefixes, ["2606:4700:4700::/48"]);
  assert.deepEqual(cloned.desired.loopback_ips, ["1.1.1.53/32"]);
});

test("parseDesired validates manage_dummy_iface and omits it when false", () => {
  const enabled = parseDesired({
    asn: 64512,
    router_id: "198.51.100.1",
    prefixes: ["1.1.1.0/24"],
    manage_dummy_iface: true,
    communities: [],
    sessions: [{ name: "up1", neighbor_ip: "169.254.169.254", neighbor_asn: 64515 }],
  });
  assert.ok(enabled !== null);
  assert.equal(enabled?.manage_dummy_iface, true);

  const disabled = parseDesired({
    asn: 64512,
    router_id: "198.51.100.1",
    prefixes: ["1.1.1.0/24"],
    manage_dummy_iface: false,
    communities: [],
    sessions: [{ name: "up1", neighbor_ip: "169.254.169.254", neighbor_asn: 64515 }],
  });
  assert.ok(disabled !== null);
  assert.equal("manage_dummy_iface" in disabled!, false);

  const invalid = parseDesired({
    asn: 64512,
    router_id: "198.51.100.1",
    prefixes: ["1.1.1.0/24"],
    manage_dummy_iface: "true",
    communities: [],
    sessions: [{ name: "up1", neighbor_ip: "169.254.169.254", neighbor_asn: 64515 }],
  });
  assert.equal(invalid, null);
});
