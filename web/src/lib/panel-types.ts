// Shared, client-safe types for the panel UI.

export type SessionState = { name: string; code: string };

export type NodeItem = {
  id: string;
  owner_user_id: string | null;
  hostname: string;
  location: string;
  status: string;
  error_code: string | null;
  desired_revision: number;
  applied_revision: number;
  created_at: string;
  last_seen_at: string | null;
  agent_version: string;
  sessions: SessionState[];
};

export type AuthorizedPrefix = {
  node_id: string;
  hostname: string;
  prefix: string;
  authorized_at: string;
};

export type PrefixRequest = {
  node_id: string;
  hostname: string;
  prefix: string;
  status: string;
  requested_by_email: string | null;
  requested_at: string;
};

export type ManagedUser = {
  id: string;
  email: string;
  role: "admin" | "user";
  is_active: boolean;
  created_at: string;
};

// Current desired configuration of a node, without secrets (BGP passwords are never sent to the browser).
export type NodeConfig = {
  revision: number;
  asn: number | null;
  router_id: string;
  prefixes: string[];
  communities: string[];
  sessions: Array<{
    name: string;
    neighbor_ip: string;
    neighbor_asn: number | null;
    multihop: number;
    has_password: boolean;
    source_address: string;
    next_hop_self: boolean;
    rr_client: boolean;
  }>;
};

export type PanelUser = { id: string; email: string; role: "admin" | "user" };
export type RegistrationMode = "open" | "invite" | "disabled";

export type PrefixMonitorItem = {
  node_id: string;
  hostname: string;
  location: string;
  prefix: string;
  expected_asn: number;
  seen_asns: number[];
  rpki_status: "valid" | "invalid" | "unknown";
  irr_status: "ok" | "missing" | "unknown";
  authorized: boolean;
  external_status: "match" | "mismatch" | "not_seen" | "unknown";
  state: "ok" | "warn" | "crit";
  reasons: string[];
  checked_at: string | null;
};
