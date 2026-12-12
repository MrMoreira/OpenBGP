// Prefix monitoring worker: evaluates RPKI, IRR, authorization, and external origin
// for all configured/authorized prefixes, persists current state, and alerts only on state changes.

import { newUuid } from "@/lib/control-plane/auth";
import { decryptJson } from "@/lib/control-plane/crypto";
import { getDatabase } from "@/lib/control-plane/db";
import {
  evaluatePrefixState,
  shouldEmitAlert,
  type ExternalStatus,
  type IrrStatus,
  type MonitorReasonCode,
  type MonitorState,
  type RpkiStatus,
} from "./decision";
import { checkExternalVisibility, checkIrr, checkRpki } from "./providers";
import { dispatchAlertToChannels } from "./alerts";

export type MonitoringSettings = {
  monitor_interval_seconds: number;
  irr_sources: string[];
  rpki_source_url: string;
  traffic_enabled: boolean;
};

// Reads monitoring and optional-feature settings from app_settings.
export async function getMonitoringSettings(): Promise<MonitoringSettings> {
  const db = await getDatabase();
  const res = await db.execute(
    `SELECT key, value FROM app_settings
     WHERE key IN ('monitor_interval_seconds', 'irr_sources', 'rpki_source_url', 'traffic_enabled')`
  );
  const map = new Map(res.rows.map((r) => [String(r.key), String(r.value)]));
  const intervalRaw = Number.parseInt(map.get("monitor_interval_seconds") ?? "300", 10);
  const interval = Number.isFinite(intervalRaw) ? Math.max(60, Math.min(86400, intervalRaw)) : 300;
  const irrRaw = map.get("irr_sources") ?? "RADB,RIPE,LACNIC,ARIN,APNIC,AFRINIC";
  const irrSources = irrRaw
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  return {
    monitor_interval_seconds: interval,
    irr_sources: irrSources,
    rpki_source_url: (map.get("rpki_source_url") ?? "").trim(),
    traffic_enabled: map.get("traffic_enabled") === "true",
  };
}

export type PrefixCheckCandidate = {
  nodeId: string;
  hostname: string;
  location: string;
  prefix: string;
  expectedAsn: number;
  authorized: boolean;
};

// Optional dependency injection for tests so checks can run deterministically offline.
export type CheckProviders = {
  checkRpki: typeof checkRpki;
  checkIrr: typeof checkIrr;
  checkExternalVisibility: typeof checkExternalVisibility;
  dispatchAlert?: typeof dispatchAlertToChannels;
};

const defaultProviders: CheckProviders = {
  checkRpki,
  checkIrr,
  checkExternalVisibility,
  dispatchAlert: dispatchAlertToChannels,
};

// Collects all (node, prefix) pairs from both desired_states and prefix_authorizations.
async function loadCandidates(filterNodeId?: string): Promise<PrefixCheckCandidate[]> {
  const db = await getDatabase();
  const nodesRes = filterNodeId
    ? await db.execute({
        sql: "SELECT id, hostname, location FROM nodes WHERE id = ?",
        args: [filterNodeId],
      })
    : await db.execute("SELECT id, hostname, location FROM nodes LIMIT 500");

  if (nodesRes.rows.length === 0) return [];

  const nodeMeta = new Map(
    nodesRes.rows.map((r) => [
      String(r.id),
      { hostname: String(r.hostname), location: String(r.location ?? "") },
    ])
  );

  const authRes = filterNodeId
    ? await db.execute({
        sql: "SELECT node_id, prefix FROM prefix_authorizations WHERE node_id = ?",
        args: [filterNodeId],
      })
    : await db.execute("SELECT node_id, prefix FROM prefix_authorizations LIMIT 2000");

  const authorizedSet = new Set(authRes.rows.map((r) => `${String(r.node_id)}|${String(r.prefix)}`));

  const desiredRes = filterNodeId
    ? await db.execute({
        sql: "SELECT node_id, revision, nonce, ciphertext FROM desired_states WHERE node_id = ?",
        args: [filterNodeId],
      })
    : await db.execute("SELECT node_id, revision, nonce, ciphertext FROM desired_states LIMIT 500");

  const asnByNode = new Map<string, number>();
  const desiredPrefixesByNode = new Map<string, string[]>();

  for (const row of desiredRes.rows) {
    const nodeId = String(row.node_id);
    const rev = Number(row.revision);
    try {
      const desired = await decryptJson<{ asn?: number; prefixes?: string[] }>(
        String(row.nonce),
        String(row.ciphertext),
        `node:${nodeId}:revision:${rev}`
      );
      if (typeof desired.asn === "number" && desired.asn > 0) {
        asnByNode.set(nodeId, desired.asn);
      }
      if (Array.isArray(desired.prefixes)) {
        desiredPrefixesByNode.set(
          nodeId,
          desired.prefixes.map((p) => String(p))
        );
      }
    } catch {
      // Skip undecryptable rows safely.
    }
  }

  const seenKeys = new Set<string>();
  const candidates: PrefixCheckCandidate[] = [];

  const addCandidate = (nodeId: string, prefix: string) => {
    const key = `${nodeId}|${prefix}`;
    if (seenKeys.has(key)) return;
    const meta = nodeMeta.get(nodeId);
    if (!meta) return;
    seenKeys.add(key);
    candidates.push({
      nodeId,
      hostname: meta.hostname,
      location: meta.location,
      prefix,
      expectedAsn: asnByNode.get(nodeId) ?? 0,
      authorized: authorizedSet.has(key),
    });
  };

  for (const [nodeId, prefixes] of desiredPrefixesByNode.entries()) {
    for (const prefix of prefixes) addCandidate(nodeId, prefix);
  }
  for (const row of authRes.rows) {
    addCandidate(String(row.node_id), String(row.prefix));
  }

  return candidates;
}

export type MonitoringRunSummary = {
  checked: number;
  alertsEmitted: number;
};

let running = false;

// Runs prefix monitoring checks for all nodes (or a single node) and updates libSQL.
export async function runPrefixMonitoring(options?: {
  nodeId?: string;
  providers?: CheckProviders;
}): Promise<MonitoringRunSummary> {
  const providers = options?.providers ?? defaultProviders;
  const settings = await getMonitoringSettings();
  const candidates = await loadCandidates(options?.nodeId);
  const db = await getDatabase();

  let alertsEmitted = 0;

  for (const item of candidates) {
    const [rpkiRes, irrRes, extRes] = await Promise.all([
      providers.checkRpki(item.prefix, item.expectedAsn, settings.rpki_source_url),
      providers.checkIrr(item.prefix, item.expectedAsn, settings.irr_sources),
      providers.checkExternalVisibility(item.prefix, item.expectedAsn),
    ]);

    const rpki: RpkiStatus = rpkiRes.status;
    const irr: IrrStatus = irrRes.status;
    const external: ExternalStatus = extRes.status;
    const seenAsns = extRes.seenAsns;

    const decision = evaluatePrefixState({
      prefix: item.prefix,
      expectedAsn: item.expectedAsn,
      rpki,
      irr,
      authorized: item.authorized,
      external,
      seenAsns,
    });

    const prevRow = await db.execute({
      sql: "SELECT state FROM prefix_monitors WHERE node_id = ? AND prefix = ?",
      args: [item.nodeId, item.prefix],
    });
    const previousState =
      prevRow.rows.length === 1 ? (String(prevRow.rows[0].state) as MonitorState) : null;

    const now = new Date().toISOString();
    const details = {
      rpki_source: rpkiRes.source,
      irr_sources_matched: irrRes.matchedSources,
      expected_asn: item.expectedAsn,
      seen_asns: seenAsns,
      authorized: item.authorized,
    };

    await db.execute({
      sql: `INSERT INTO prefix_monitors
              (node_id, prefix, expected_asn, seen_asns_json, rpki_status, irr_status,
               authorized, external_status, state, reasons_json, details_json, checked_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(node_id, prefix) DO UPDATE SET
              expected_asn = excluded.expected_asn,
              seen_asns_json = excluded.seen_asns_json,
              rpki_status = excluded.rpki_status,
              irr_status = excluded.irr_status,
              authorized = excluded.authorized,
              external_status = excluded.external_status,
              state = excluded.state,
              reasons_json = excluded.reasons_json,
              details_json = excluded.details_json,
              checked_at = excluded.checked_at,
              updated_at = excluded.updated_at`,
      args: [
        item.nodeId,
        item.prefix,
        item.expectedAsn,
        JSON.stringify(seenAsns),
        rpki,
        irr,
        item.authorized ? 1 : 0,
        external,
        decision.state,
        JSON.stringify(decision.reasons),
        JSON.stringify(details),
        now,
        now,
      ],
    });

    if (shouldEmitAlert(previousState, decision.state)) {
      const alertId = newUuid();
      const prevLabel = previousState ?? "none";
      const dispatch = providers.dispatchAlert ?? dispatchAlertToChannels;
      const notified = await dispatch({
        alertId,
        nodeId: item.nodeId,
        hostname: item.hostname,
        location: item.location,
        prefix: item.prefix,
        expectedAsn: item.expectedAsn,
        seenAsns,
        previousState: prevLabel,
        newState: decision.state,
        reasons: decision.reasons as MonitorReasonCode[],
        createdAt: now,
      });

      await db.execute({
        sql: `INSERT INTO prefix_alerts
                (id, node_id, prefix, previous_state, new_state, reasons_json, details_json, notified_channels_json, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          alertId,
          item.nodeId,
          item.prefix,
          prevLabel,
          decision.state,
          JSON.stringify(decision.reasons),
          JSON.stringify(details),
          JSON.stringify(notified),
          now,
        ],
      });
      alertsEmitted += 1;
    }
  }

  return { checked: candidates.length, alertsEmitted };
}

// Optional lightweight in-process scheduler for long-lived runtimes (Docker / Coolify / local).
// Serverless environments (Vercel / Cloudflare) simply call POST /api/v1/monitoring/check via cron.
let schedulerStarted = false;

export function ensureMonitoringScheduler(): void {
  if (schedulerStarted) return;
  if (process.env.VERCEL || process.env.CF_PAGES || process.env.NODE_ENV === "test") return;
  if (process.env.MONITOR_SCHEDULER === "false") return;
  schedulerStarted = true;

  const scheduleNext = async () => {
    let delayMs = 300_000;
    try {
      const settings = await getMonitoringSettings();
      delayMs = settings.monitor_interval_seconds * 1000;
      if (!running) {
        running = true;
        await runPrefixMonitoring().catch(() => undefined);
      }
    } catch {
      // Never crash the web server if a background check fails.
    } finally {
      running = false;
      const timer = setTimeout(scheduleNext, delayMs);
      if (typeof timer.unref === "function") timer.unref();
    }
  };

  // Start first periodic sweep 30s after server boot so startup stays instant.
  const initial = setTimeout(scheduleNext, 30_000);
  if (typeof initial.unref === "function") initial.unref();
}
