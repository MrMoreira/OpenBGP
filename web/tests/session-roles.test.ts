import test from "node:test";
import assert from "node:assert/strict";
import { parseDesired, SESSION_ROLES } from "@/lib/control-plane/validation";

test("parseDesired accepts valid session roles and provider labels", () => {
  for (const role of SESSION_ROLES) {
    const parsed = parseDesired({
      asn: 64512,
      router_id: "198.51.100.1",
      prefixes: ["1.1.1.0/24"],
      communities: [],
      sessions: [
        {
          name: "peer_one",
          neighbor_ip: "169.254.169.254",
          neighbor_asn: role === "ibgp_mesh" || role === "route_reflector" ? 64512 : 64515,
          role,
          provider: "  IX.br SP (São Paulo) & Friends  ",
        },
      ],
    });
    assert.ok(parsed !== null, `expected valid role: ${role}`);
    assert.equal(parsed?.sessions[0].role, role);
    assert.equal(parsed?.sessions[0].provider, "IX.br SP (São Paulo) & Friends");
  }
});

test("parseDesired stays backward compatible when role and provider are omitted or blank", () => {
  const omitted = parseDesired({
    asn: 64512,
    router_id: "198.51.100.1",
    prefixes: ["1.1.1.0/24"],
    communities: [],
    sessions: [
      {
        name: "legacy_up",
        neighbor_ip: "169.254.169.254",
        neighbor_asn: 64515,
      },
    ],
  });
  assert.ok(omitted !== null);
  assert.equal("role" in omitted!.sessions[0], false);
  assert.equal("provider" in omitted!.sessions[0], false);

  const blank = parseDesired({
    asn: 64512,
    router_id: "198.51.100.1",
    prefixes: [],
    communities: [],
    sessions: [
      {
        name: "blank_meta",
        neighbor_ip: "169.254.169.254",
        neighbor_asn: 64515,
        role: "",
        provider: "   ",
      },
    ],
  });
  assert.ok(blank !== null);
  assert.equal("role" in blank!.sessions[0], false);
  assert.equal("provider" in blank!.sessions[0], false);
});

test("parseDesired rejects invalid roles, HTML brackets, control chars, and overlong providers", () => {
  const badRole = parseDesired({
    asn: 64512,
    router_id: "198.51.100.1",
    prefixes: [],
    communities: [],
    sessions: [
      {
        name: "bad_role",
        neighbor_ip: "169.254.169.254",
        neighbor_asn: 64515,
        role: "super_transit",
      },
    ],
  });
  assert.equal(badRole, null);

  for (const badProvider of [
    "<script>alert(1)</script>",
    "Cloudflare\nInjected",
    "Vultr\x00Null",
    "A".repeat(49),
  ]) {
    const res = parseDesired({
      asn: 64512,
      router_id: "198.51.100.1",
      prefixes: [],
      communities: [],
      sessions: [
        {
          name: "bad_prov",
          neighbor_ip: "169.254.169.254",
          neighbor_asn: 64515,
          provider: badProvider,
        },
      ],
    });
    assert.equal(res, null, `expected reject provider: ${JSON.stringify(badProvider)}`);
  }
});
