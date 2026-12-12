import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

process.env.DATABASE_URL = ":memory:";
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");

import {
  cidrCovers,
  classifyExternalOrigin,
  evaluatePrefixState,
  evaluateRoas,
  shouldEmitAlert,
  type RoaEntry,
} from "@/lib/monitoring/decision";
import { getDatabase } from "@/lib/control-plane/db";
import { hashSecret } from "@/lib/control-plane/crypto";
import { runPrefixMonitoring } from "@/lib/monitoring/worker";

// 1. Healthy prefix: valid ROA + IRR ok + authorized + external origin matches -> "ok".
test("evaluatePrefixState returns ok when RPKI valid, IRR ok, authorized, and origin matches", () => {
  const res = evaluatePrefixState({
    prefix: "1.1.1.0/24",
    expectedAsn: 64512,
    rpki: "valid",
    irr: "ok",
    authorized: true,
    external: "match",
    seenAsns: [64512],
  });
  assert.equal(res.state, "ok");
  assert.deepEqual(res.reasons, []);
});

// 2. External lookup failure / timeout is treated as unknown -> warn, NEVER crit.
test("evaluatePrefixState treats external/IRR lookup failures as warn, never crit", () => {
  const res = evaluatePrefixState({
    prefix: "1.1.1.0/24",
    expectedAsn: 64512,
    rpki: "unknown",
    irr: "unknown",
    authorized: true,
    external: "unknown",
    seenAsns: [],
  });
  assert.equal(res.state, "warn");
  assert.ok(res.reasons.includes("RPKI_UNKNOWN"));
  assert.ok(res.reasons.includes("IRR_UNKNOWN"));
  assert.ok(res.reasons.includes("EXTERNAL_UNKNOWN"));
});

// 3. Invalid ROA or external origin mismatch -> crit.
test("evaluatePrefixState returns crit on RPKI invalid or origin mismatch", () => {
  const invalidRoa = evaluatePrefixState({
    prefix: "1.1.1.0/24",
    expectedAsn: 64512,
    rpki: "invalid",
    irr: "ok",
    authorized: true,
    external: "match",
    seenAsns: [64512],
  });
  assert.equal(invalidRoa.state, "crit");
  assert.ok(invalidRoa.reasons.includes("RPKI_INVALID"));

  const hijack = evaluatePrefixState({
    prefix: "1.1.1.0/24",
    expectedAsn: 64512,
    rpki: "valid",
    irr: "ok",
    authorized: true,
    external: "mismatch",
    seenAsns: [64512, 65001],
  });
  assert.equal(hijack.state, "crit");
  assert.ok(hijack.reasons.includes("ORIGIN_MISMATCH"));
});

// 4. Edge cases for ROA evaluation: more-specific prefix, IPv6, and multiple ROAs.
test("evaluateRoas handles more-specific prefixes, IPv6, and multiple ROAs per RFC 6811", () => {
  const roas: RoaEntry[] = [
    { prefix: "1.1.0.0/22", maxLength: 23, asn: 64512 },
    { prefix: "1.1.1.0/24", maxLength: 24, asn: 64512 },
    { prefix: "2001:db8:10::/48", maxLength: 48, asn: 64512 },
  ];

  // Covered by multiple ROAs: first has maxLength 23, second explicitly allows /24 -> valid.
  assert.equal(evaluateRoas("1.1.1.0/24", 64512, roas), "valid");

  // More-specific /25 exceeds maxLength 24 -> invalid.
  assert.equal(evaluateRoas("1.1.1.0/25", 64512, roas), "invalid");

  // Wrong origin ASN on a covered block -> invalid.
  assert.equal(evaluateRoas("1.1.1.0/24", 65000, roas), "invalid");

  // IPv6 exact /48 matches -> valid; more-specific /56 exceeds maxLength 48 -> invalid.
  assert.equal(evaluateRoas("2001:db8:10::/48", 64512, roas), "valid");
  assert.equal(evaluateRoas("2001:db8:10:1::/56", 64512, roas), "invalid");

  // Uncovered prefix -> unknown.
  assert.equal(evaluateRoas("8.8.8.0/24", 64512, roas), "unknown");
  assert.equal(cidrCovers("2001:db8::/32", "2001:db8:10::/48"), true);
  assert.equal(cidrCovers("2001:db8::/32", "1.1.1.0/24"), false);
});

// 5. External origin classifier handles null (error), empty (not_seen), exact match, and mismatch.
test("classifyExternalOrigin distinguishes unknown, not_seen, match, and mismatch", () => {
  assert.equal(classifyExternalOrigin(64512, null), "unknown");
  assert.equal(classifyExternalOrigin(64512, []), "not_seen");
  assert.equal(classifyExternalOrigin(64512, [64512]), "match");
  assert.equal(classifyExternalOrigin(64512, [64512, 65099]), "mismatch");
  assert.equal(classifyExternalOrigin(64512, [65099]), "mismatch");
});

// 6. Alerts fire ONLY on state transitions (no duplicate alerts when state stays the same).
test("shouldEmitAlert triggers only on state changes", () => {
  assert.equal(shouldEmitAlert(null, "ok"), false);
  assert.equal(shouldEmitAlert(null, "warn"), true);
  assert.equal(shouldEmitAlert(null, "crit"), true);
  assert.equal(shouldEmitAlert("ok", "ok"), false);
  assert.equal(shouldEmitAlert("crit", "crit"), false);
  assert.equal(shouldEmitAlert("ok", "crit"), true);
  assert.equal(shouldEmitAlert("crit", "ok"), true);
});

// 7. Worker integration test: ok -> stays ok (0 alerts) -> origin changes -> 1 crit alert -> stays crit (0 alerts).
test("runPrefixMonitoring persists state and emits exactly one alert per state transition", async () => {
  const db = await getDatabase();
  const nodeId = crypto.randomUUID();
  const now = new Date().toISOString();

  await db.execute({
    sql: "INSERT INTO nodes (id, hostname, location, secret_hash, created_at) VALUES (?, ?, ?, ?, ?)",
    args: [nodeId, "vps-mon-01", "gru-1", await hashSecret("secret"), now],
  });
  await db.execute({
    sql: "INSERT INTO prefix_authorizations (node_id, prefix, authorized_at) VALUES (?, ?, ?)",
    args: [nodeId, "1.1.1.0/24", now],
  });

  let dispatchedCount = 0;
  let currentRpki: "valid" | "invalid" = "valid";
  let currentExternal: "match" | "mismatch" = "match";
  let currentSeen: number[] = [64512];

  const mockProviders = {
    checkRpki: async () => ({ status: currentRpki, source: "mock" }),
    checkIrr: async () => ({ status: "ok" as const, matchedSources: ["RADB"] }),
    checkExternalVisibility: async () => ({ status: currentExternal, seenAsns: currentSeen }),
    dispatchAlert: async () => {
      dispatchedCount += 1;
      return ["webhook:test"];
    },
  };

  // Run 1: healthy -> state ok, 0 alerts.
  const run1 = await runPrefixMonitoring({ nodeId, providers: mockProviders });
  assert.equal(run1.checked, 1);
  assert.equal(run1.alertsEmitted, 0);
  assert.equal(dispatchedCount, 0);

  // Run 2: origin diverges -> state ok -> crit, emits exactly 1 alert.
  currentRpki = "invalid";
  currentExternal = "mismatch";
  currentSeen = [65999];
  const run2 = await runPrefixMonitoring({ nodeId, providers: mockProviders });
  assert.equal(run2.alertsEmitted, 1);
  assert.equal(dispatchedCount, 1);

  // Run 3: still crit -> 0 new alerts (no spam).
  const run3 = await runPrefixMonitoring({ nodeId, providers: mockProviders });
  assert.equal(run3.alertsEmitted, 0);
  assert.equal(dispatchedCount, 1);

  // Verify history table has exactly 1 transition row (ok -> crit).
  const alertsRes = await db.execute({
    sql: "SELECT previous_state, new_state FROM prefix_alerts WHERE node_id = ? AND prefix = ?",
    args: [nodeId, "1.1.1.0/24"],
  });
  assert.equal(alertsRes.rows.length, 1);
  assert.equal(alertsRes.rows[0].previous_state, "ok");
  assert.equal(alertsRes.rows[0].new_state, "crit");
});
