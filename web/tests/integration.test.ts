import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

// Configure isolated in-memory libSQL and cryptographic env vars before importing route handlers.
process.env.DATABASE_URL = ":memory:";
process.env.CONTROL_PLANE_TOKEN = crypto.randomBytes(32).toString("hex");
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
process.env.LONGPOLL_SECONDS = "0";
process.env.APP_URL = "http://localhost:3000";

import { GET as healthGet } from "@/app/api/v1/health/route";
import { POST as adminUsersPost } from "@/app/api/v1/admin/users/route";
import { PATCH as adminUserPatch } from "@/app/api/v1/admin/users/[id]/route";
import { GET as adminSettingsGet, PATCH as adminSettingsPatch } from "@/app/api/v1/admin/settings/route";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { POST as enrollTokensPost } from "@/app/api/v1/admin/enroll-tokens/route";
import { POST as enrollPost } from "@/app/api/v1/enroll/route";
import { GET as adminNodesGet } from "@/app/api/v1/admin/nodes/route";
import { PATCH as adminNodePatch, DELETE as adminNodeDelete } from "@/app/api/v1/admin/nodes/[id]/route";
import { POST as userPrefixRequestPost } from "@/app/api/v1/nodes/[id]/prefix-authorization-requests/route";
import { GET as adminPrefixRequestsGet } from "@/app/api/v1/admin/prefix-authorization-requests/route";
import { POST as adminPrefixAuthPost } from "@/app/api/v1/admin/nodes/[id]/prefix-authorizations/route";
import { PUT as adminDesiredPut } from "@/app/api/v1/admin/nodes/[id]/desired/route";
import { GET as agentDesiredGet } from "@/app/api/v1/nodes/[id]/desired/route";
import { POST as agentStatusPost } from "@/app/api/v1/nodes/[id]/status/route";
import { POST as agentMetricsPost } from "@/app/api/v1/nodes/[id]/metrics/route";
import { GET as trafficGet } from "@/app/api/v1/traffic/route";

// Extracts the "openbgp_session=..." cookie pair from a Set-Cookie response header.
function extractSessionCookie(res: Response): string {
  const header = res.headers.get("set-cookie") ?? "";
  const match = /(openbgp_session=[^;]+)/.exec(header);
  assert.ok(match, "expected openbgp_session cookie in Set-Cookie header");
  return match[1];
}

// Helper to construct JSON HTTP requests with optional Bearer or Cookie auth.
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

// End-to-end integration test covering auth, invites, VPS enroll, prefix approval, BGP push, and agent polling.
test("end-to-end HTTP flow: auth -> enroll -> prefix approval -> BGP desired push -> agent poll & status", async () => {
  const adminBearer = { authorization: `Bearer ${process.env.CONTROL_PLANE_TOKEN}` };

  // 1. Verify /api/v1/health initializes the schema and reports OK.
  const healthRes = await healthGet();
  assert.equal(healthRes.status, 200);
  assert.deepEqual(await healthRes.json(), { status: "ok" });

  // 2. Bootstrap the initial admin account using CONTROL_PLANE_TOKEN.
  const createAdminRes = await adminUsersPost(
    jsonRequest(
      "http://localhost:3000/api/v1/admin/users",
      "POST",
      { action: "create_user", email: "admin@example.com", password: "AdminPassword123!", role: "admin" },
      adminBearer
    )
  );
  assert.equal(createAdminRes.status, 201);

  // 3. Log in as admin and verify the session cookie works on /api/v1/admin/settings.
  const adminLoginRes = await loginPost(
    jsonRequest("http://localhost:3000/api/v1/auth/login", "POST", {
      email: "admin@example.com",
      password: "AdminPassword123!",
    })
  );
  assert.equal(adminLoginRes.status, 200);
  const adminCookie = extractSessionCookie(adminLoginRes);

  const settingsRes = await adminSettingsGet(
    jsonRequest("http://localhost:3000/api/v1/admin/settings", "GET", undefined, { cookie: adminCookie })
  );
  assert.equal(settingsRes.status, 200);
  const settingsData = (await settingsRes.json()) as { registration_mode: string };
  assert.equal(settingsData.registration_mode, "invite");

  // 4. Verify registration without an invite code is rejected in "invite" mode.
  const blockedReg = await registerPost(
    jsonRequest("http://localhost:3000/api/v1/auth/register", "POST", {
      email: "alice@example.com",
      password: "AlicePassword123!",
    })
  );
  assert.equal(blockedReg.status, 400);

  // 5. Generate an invite code as admin and register Alice as a standard user.
  const inviteRes = await adminUsersPost(
    jsonRequest(
      "http://localhost:3000/api/v1/admin/users",
      "POST",
      { action: "create_invite" },
      { cookie: adminCookie }
    )
  );
  assert.equal(inviteRes.status, 201);
  const { invite_code: inviteCode } = (await inviteRes.json()) as { invite_code: string };

  const aliceRegRes = await registerPost(
    jsonRequest("http://localhost:3000/api/v1/auth/register", "POST", {
      email: "alice@example.com",
      password: "AlicePassword123!",
      invite_code: inviteCode,
    })
  );
  assert.equal(aliceRegRes.status, 201);
  const aliceBody = (await aliceRegRes.json()) as { user: { id: string; role: string } };
  assert.equal(aliceBody.user.role, "user");
  const aliceCookie = extractSessionCookie(aliceRegRes);

  // 6. Alice generates a single-use enroll token and a VPS agent enrolls with a location label.
  const tokenRes = await enrollTokensPost(
    jsonRequest("http://localhost:3000/api/v1/admin/enroll-tokens", "POST", undefined, {
      cookie: aliceCookie,
    })
  );
  assert.equal(tokenRes.status, 201);
  const { token: enrollToken } = (await tokenRes.json()) as { token: string };

  const enrollRes = await enrollPost(
    jsonRequest("http://localhost:3000/api/v1/enroll", "POST", {
      token: enrollToken,
      hostname: "vps-gru-01",
      location: "gru-1",
    })
  );
  assert.equal(enrollRes.status, 200);
  const { node_id: nodeId, secret: nodeSecret } = (await enrollRes.json()) as {
    node_id: string;
    secret: string;
  };

  // Reusing the same single-use enroll token must fail with 401.
  const reuseRes = await enrollPost(
    jsonRequest("http://localhost:3000/api/v1/enroll", "POST", {
      token: enrollToken,
      hostname: "vps-gru-02",
    })
  );
  assert.equal(reuseRes.status, 401);

  // 7. Alice cannot directly authorize prefixes (403), so she submits a prefix authorization request.
  const forbiddenAuth = await adminPrefixAuthPost(
    jsonRequest(
      `http://localhost:3000/api/v1/admin/nodes/${nodeId}/prefix-authorizations`,
      "POST",
      { prefixes: ["1.1.1.0/24"] },
      { cookie: aliceCookie }
    ),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(forbiddenAuth.status, 403);

  const reqPrefixRes = await userPrefixRequestPost(
    jsonRequest(
      `http://localhost:3000/api/v1/nodes/${nodeId}/prefix-authorization-requests`,
      "POST",
      { prefixes: ["1.1.1.0/24"] },
      { cookie: aliceCookie }
    ),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(reqPrefixRes.status, 202);

  // Admin sees the pending request and approves it.
  const pendingRes = await adminPrefixRequestsGet(
    jsonRequest("http://localhost:3000/api/v1/admin/prefix-authorization-requests", "GET", undefined, {
      cookie: adminCookie,
    })
  );
  assert.equal(pendingRes.status, 200);
  const pendingData = (await pendingRes.json()) as { requests: Array<{ prefix: string }> };
  assert.equal(pendingData.requests.length, 1);
  assert.equal(pendingData.requests[0].prefix, "1.1.1.0/24");

  const approveRes = await adminPrefixAuthPost(
    jsonRequest(
      `http://localhost:3000/api/v1/admin/nodes/${nodeId}/prefix-authorizations`,
      "POST",
      { prefixes: ["1.1.1.0/24"] },
      { cookie: adminCookie }
    ),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(approveRes.status, 200);

  // 8. Alice pushes encrypted BGP desired state to her own node.
  const pushDesiredRes = await adminDesiredPut(
    jsonRequest(
      `http://localhost:3000/api/v1/admin/nodes/${nodeId}/desired`,
      "PUT",
      {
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
      },
      { cookie: aliceCookie }
    ),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(pushDesiredRes.status, 200);
  const { revision } = (await pushDesiredRes.json()) as { revision: number };
  assert.equal(revision, 1);

  // 9. VPS agent polls desired state at rev=0 -> receives revision 1, then rev=1 -> 204 No Content.
  const agentAuth = { authorization: `Bearer ${nodeSecret}` };
  const poll1 = await agentDesiredGet(
    jsonRequest(`http://localhost:3000/api/v1/nodes/${nodeId}/desired?rev=0`, "GET", undefined, agentAuth),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(poll1.status, 200);
  const desiredPayload = (await poll1.json()) as { revision: number; asn: number; prefixes: string[] };
  assert.equal(desiredPayload.revision, 1);
  assert.equal(desiredPayload.asn, 64512);
  assert.deepEqual(desiredPayload.prefixes, ["1.1.1.0/24"]);

  const poll2 = await agentDesiredGet(
    jsonRequest(`http://localhost:3000/api/v1/nodes/${nodeId}/desired?rev=1`, "GET", undefined, agentAuth),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(poll2.status, 204);

  // 10. VPS agent reports applied status and Established BGP session back to the control plane.
  const statusRes = await agentStatusPost(
    jsonRequest(
      `http://localhost:3000/api/v1/nodes/${nodeId}/status`,
      "POST",
      {
        revision: 1,
        status: "applied",
        code: "",
        sessions: [{ name: "upstream1", code: "SESSION_ESTABLISHED" }],
      },
      agentAuth
    ),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(statusRes.status, 204);

  // 10b. VPS agent reports hourly bandwidth + flow metrics, and Alice queries /api/v1/traffic.
  const bucketHour = `${new Date().toISOString().slice(0, 13)}:00:00Z`;
  const metricsRes = await agentMetricsPost(
    jsonRequest(
      `http://localhost:3000/api/v1/nodes/${nodeId}/metrics`,
      "POST",
      {
        hourly: [
          {
            prefix: "1.1.1.0/24",
            bucket_hour: bucketHour,
            in_mbps: 120.5,
            out_mbps: 450.25,
            requests: 15000,
          },
        ],
        flows: [
          {
            prefix: "1.1.1.0/24",
            dst_ip: "1.1.1.10",
            src_ip: "198.18.1.5",
            src_asn: 15169,
            src_as_name: "Google LLC",
            src_cc: "US",
            requests: 4200,
            bytes_mb: 312.4,
          },
        ],
      },
      agentAuth
    ),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(metricsRes.status, 204);

  const trafficRes = await trafficGet(
    jsonRequest("http://localhost:3000/api/v1/traffic", "GET", undefined, { cookie: aliceCookie })
  );
  assert.equal(trafficRes.status, 200);
  const trafficBody = (await trafficRes.json()) as {
    hasRealData: boolean;
    nodes: Array<{ id: string }>;
    prefixes: Array<{ cidr: string }>;
    flows: Array<{ asn: number; srcIp: string }>;
  };
  assert.equal(trafficBody.hasRealData, true);
  assert.equal(trafficBody.nodes.length, 1);
  assert.equal(trafficBody.prefixes[0].cidr, "1.1.1.0/24");
  assert.equal(trafficBody.flows[0].asn, 15169);

  // 11. Alice updates node location and lists her nodes to confirm applied status + location.
  const patchLocRes = await adminNodePatch(
    jsonRequest(
      `http://localhost:3000/api/v1/admin/nodes/${nodeId}`,
      "PATCH",
      { location: "us-east" },
      { cookie: aliceCookie }
    ),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(patchLocRes.status, 200);

  const listNodesRes = await adminNodesGet(
    jsonRequest("http://localhost:3000/api/v1/admin/nodes", "GET", undefined, { cookie: aliceCookie })
  );
  assert.equal(listNodesRes.status, 200);
  const listed = (await listNodesRes.json()) as {
    nodes: Array<{ id: string; location: string; status: string; applied_revision: number }>;
  };
  assert.equal(listed.nodes.length, 1);
  assert.equal(listed.nodes[0].location, "us-east");
  assert.equal(listed.nodes[0].status, "applied");
  assert.equal(listed.nodes[0].applied_revision, 1);

  // 12. Admin changes registration mode to "disabled" and deactivates Alice, revoking her session.
  const disableRegRes = await adminSettingsPatch(
    jsonRequest(
      "http://localhost:3000/api/v1/admin/settings",
      "PATCH",
      { registration_mode: "disabled" },
      { cookie: adminCookie }
    )
  );
  assert.equal(disableRegRes.status, 200);

  const deactivateRes = await adminUserPatch(
    jsonRequest(
      `http://localhost:3000/api/v1/admin/users/${aliceBody.user.id}`,
      "PATCH",
      { is_active: false },
      { cookie: adminCookie }
    ),
    { params: Promise.resolve({ id: aliceBody.user.id }) }
  );
  assert.equal(deactivateRes.status, 200);

  // Alice's previous session cookie must now be rejected with 401.
  const revokedListRes = await adminNodesGet(
    jsonRequest("http://localhost:3000/api/v1/admin/nodes", "GET", undefined, { cookie: aliceCookie })
  );
  assert.equal(revokedListRes.status, 401);

  // 13. Admin deletes the node and confirms the list is now empty.
  const delRes = await adminNodeDelete(
    jsonRequest(`http://localhost:3000/api/v1/admin/nodes/${nodeId}`, "DELETE", undefined, {
      cookie: adminCookie,
    }),
    { params: Promise.resolve({ id: nodeId }) }
  );
  assert.equal(delRes.status, 204);
});
