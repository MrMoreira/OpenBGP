// External lookup providers for prefix monitoring (RPKI, IRR, and external BGP visibility).
// Every external call uses an in-memory TTL cache and strict timeout; any network failure
// or timeout resolves to "unknown" so transient API errors never raise critical alerts.

import {
  classifyExternalOrigin,
  evaluateRoas,
  type ExternalStatus,
  type IrrStatus,
  type RoaEntry,
  type RpkiStatus,
} from "./decision";

const RIPESTAT_HOST = "stat.ripe.net";
const DEFAULT_TIMEOUT_MS = 6000;
const CACHE_TTL_MS = 4 * 60 * 1000; // 4 minutes to stay gentle on public APIs

type CacheEntry<T> = { value: T; expiresAt: number };
const cache = new Map<string, CacheEntry<unknown>>();

function getCached<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  return hit.value as T;
}

function setCached<T>(key: string, value: T, ttlMs = CACHE_TTL_MS): void {
  // Keep cache bounded in long-lived Node processes.
  if (cache.size > 2000) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

// Fetches JSON with a strict AbortController timeout. Returns null on any error.
async function fetchJsonWithTimeout(url: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json", "User-Agent": "OpenBGP-Monitor/1.0" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export type RpkiCheckResult = {
  status: RpkiStatus;
  source: string;
};

// Queries either a configured Routinator/StayRTR JSON endpoint or RIPEstat RPKI Validation.
export async function checkRpki(
  prefix: string,
  expectedAsn: number,
  rpkiSourceUrl: string
): Promise<RpkiCheckResult> {
  if (expectedAsn <= 0) return { status: "unknown", source: "none" };
  const customUrl = rpkiSourceUrl.trim();
  const cacheKey = `rpki:${customUrl || "ripestat"}:${prefix}:${expectedAsn}`;
  const cached = getCached<RpkiCheckResult>(cacheKey);
  if (cached) return cached;

  // Option A: Custom Routinator / StayRTR JSON endpoint (e.g. http://routinator:8323/json)
  if (customUrl) {
    const roasCacheKey = `roas:${customUrl}`;
    let roas = getCached<RoaEntry[]>(roasCacheKey);
    if (!roas) {
      const payload = (await fetchJsonWithTimeout(customUrl, 10000)) as {
        roas?: Array<{ asn?: string | number; prefix?: string; maxLength?: number }>;
      } | null;
      if (!payload || !Array.isArray(payload.roas)) {
        return { status: "unknown", source: "rtr-json" };
      }
      roas = payload.roas
        .map((item) => {
          const asnRaw = typeof item.asn === "string" ? item.asn.replace(/^AS/i, "") : String(item.asn ?? "");
          const asnNum = Number(asnRaw);
          return {
            prefix: String(item.prefix ?? ""),
            maxLength: Number(item.maxLength ?? 0),
            asn: Number.isInteger(asnNum) ? asnNum : 0,
          };
        })
        .filter((r) => r.prefix !== "" && r.asn > 0);
      setCached(roasCacheKey, roas, CACHE_TTL_MS);
    }
    const result: RpkiCheckResult = {
      status: evaluateRoas(prefix, expectedAsn, roas),
      source: "rtr-json",
    };
    setCached(cacheKey, result);
    return result;
  }

  // Option B: Zero-config RIPEstat RPKI validation API
  const url = `https://${RIPESTAT_HOST}/data/rpki-validation/data.json?resource=${encodeURIComponent(
    String(expectedAsn)
  )}&prefix=${encodeURIComponent(prefix)}`;
  const payload = (await fetchJsonWithTimeout(url)) as {
    data?: { status?: string };
  } | null;
  const rawStatus = payload?.data?.status?.toLowerCase();
  let status: RpkiStatus = "unknown";
  if (rawStatus === "valid") status = "valid";
  else if (rawStatus === "invalid" || rawStatus === "invalid_asn" || rawStatus === "invalid_length") {
    status = "invalid";
  } else if (rawStatus === "unknown") {
    status = "unknown";
  }

  const result: RpkiCheckResult = { status, source: "ripestat" };
  // Only cache successful responses so transient errors retry on next cycle.
  if (payload?.data?.status) setCached(cacheKey, result);
  return result;
}

export type IrrCheckResult = {
  status: IrrStatus;
  matchedSources: string[];
};

// Queries IRR route / route6 objects via RIPEstat Whois and checks against configured IRR sources.
export async function checkIrr(
  prefix: string,
  expectedAsn: number,
  configuredSources: string[]
): Promise<IrrCheckResult> {
  if (expectedAsn <= 0) return { status: "unknown", matchedSources: [] };
  const allowedSources = new Set(
    configuredSources.map((s) => s.trim().toUpperCase()).filter(Boolean)
  );
  const sourceKey = Array.from(allowedSources).sort().join(",");
  const cacheKey = `irr:${sourceKey}:${prefix}:${expectedAsn}`;
  const cached = getCached<IrrCheckResult>(cacheKey);
  if (cached) return cached;

  const url = `https://${RIPESTAT_HOST}/data/whois/data.json?resource=${encodeURIComponent(prefix)}`;
  const payload = (await fetchJsonWithTimeout(url)) as {
    data?: {
      irr_records?: Array<Array<{ key?: string; value?: string }>>;
    };
  } | null;

  if (!payload || !payload.data) {
    return { status: "unknown", matchedSources: [] };
  }

  const records = Array.isArray(payload.data.irr_records) ? payload.data.irr_records : [];
  const expectedOrigin = `AS${expectedAsn}`;
  const matchedSources = new Set<string>();

  for (const record of records) {
    if (!Array.isArray(record)) continue;
    let routeVal = "";
    let originVal = "";
    let sourceVal = "";
    for (const field of record) {
      const k = String(field.key ?? "").toLowerCase();
      const v = String(field.value ?? "").trim();
      if (k === "route" || k === "route6") routeVal = v.toLowerCase();
      else if (k === "origin") originVal = v.toUpperCase();
      else if (k === "source") sourceVal = v.toUpperCase();
    }
    if (routeVal === prefix.trim().toLowerCase() && originVal === expectedOrigin) {
      if (allowedSources.size === 0 || !sourceVal || allowedSources.has(sourceVal)) {
        matchedSources.add(sourceVal || "IRR");
      }
    }
  }

  const result: IrrCheckResult = {
    status: matchedSources.size > 0 ? "ok" : "missing",
    matchedSources: Array.from(matchedSources),
  };
  setCached(cacheKey, result);
  return result;
}

export type ExternalCheckResult = {
  status: ExternalStatus;
  seenAsns: number[];
};

// Queries RIPEstat prefix-overview to inspect which origin ASNs are currently visible on the internet.
export async function checkExternalVisibility(
  prefix: string,
  expectedAsn: number
): Promise<ExternalCheckResult> {
  const cacheKey = `ext:${prefix}:${expectedAsn}`;
  const cached = getCached<ExternalCheckResult>(cacheKey);
  if (cached) return cached;

  const url = `https://${RIPESTAT_HOST}/data/prefix-overview/data.json?resource=${encodeURIComponent(
    prefix
  )}`;
  const payload = (await fetchJsonWithTimeout(url)) as {
    data?: {
      announced?: boolean;
      asns?: Array<{ asn?: number | string }>;
    };
  } | null;

  if (!payload || !payload.data) {
    return { status: "unknown", seenAsns: [] };
  }

  const asnsRaw = Array.isArray(payload.data.asns) ? payload.data.asns : [];
  const seenAsns = Array.from(
    new Set(
      asnsRaw
        .map((entry) => Number(entry.asn))
        .filter((n) => Number.isInteger(n) && n > 0)
    )
  );

  const status = classifyExternalOrigin(expectedAsn, seenAsns);
  const result: ExternalCheckResult = { status, seenAsns };
  setCached(cacheKey, result);
  return result;
}
