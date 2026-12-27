// Server-side data access for panel pages (Server Components only).
// Ownership rules mirror the API: admins see everything, regular users only their own nodes.
import { redirect } from "next/navigation";
import type { Row } from "@libsql/client";
import { getCurrentSessionUser, type SessionUser } from "./control-plane/auth";
import { decryptJson } from "./control-plane/crypto";
import { getDatabase } from "./control-plane/db";
import { validNodeId } from "./control-plane/http";
import { normalizeRegistrationMode } from "./control-plane/users";
import type {
  AuthorizedPrefix,
  ManagedUser,
  NodeConfig,
  NodeItem,
  PrefixMonitorItem,
  PrefixRequest,
  RegistrationMode,
  SessionState,
} from "./panel-types";

export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentSessionUser();
  if (!user) redirect("/login");
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "admin") redirect("/");
  return user;
}

const NODE_COLUMNS = `id, owner_user_id, hostname, location, created_at, status, error_code,
  desired_revision, applied_revision, last_seen_at, status_json, agent_version`;

function parseSessions(raw: unknown): SessionState[] {
  if (typeof raw !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is { name: unknown; code: unknown } => !!s && typeof s === "object")
      .map((s) => ({ name: String(s.name ?? ""), code: String(s.code ?? "") }))
      .filter((s) => s.name !== "");
  } catch {
    return [];
  }
}

function mapNode(r: Row): NodeItem {
  return {
    id: String(r.id),
    owner_user_id: r.owner_user_id ? String(r.owner_user_id) : null,
    hostname: String(r.hostname),
    location: String(r.location ?? ""),
    status: String(r.status ?? "pending"),
    error_code: r.error_code ? String(r.error_code) : null,
    desired_revision: Number(r.desired_revision ?? 0),
    applied_revision: Number(r.applied_revision ?? 0),
    created_at: String(r.created_at ?? ""),
    last_seen_at: r.last_seen_at ? String(r.last_seen_at) : null,
    agent_version: r.agent_version ? String(r.agent_version) : "",
    sessions: parseSessions(r.status_json),
  };
}

export async function getRegistrationMode(): Promise<RegistrationMode> {
  try {
    const db = await getDatabase();
    const row = await db.execute({ sql: "SELECT value FROM app_settings WHERE key = 'registration_mode'" });
    return normalizeRegistrationMode(row.rows[0]?.value);
  } catch {
    return "invite";
  }
}

export async function listNodes(user: SessionUser): Promise<NodeItem[]> {
  const db = await getDatabase();
  const result =
    user.role === "admin"
      ? await db.execute(`SELECT ${NODE_COLUMNS} FROM nodes ORDER BY created_at DESC LIMIT 500`)
      : await db.execute({
          sql: `SELECT ${NODE_COLUMNS} FROM nodes WHERE owner_user_id = ? ORDER BY created_at DESC LIMIT 500`,
          args: [user.id],
        });
  return result.rows.map(mapNode);
}

export async function getNode(user: SessionUser, id: string): Promise<NodeItem | null> {
  if (!validNodeId(id)) return null;
  const db = await getDatabase();
  const result = await db.execute({ sql: `SELECT ${NODE_COLUMNS} FROM nodes WHERE id = ?`, args: [id] });
  if (result.rows.length !== 1) return null;
  const node = mapNode(result.rows[0]);
  if (user.role !== "admin" && node.owner_user_id !== user.id) return null;
  return node;
}

// Decrypts the node's current desired state for form prefill. Secrets are dropped on the server.
export async function getNodeConfig(nodeId: string): Promise<NodeConfig | null> {
  try {
    const db = await getDatabase();
    const result = await db.execute({
      sql: "SELECT revision, nonce, ciphertext FROM desired_states WHERE node_id = ?",
      args: [nodeId],
    });
    if (result.rows.length !== 1) return null;
    const row = result.rows[0];
    const revision = Number(row.revision);
    const desired = await decryptJson<Record<string, unknown>>(
      String(row.nonce),
      String(row.ciphertext),
      `node:${nodeId}:revision:${revision}`
    );
    const strings = (value: unknown) => (Array.isArray(value) ? value.map((v) => String(v)) : []);
    const sessions = Array.isArray(desired.sessions) ? desired.sessions : [];
    return {
      revision,
      asn: typeof desired.asn === "number" ? desired.asn : null,
      router_id: typeof desired.router_id === "string" ? desired.router_id : "",
      prefixes: strings(desired.prefixes),
      communities: strings(desired.communities),
      sessions: sessions
        .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
        .map((s) => ({
          name: String(s.name ?? ""),
          neighbor_ip: String(s.neighbor_ip ?? ""),
          neighbor_asn: typeof s.neighbor_asn === "number" ? s.neighbor_asn : null,
          multihop: typeof s.multihop === "number" ? s.multihop : 0,
          has_password: typeof s.password === "string" && s.password !== "",
          source_address: typeof s.source_address === "string" ? s.source_address : "",
          next_hop_self: s.next_hop_self === true,
          rr_client: s.rr_client === true,
        })),
    };
  } catch {
    return null;
  }
}

export async function listAuthorizedPrefixes(user: SessionUser, nodeId?: string): Promise<AuthorizedPrefix[]> {
  const db = await getDatabase();
  const isAdmin = user.role === "admin";
  const result = await db.execute({
    sql: `SELECT p.node_id, n.hostname, p.prefix, p.authorized_at
          FROM prefix_authorizations p JOIN nodes n ON n.id = p.node_id
          WHERE (? = 1 OR n.owner_user_id = ?) AND (? IS NULL OR p.node_id = ?)
          ORDER BY p.authorized_at DESC LIMIT 500`,
    args: [isAdmin ? 1 : 0, user.id, nodeId ?? null, nodeId ?? null],
  });
  return result.rows.map((r) => ({
    node_id: String(r.node_id),
    hostname: String(r.hostname),
    prefix: String(r.prefix),
    authorized_at: String(r.authorized_at),
  }));
}

export async function listPrefixRequests(
  user: SessionUser,
  options: { nodeId?: string; pendingOnly?: boolean } = {}
): Promise<PrefixRequest[]> {
  const db = await getDatabase();
  const isAdmin = user.role === "admin";
  const result = await db.execute({
    sql: `SELECT r.node_id, n.hostname, r.prefix, r.status, u.email AS requested_by_email, r.requested_at
          FROM prefix_authorization_requests r
          JOIN nodes n ON n.id = r.node_id
          LEFT JOIN users u ON u.id = r.requested_by_user_id
          WHERE (? = 1 OR n.owner_user_id = ?)
            AND (? IS NULL OR r.node_id = ?)
            AND (? = 0 OR r.status = 'pending')
          ORDER BY r.requested_at DESC LIMIT 200`,
    args: [isAdmin ? 1 : 0, user.id, options.nodeId ?? null, options.nodeId ?? null, options.pendingOnly ? 1 : 0],
  });
  return result.rows.map((r) => ({
    node_id: String(r.node_id),
    hostname: String(r.hostname),
    prefix: String(r.prefix),
    status: String(r.status),
    requested_by_email: r.requested_by_email ? String(r.requested_by_email) : null,
    requested_at: String(r.requested_at),
  }));
}

export async function countPendingRequests(): Promise<number> {
  try {
    const db = await getDatabase();
    const result = await db.execute("SELECT COUNT(*) AS total FROM prefix_authorization_requests WHERE status = 'pending'");
    return Number(result.rows[0]?.total ?? 0);
  } catch {
    return 0;
  }
}

export async function listUsers(): Promise<ManagedUser[]> {
  const db = await getDatabase();
  const result = await db.execute(
    "SELECT id, email, role, is_active, created_at FROM users ORDER BY created_at DESC LIMIT 200"
  );
  return result.rows.map((u) => ({
    id: String(u.id),
    email: String(u.email),
    role: u.role === "admin" ? "admin" : "user",
    is_active: Number(u.is_active) === 1,
    created_at: String(u.created_at),
  }));
}

// Lists monitored prefix states scoped to the signed-in user (or all nodes for admins).
export async function listPrefixMonitors(user: SessionUser): Promise<PrefixMonitorItem[]> {
  const db = await getDatabase();
  const isAdmin = user.role === "admin";
  const result = await db.execute({
    sql: `SELECT m.node_id, n.hostname, n.location, m.prefix, m.expected_asn, m.seen_asns_json,
                 m.rpki_status, m.irr_status, m.authorized, m.external_status, m.state,
                 m.reasons_json, m.checked_at
          FROM prefix_monitors m
          JOIN nodes n ON n.id = m.node_id
          WHERE (? = 1 OR n.owner_user_id = ?)
          ORDER BY CASE m.state WHEN 'crit' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END, m.prefix ASC
          LIMIT 500`,
    args: [isAdmin ? 1 : 0, user.id],
  });

  return result.rows.map((r) => {
    let seenAsns: number[] = [];
    let reasons: string[] = [];
    try {
      const parsed = JSON.parse(String(r.seen_asns_json ?? "[]"));
      if (Array.isArray(parsed)) seenAsns = parsed.map(Number);
    } catch {
      seenAsns = [];
    }
    try {
      const parsed = JSON.parse(String(r.reasons_json ?? "[]"));
      if (Array.isArray(parsed)) reasons = parsed.map(String);
    } catch {
      reasons = [];
    }
    const rpki = String(r.rpki_status ?? "unknown");
    const irr = String(r.irr_status ?? "unknown");
    const ext = String(r.external_status ?? "unknown");
    const st = String(r.state ?? "warn");
    return {
      node_id: String(r.node_id),
      hostname: String(r.hostname),
      location: String(r.location ?? ""),
      prefix: String(r.prefix),
      expected_asn: Number(r.expected_asn ?? 0),
      seen_asns: seenAsns,
      rpki_status: rpki === "valid" || rpki === "invalid" ? rpki : "unknown",
      irr_status: irr === "ok" || irr === "missing" ? irr : "unknown",
      authorized: Number(r.authorized ?? 0) === 1,
      external_status:
        ext === "match" || ext === "mismatch" || ext === "not_seen" ? ext : "unknown",
      state: st === "ok" || st === "crit" ? st : "warn",
      reasons,
      checked_at: r.checked_at ? String(r.checked_at) : null,
    };
  });
}

// Counts prefixes currently in "warn" or "crit" monitoring state for the Overview attention KPI.
export async function countAttentionMonitors(user: SessionUser): Promise<number> {
  try {
    const db = await getDatabase();
    const isAdmin = user.role === "admin";
    const result = await db.execute({
      sql: `SELECT COUNT(*) AS total
            FROM prefix_monitors m
            JOIN nodes n ON n.id = m.node_id
            WHERE (? = 1 OR n.owner_user_id = ?) AND m.state IN ('warn', 'crit')`,
      args: [isAdmin ? 1 : 0, user.id],
    });
    return Number(result.rows[0]?.total ?? 0);
  } catch {
    return 0;
  }
}
