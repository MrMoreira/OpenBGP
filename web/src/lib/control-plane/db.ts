import { createClient } from "@libsql/client";

// Cached database client instance reused across warm requests/invocations.
let client: ReturnType<typeof createClient> | undefined;
// Ensures schema initialization runs once per process startup and retries on failure.
let schemaSetup: Promise<void> | undefined;

// Core schema tables for users, sessions, invites, nodes, desired states, and prefix rules.
const schema = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS user_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS invite_codes (
    code_hash TEXT PRIMARY KEY,
    created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    expires_at TEXT NOT NULL,
    used_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS enroll_tokens (
    token_hash TEXT PRIMARY KEY,
    owner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    hostname TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    secret_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT,
    desired_revision INTEGER NOT NULL DEFAULT 0,
    applied_revision INTEGER NOT NULL DEFAULT 0,
    reported_revision INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    error_code TEXT,
    status_json TEXT,
    status_at TEXT,
    agent_version TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS desired_states (
    node_id TEXT PRIMARY KEY REFERENCES nodes(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    nonce TEXT NOT NULL,
    ciphertext TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS prefix_authorizations (
    node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    prefix TEXT NOT NULL,
    authorized_at TEXT NOT NULL,
    PRIMARY KEY (node_id, prefix)
  )`,
  `CREATE TABLE IF NOT EXISTS prefix_authorization_requests (
    node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    prefix TEXT NOT NULL,
    requested_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    requested_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    reviewed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TEXT,
    PRIMARY KEY (node_id, prefix)
  )`,
  `CREATE TABLE IF NOT EXISTS traffic_hourly (
    node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    prefix TEXT NOT NULL,
    bucket_hour TEXT NOT NULL,
    in_mbps REAL NOT NULL DEFAULT 0,
    out_mbps REAL NOT NULL DEFAULT 0,
    requests INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (node_id, prefix, bucket_hour)
  )`,
  `CREATE TABLE IF NOT EXISTS traffic_flows (
    node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    prefix TEXT NOT NULL,
    dst_ip TEXT NOT NULL,
    src_ip TEXT NOT NULL,
    src_asn INTEGER NOT NULL DEFAULT 0,
    src_as_name TEXT NOT NULL DEFAULT '',
    src_cc TEXT NOT NULL DEFAULT '',
    requests INTEGER NOT NULL DEFAULT 0,
    bytes_mb REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (node_id, prefix, dst_ip, src_ip)
  )`,
  `CREATE TABLE IF NOT EXISTS prefix_monitors (
    node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    prefix TEXT NOT NULL,
    expected_asn INTEGER NOT NULL DEFAULT 0,
    seen_asns_json TEXT NOT NULL DEFAULT '[]',
    rpki_status TEXT NOT NULL DEFAULT 'unknown',
    irr_status TEXT NOT NULL DEFAULT 'unknown',
    authorized INTEGER NOT NULL DEFAULT 0,
    external_status TEXT NOT NULL DEFAULT 'unknown',
    state TEXT NOT NULL DEFAULT 'warn',
    reasons_json TEXT NOT NULL DEFAULT '[]',
    details_json TEXT NOT NULL DEFAULT '{}',
    checked_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (node_id, prefix)
  )`,
  `CREATE TABLE IF NOT EXISTS prefix_alerts (
    id TEXT PRIMARY KEY,
    node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    prefix TEXT NOT NULL,
    previous_state TEXT NOT NULL,
    new_state TEXT NOT NULL,
    reasons_json TEXT NOT NULL DEFAULT '[]',
    details_json TEXT NOT NULL DEFAULT '{}',
    notified_channels_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS alert_channels (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    nonce TEXT NOT NULL,
    ciphertext TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_enroll_tokens_expiration ON enroll_tokens(expires_at)`,
  `CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_nodes_owner ON nodes(owner_user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_prefix_requests_status ON prefix_authorization_requests(status)`,
  `CREATE INDEX IF NOT EXISTS idx_traffic_hourly_bucket ON traffic_hourly(bucket_hour)`,
  `CREATE INDEX IF NOT EXISTS idx_traffic_flows_node ON traffic_flows(node_id)`,
  `CREATE INDEX IF NOT EXISTS idx_prefix_monitors_state ON prefix_monitors(state)`,
  `CREATE INDEX IF NOT EXISTS idx_prefix_alerts_lookup ON prefix_alerts(node_id, prefix, created_at)`,
];

// Safely adds columns to existing tables when upgrading from an older local database.
const migrations = [
  `ALTER TABLE enroll_tokens ADD COLUMN owner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE`,
  `ALTER TABLE nodes ADD COLUMN owner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE`,
  `ALTER TABLE nodes ADD COLUMN location TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE nodes ADD COLUMN agent_version TEXT NOT NULL DEFAULT ''`,
];

// Initializes and returns the shared libSQL client with tables and default registration policy.
export async function getDatabase() {
  if (!client) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_UNAVAILABLE");
    const authToken = process.env.DATABASE_AUTH_TOKEN;
    client = createClient({ url, ...(authToken ? { authToken } : {}) });
  }

  if (!schemaSetup) {
    schemaSetup = (async () => {
      for (const statement of schema) {
        await client!.execute(statement);
      }
      // Run additive migrations and ignore "duplicate column" errors on already-updated DBs.
      for (const migration of migrations) {
        try {
          await client!.execute(migration);
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message.toLowerCase() : "";
          if (!message.includes("duplicate column")) throw error;
        }
      }
      // Default registration mode and monitoring/feature settings (never overwrite existing choices).
      const now = new Date().toISOString();
      const defaultSettings: Array<[string, string]> = [
        ["registration_mode", "invite"],
        ["monitor_interval_seconds", "300"],
        ["irr_sources", "RADB,RIPE,LACNIC,ARIN,APNIC,AFRINIC"],
        ["rpki_source_url", ""],
        ["traffic_enabled", "false"],
      ];
      for (const [key, value] of defaultSettings) {
        await client!.execute({
          sql: `INSERT INTO app_settings (key, value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO NOTHING`,
          args: [key, value, now],
        });
      }
    })().catch((error: unknown) => {
      schemaSetup = undefined;
      throw error;
    });
  }

  await schemaSetup;
  return client;
}
