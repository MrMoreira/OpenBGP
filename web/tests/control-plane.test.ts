import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

import {
  constantTimeEqual,
  decryptJson,
  encryptJson,
  hashPassword,
  hashSecret,
  randomSecret,
  verifyPassword,
} from "../src/lib/control-plane/crypto.ts";
import {
  isValidEmail,
  isValidLocation,
  isValidPassword,
  normalizeRegistrationMode,
} from "../src/lib/control-plane/users.ts";
import {
  parseAuthorizedPrefixes,
  parseDesired,
  parseSessionStates,
} from "../src/lib/control-plane/validation.ts";
import { bearerToken, validNodeId } from "../src/lib/control-plane/http.ts";
import { getDatabase } from "../src/lib/control-plane/db.ts";
import {
  buildCloudInitYaml,
  buildInstallCommand,
  buildInstallScript,
} from "../src/lib/install-templates.ts";

// Ensures password hashing uses unique salts and verifies accurately in constant time.
test("hashPassword and verifyPassword round-trip and reject wrong passwords", async () => {
  const hash1 = await hashPassword("correct-horse-battery");
  const hash2 = await hashPassword("correct-horse-battery");
  assert.notEqual(hash1, hash2, "each password hash must use a unique random salt");
  assert.equal(await verifyPassword("correct-horse-battery", hash1), true);
  assert.equal(await verifyPassword("wrong-password", hash1), false);
  assert.equal(await verifyPassword("correct-horse-battery", "invalid-format"), false);
});

// Ensures AES-256-GCM encryption/decryption preserves desired-state payloads and enforces AAD.
test("encryptJson and decryptJson round-trip with DATA_ENCRYPTION_KEY and reject wrong AAD", async () => {
  process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
  const original = { revision: 3, asn: 64512, prefixes: ["1.1.1.0/24"] };
  const aad = "node-123:rev-3";
  const sealed = await encryptJson(original, aad);
  assert.ok(sealed.nonce.length > 0 && sealed.ciphertext.length > 0);
  const restored = await decryptJson<typeof original>(sealed.nonce, sealed.ciphertext, aad);
  assert.deepEqual(restored, original);
  await assert.rejects(() => decryptJson(sealed.nonce, sealed.ciphertext, "other-node:rev-3"));
});

// Ensures secret hashing and constant-time equality work as expected.
test("randomSecret, hashSecret, and constantTimeEqual", async () => {
  const a = randomSecret();
  const b = randomSecret();
  assert.notEqual(a, b);
  assert.equal(constantTimeEqual(a, a), true);
  assert.equal(constantTimeEqual(a, b), false);
  const digest = await hashSecret("sample-secret");
  assert.equal(digest.length, 64);
});

// Ensures user registration mode, email, password, and location validators enforce constraints.
test("user validation helpers", () => {
  assert.equal(normalizeRegistrationMode("open"), "open");
  assert.equal(normalizeRegistrationMode("invite"), "invite");
  assert.equal(normalizeRegistrationMode("disabled"), "disabled");
  assert.equal(normalizeRegistrationMode("anything-else"), "invite");

  assert.equal(isValidEmail("ops@example.com"), true);
  assert.equal(isValidEmail("bad-email"), false);
  assert.equal(isValidPassword("1234567890"), true);
  assert.equal(isValidPassword("short"), false);
  assert.equal(isValidLocation("gru-1"), true);
  assert.equal(isValidLocation("us-east; rm -rf /"), false);
});

// Ensures BGP desired-state validation accepts valid public prefixes and rejects bogons/invalid inputs.
test("BGP validation accepts valid desired state and rejects bogon/private prefixes", () => {
  const valid = parseDesired({
    asn: 64512,
    router_id: "198.51.100.10",
    prefixes: ["1.1.1.0/24"],
    communities: ["64515,100"],
    sessions: [
      {
        name: "upstream1",
        neighbor_ip: "169.254.169.254",
        neighbor_asn: 64515,
        multihop: 2,
        password: "",
      },
    ],
  });
  assert.ok(valid !== null);
  assert.equal(valid?.asn, 64512);

  // Private RFC1918 and documentation prefixes must be rejected.
  assert.equal(parseAuthorizedPrefixes({ prefixes: ["10.0.0.0/24"] }), null);
  assert.equal(parseAuthorizedPrefixes({ prefixes: ["203.0.113.0/24"] }), null);
  assert.deepEqual(parseAuthorizedPrefixes({ prefixes: ["1.1.1.0/24"] }), ["1.1.1.0/24"]);

  const states = parseSessionStates([
    { name: "upstream1", code: "SESSION_ESTABLISHED" },
    { name: "upstream2", code: "SESSION_NOT_ESTABLISHED" },
  ]);
  assert.equal(states?.length, 2);
  assert.equal(parseSessionStates([{ name: "upstream1", code: "UNKNOWN" }]), null);
});

// Ensures multi-prefix, multi-community, and multi-session desired states parse cleanly and reject duplicates.
test("BGP validation supports multiple prefixes, communities, and sessions while rejecting duplicates", () => {
  const multi = parseDesired({
    asn: 64512,
    router_id: "198.51.100.10",
    prefixes: ["1.1.1.0/24", "8.8.8.0/24"],
    communities: ["64515,100", "64515,200"],
    sessions: [
      { name: "upstream1", neighbor_ip: "169.254.169.254", neighbor_asn: 64515, multihop: 2, password: "" },
      { name: "upstream2", neighbor_ip: "169.254.169.253", neighbor_asn: 64516, multihop: 2, password: "secret" },
    ],
  });
  assert.ok(multi !== null);
  assert.equal(multi?.prefixes.length, 2);
  assert.equal(multi?.communities.length, 2);
  assert.equal(multi?.sessions.length, 2);

  // Duplicate session names must be rejected.
  const duplicateSession = parseDesired({
    asn: 64512,
    router_id: "198.51.100.10",
    prefixes: ["1.1.1.0/24"],
    communities: [],
    sessions: [
      { name: "upstream1", neighbor_ip: "169.254.169.254", neighbor_asn: 64515 },
      { name: "upstream1", neighbor_ip: "169.254.169.253", neighbor_asn: 64516 },
    ],
  });
  assert.equal(duplicateSession, null);
});

// Ensures HTTP helper parsers validate UUID v4 node IDs and Bearer tokens strictly.
test("HTTP helpers validate node IDs and Bearer tokens", () => {
  const id = crypto.randomUUID();
  assert.equal(validNodeId(id), true);
  assert.equal(validNodeId("not-a-uuid"), false);

  const token = "a".repeat(40);
  const req = new Request("http://localhost/test", {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(bearerToken(req), token);
  assert.equal(bearerToken(new Request("http://localhost/test")), null);
});

// Ensures libSQL schema initializes cleanly on an in-memory database with default invite mode.
test("getDatabase initializes schema and default registration_mode", async () => {
  process.env.DATABASE_URL = ":memory:";
  const db = await getDatabase();
  const mode = await db.execute({
    sql: "SELECT value FROM app_settings WHERE key = 'registration_mode'",
  });
  assert.equal(mode.rows[0]?.value, "invite");

  // Verify core tables exist by querying them cleanly.
  for (const table of [
    "users",
    "user_sessions",
    "invite_codes",
    "enroll_tokens",
    "nodes",
    "desired_states",
    "prefix_authorizations",
    "prefix_authorization_requests",
  ]) {
    const res = await db.execute(`SELECT COUNT(*) AS count FROM ${table}`);
    assert.equal(Number(res.rows[0]?.count), 0);
  }
});

// Ensures multi-prefix and multi-session desired state payloads validate cleanly.
test("parseDesired supports multiple prefixes, communities, and BGP sessions", () => {
  const parsed = parseDesired({
    asn: 64512,
    router_id: "198.51.100.10",
    prefixes: ["1.1.1.0/24", "8.8.8.0/24"],
    communities: ["64515,100", "64515,200"],
    sessions: [
      {
        name: "upstream1",
        neighbor_ip: "169.254.169.254",
        neighbor_asn: 64515,
        multihop: 2,
        password: "",
      },
      {
        name: "upstream2",
        neighbor_ip: "169.254.169.253",
        neighbor_asn: 64516,
        multihop: 1,
        password: "secret",
      },
    ],
  });
  assert.equal(parsed?.prefixes.length, 2);
  assert.equal(parsed?.communities.length, 2);
  assert.equal(parsed?.sessions.length, 2);

  // Duplicate session names must be rejected.
  const duplicateSession = parseDesired({
    asn: 64512,
    router_id: "198.51.100.10",
    prefixes: ["1.1.1.0/24"],
    communities: [],
    sessions: [
      { name: "upstream1", neighbor_ip: "169.254.169.254", neighbor_asn: 64515 },
      { name: "upstream1", neighbor_ip: "169.254.169.253", neighbor_asn: 64516 },
    ],
  });
  assert.equal(duplicateSession, null);
});

// Ensures iBGP session options (source_address, next_hop_self, rr_client) validate properly.
test("parseDesired supports iBGP sessions and rejects rr_client on eBGP", () => {
  const ibgp = parseDesired({
    asn: 64512,
    router_id: "198.51.100.10",
    prefixes: ["1.1.1.0/24"],
    communities: [],
    sessions: [
      {
        name: "ibgp_core1",
        neighbor_ip: "10.0.0.2",
        neighbor_asn: 64512,
        source_address: "10.0.0.1",
        next_hop_self: true,
        rr_client: true,
      },
    ],
  });
  assert.ok(ibgp !== null);
  assert.equal(ibgp?.sessions[0].source_address, "10.0.0.1");
  assert.equal(ibgp?.sessions[0].next_hop_self, true);
  assert.equal(ibgp?.sessions[0].rr_client, true);

  // rr_client must be rejected when neighbor_asn != local asn (eBGP).
  const invalidRr = parseDesired({
    asn: 64512,
    router_id: "198.51.100.10",
    prefixes: ["1.1.1.0/24"],
    communities: [],
    sessions: [
      {
        name: "ebgp_up",
        neighbor_ip: "169.254.169.254",
        neighbor_asn: 64515,
        rr_client: true,
      },
    ],
  });
  assert.equal(invalidRr, null);
});

// Ensures install script and cloud-init generators bake in the panel URL cleanly.
test("install-templates generates one-liner, ready cloud-init, default cloud-init, and shell installer", () => {
  const cmd = buildInstallCommand({
    appUrl: "http://localhost:3000/",
    token: "tok123",
    location: "gru-1",
  });
  assert.equal(
    cmd,
    "curl -fsSL http://localhost:3000/api/v1/install.sh | sudo OPENBGP_TOKEN='tok123' OPENBGP_LOCATION='gru-1' sh"
  );

  const readyYaml = buildCloudInitYaml({
    appUrl: "http://localhost:3000",
    token: "tok123",
    location: "gru-1",
  });
  assert.ok(readyYaml.includes("OPENBGP_API=http://localhost:3000"));
  assert.ok(readyYaml.includes("OPENBGP_LOCATION=gru-1"));
  assert.ok(readyYaml.includes('content: "tok123"'));

  const defaultYaml = buildCloudInitYaml({ appUrl: "http://localhost:3000" });
  assert.ok(defaultYaml.includes("OPENBGP_API=http://localhost:3000"));
  assert.ok(defaultYaml.includes("__ENROLL_TOKEN__"));

  const script = buildInstallScript({ appUrl: "http://localhost:3000" });
  assert.ok(script.startsWith("#!/bin/sh"));
  assert.ok(script.includes("http://localhost:3000"));
});
