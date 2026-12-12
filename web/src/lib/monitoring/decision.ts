// Pure decision engine for OpenBGP prefix monitoring (RPKI + IRR + authorization + external visibility).
// Never blocks or modifies BIRD routes — strictly observes and classifies state.

export type RpkiStatus = "valid" | "invalid" | "unknown";
export type IrrStatus = "ok" | "missing" | "unknown";
export type ExternalStatus = "match" | "mismatch" | "not_seen" | "unknown";
export type MonitorState = "ok" | "warn" | "crit";

export type RoaEntry = {
  prefix: string;
  maxLength: number;
  asn: number;
};

export type MonitorReasonCode =
  | "RPKI_INVALID"
  | "RPKI_UNKNOWN"
  | "IRR_MISSING"
  | "IRR_UNKNOWN"
  | "PREFIX_NOT_AUTHORIZED"
  | "ORIGIN_MISMATCH"
  | "NOT_SEEN_EXTERNALLY"
  | "EXTERNAL_UNKNOWN";

export type PrefixCheckInput = {
  prefix: string;
  expectedAsn: number;
  rpki: RpkiStatus;
  irr: IrrStatus;
  authorized: boolean;
  external: ExternalStatus;
  seenAsns: number[];
};

export type PrefixDecision = {
  state: MonitorState;
  reasons: MonitorReasonCode[];
};

// Parses an IPv4 address into a 32-bit BigInt.
function parseIpv4BigInt(ip: string): bigint | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8n) | BigInt(octet);
  }
  return value;
}

// Parses an IPv6 address (supporting :: compression) into a 128-bit BigInt.
function parseIpv6BigInt(ip: string): bigint | null {
  const normalized = ip.toLowerCase();
  const doubleColonParts = normalized.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseGroups = (segment: string): number[] | null => {
    if (segment === "") return [];
    const groups = segment.split(":");
    const out: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };

  let groups: number[];
  if (doubleColonParts.length === 2) {
    const left = parseGroups(doubleColonParts[0]);
    const right = parseGroups(doubleColonParts[1]);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array<number>(missing).fill(0), ...right];
  } else {
    const parsed = parseGroups(normalized);
    if (!parsed || parsed.length !== 8) return null;
    groups = parsed;
  }

  let value = 0n;
  for (const g of groups) {
    value = (value << 16n) | BigInt(g);
  }
  return value;
}

// Parses either an IPv4 or IPv6 CIDR into canonical masked network coordinates.
export function parseCidr(
  cidr: string
): { family: 4 | 6; network: bigint; length: number; bits: number } | null {
  const parts = cidr.trim().split("/");
  if (parts.length !== 2) return null;
  const [addrText, lenText] = parts;
  if (!/^(0|[1-9][0-9]{0,2})$/.test(lenText)) return null;
  const length = Number(lenText);

  if (addrText.includes(":")) {
    if (length < 0 || length > 128) return null;
    const addr = parseIpv6BigInt(addrText);
    if (addr === null) return null;
    const shift = BigInt(128 - length);
    const network = length === 0 ? 0n : (addr >> shift) << shift;
    return { family: 6, network, length, bits: 128 };
  }

  if (length < 0 || length > 32) return null;
  const addr = parseIpv4BigInt(addrText);
  if (addr === null) return null;
  const shift = BigInt(32 - length);
  const network = length === 0 ? 0n : (addr >> shift) << shift;
  return { family: 4, network, length, bits: 32 };
}

// Returns true when `parent` covers `child` (same address family, parent.length <= child.length).
export function cidrCovers(parentCidr: string, childCidr: string): boolean {
  const parent = parseCidr(parentCidr);
  const child = parseCidr(childCidr);
  if (!parent || !child || parent.family !== child.family) return false;
  if (parent.length > child.length) return false;
  const shift = BigInt(parent.bits - parent.length);
  const childMasked = parent.length === 0 ? 0n : (child.network >> shift) << shift;
  return childMasked === parent.network;
}

// Evaluates RFC 6811 RPKI Route Origin Validation against a list of ROAs (e.g. from Routinator/StayRTR).
// - If any covering ROA matches origin ASN AND prefix length <= maxLength -> "valid"
// - Else if at least one covering ROA exists (wrong ASN or more-specific > maxLength) -> "invalid"
// - Else (no covering ROA) -> "unknown"
export function evaluateRoas(prefix: string, expectedAsn: number, roas: RoaEntry[]): RpkiStatus {
  const target = parseCidr(prefix);
  if (!target || expectedAsn <= 0) return "unknown";

  let hasCoveringRoa = false;
  for (const roa of roas) {
    if (!cidrCovers(roa.prefix, prefix)) continue;
    hasCoveringRoa = true;
    if (roa.asn === expectedAsn && target.length <= roa.maxLength) {
      return "valid";
    }
  }
  return hasCoveringRoa ? "invalid" : "unknown";
}

// Classifies external BGP visibility given the expected ASN and the list of ASNs observed on the internet.
export function classifyExternalOrigin(
  expectedAsn: number,
  seenAsns: number[] | null
): ExternalStatus {
  if (seenAsns === null) return "unknown";
  const unique = Array.from(new Set(seenAsns.filter((a) => Number.isInteger(a) && a > 0)));
  if (unique.length === 0) return "not_seen";
  if (unique.some((asn) => asn !== expectedAsn)) return "mismatch";
  return "match";
}

// Computes the final monitoring state (ok / warn / crit) and structured reason codes.
// Rules:
// - crit: RPKI invalid OR external origin mismatch (possible hijack / misconfiguration)
// - warn: RPKI unknown OR IRR missing/unknown OR not authorized OR not seen externally / external unknown
// - ok:   RPKI valid AND IRR ok AND authorized AND external origin matches expected
export function evaluatePrefixState(input: PrefixCheckInput): PrefixDecision {
  const reasons: MonitorReasonCode[] = [];
  let isCrit = false;
  let isWarn = false;

  if (input.rpki === "invalid") {
    isCrit = true;
    reasons.push("RPKI_INVALID");
  } else if (input.rpki === "unknown") {
    isWarn = true;
    reasons.push("RPKI_UNKNOWN");
  }

  if (input.external === "mismatch") {
    isCrit = true;
    reasons.push("ORIGIN_MISMATCH");
  } else if (input.external === "not_seen") {
    isWarn = true;
    reasons.push("NOT_SEEN_EXTERNALLY");
  } else if (input.external === "unknown") {
    isWarn = true;
    reasons.push("EXTERNAL_UNKNOWN");
  }

  if (input.irr === "missing") {
    isWarn = true;
    reasons.push("IRR_MISSING");
  } else if (input.irr === "unknown") {
    isWarn = true;
    reasons.push("IRR_UNKNOWN");
  }

  if (!input.authorized) {
    isWarn = true;
    reasons.push("PREFIX_NOT_AUTHORIZED");
  }

  const state: MonitorState = isCrit ? "crit" : isWarn ? "warn" : "ok";
  return { state, reasons };
}

// Determines whether a transition should emit a new alert.
// Alerts fire ONLY on actual state changes (and never repeat while state stays identical).
export function shouldEmitAlert(
  previousState: MonitorState | null,
  nextState: MonitorState
): boolean {
  if (previousState === null) {
    // Emit an initial alert only if the first observation is already degraded (warn/crit).
    return nextState !== "ok";
  }
  return previousState !== nextState;
}
