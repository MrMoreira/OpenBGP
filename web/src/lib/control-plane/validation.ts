export type DesiredInput = {
  revision?: number;
  asn: number;
  router_id: string;
  prefixes: string[];
  communities: string[];
  sessions: Array<{
    name: string;
    neighbor_ip: string;
    neighbor_asn: number;
    multihop?: number;
    password?: string;
    source_address?: string;
    next_hop_self?: boolean;
    rr_client?: boolean;
  }>;
};

const deniedRanges = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const;

function parseIpv4(value: string): number | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  let address = 0;
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    address = ((address << 8) | octet) >>> 0;
  }
  return address;
}

function networkRange(address: number, length: number): [number, number] {
  const mask = length === 0 ? 0 : (0xffffffff << (32 - length)) >>> 0;
  const start = (address & mask) >>> 0;
  const size = 2 ** (32 - length);
  return [start, start + size - 1];
}

function isDeniedPrefix(address: number, length: number): boolean {
  const [start, end] = networkRange(address, length);
  return deniedRanges.some(([range, bits]) => {
    const base = parseIpv4(range)!;
    const [rangeStart, rangeEnd] = networkRange(base, bits);
    return start <= rangeEnd && rangeStart <= end;
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function onlyKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function parsePrefixes(value: unknown, allowEmpty = false): string[] | null {
  if (!Array.isArray(value) || (!allowEmpty && value.length < 1) || value.length > 128) return null;
  const prefixes: string[] = [];
  const prefixSet = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") return null;
    const [addressText, lengthText, ...extra] = item.split("/");
    if (extra.length || !/^(0|[1-9]|[12][0-9]|3[0-2])$/.test(lengthText ?? "")) return null;
    const address = parseIpv4(addressText);
    if (address === null) return null;
    const length = Number(lengthText);
    const [start] = networkRange(address, length);
    if (address !== start || isDeniedPrefix(address, length) || prefixSet.has(item)) return null;
    prefixes.push(item);
    prefixSet.add(item);
  }
  return prefixes;
}

export function parseAuthorizedPrefixes(value: unknown): string[] | null {
  if (!record(value) || !onlyKeys(value, ["prefixes"])) return null;
  return parsePrefixes(value.prefixes);
}

// Validates and normalizes a standard BGP community ("ASN:VALUE" or "ASN,VALUE")
// into BIRD 2's comma-separated tuple form ("ASN,VALUE").
export function normalizeCommunity(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const match = /^(0|[1-9][0-9]{0,4})[,:](0|[1-9][0-9]{0,4})$/.exec(trimmed);
  if (!match) return null;
  const left = Number(match[1]);
  const right = Number(match[2]);
  if (left > 65535 || right > 65535) return null;
  return `${left},${right}`;
}

// Validates an IPv4 address string without CIDR length.
export function isValidIpv4(value: unknown): value is string {
  return typeof value === "string" && parseIpv4(value) !== null;
}

export function parseDesired(value: unknown): DesiredInput | null {
  if (!record(value) || !onlyKeys(value, ["asn", "router_id", "prefixes", "communities", "sessions"])) return null;
  if (!Number.isInteger(value.asn) || Number(value.asn) < 1 || Number(value.asn) > 4294967295) return null;
  if (typeof value.router_id !== "string" || parseIpv4(value.router_id) === null) return null;
  const prefixes = parsePrefixes(value.prefixes, true);
  if (!prefixes) return null;
  if (!Array.isArray(value.communities) || value.communities.length > 128) return null;
  if (!Array.isArray(value.sessions) || value.sessions.length < 1 || value.sessions.length > 64) return null;

  const communities: string[] = [];
  const communitySet = new Set<string>();
  for (const item of value.communities) {
    const normalized = normalizeCommunity(item);
    if (!normalized || communitySet.has(normalized)) return null;
    communities.push(normalized);
    communitySet.add(normalized);
  }

  const sessions: DesiredInput["sessions"] = [];
  const names = new Set<string>();
  const localAsn = Number(value.asn);
  for (const valueSession of value.sessions) {
    if (
      !record(valueSession) ||
      !onlyKeys(valueSession, [
        "name",
        "neighbor_ip",
        "neighbor_asn",
        "multihop",
        "password",
        "source_address",
        "next_hop_self",
        "rr_client",
      ])
    ) {
      return null;
    }
    const { name, neighbor_ip: neighbor, neighbor_asn: neighborAsn } = valueSession;
    const multihop = valueSession.multihop ?? 0;
    const password = valueSession.password ?? "";
    const sourceAddress = valueSession.source_address ?? "";
    const nextHopSelf = valueSession.next_hop_self ?? false;
    const rrClient = valueSession.rr_client ?? false;

    const neighborNumber = typeof neighbor === "string" ? parseIpv4(neighbor) : null;
    if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name) || names.has(name)) return null;
    if (neighborNumber === null || neighborNumber === 0 || neighborNumber >= 0xe0000000) return null;
    if (!Number.isInteger(neighborAsn) || Number(neighborAsn) < 1 || Number(neighborAsn) > 4294967295) return null;
    if (!Number.isInteger(multihop) || Number(multihop) < 0 || Number(multihop) > 255) return null;
    if (typeof password !== "string" || password.length > 80 || /[^\x20-\x7e]|["\\]/.test(password)) return null;
    if (typeof sourceAddress !== "string") return null;
    if (sourceAddress !== "") {
      const sourceNum = parseIpv4(sourceAddress);
      if (sourceNum === null || sourceNum === 0 || sourceNum >= 0xe0000000) return null;
    }
    if (typeof nextHopSelf !== "boolean" || typeof rrClient !== "boolean") return null;
    // Route Reflector client ("rr client") is only valid on iBGP sessions (neighbor_asn == local asn).
    if (rrClient && Number(neighborAsn) !== localAsn) return null;

    sessions.push({
      name,
      neighbor_ip: neighbor as string,
      neighbor_asn: Number(neighborAsn),
      multihop: Number(multihop),
      password,
      ...(sourceAddress ? { source_address: sourceAddress } : {}),
      ...(nextHopSelf ? { next_hop_self: true } : {}),
      ...(rrClient ? { rr_client: true } : {}),
    });
    names.add(name);
  }

  return { asn: Number(value.asn), router_id: value.router_id, prefixes, communities, sessions };
}

export function parseSessionStates(value: unknown): Array<{ name: string; code: string }> | null {
  if (!Array.isArray(value) || value.length > 64) return null;
  const result: Array<{ name: string; code: string }> = [];
  const names = new Set<string>();
  for (const item of value) {
    if (!record(item) || !onlyKeys(item, ["name", "code"])) return null;
    if (typeof item.name !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(item.name) || names.has(item.name)) return null;
    if (item.code !== "SESSION_ESTABLISHED" && item.code !== "SESSION_NOT_ESTABLISHED") return null;
    result.push({ name: item.name, code: item.code });
    names.add(item.name);
  }
  return result;
}
