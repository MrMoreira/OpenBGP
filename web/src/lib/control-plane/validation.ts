export const SESSION_ROLES = [
  "upstream",
  "downstream",
  "peering",
  "route_server",
  "ibgp_mesh",
  "route_reflector",
] as const;

export type SessionRole = (typeof SESSION_ROLES)[number];

const SESSION_ROLE_SET = new Set<string>(SESSION_ROLES);
const PROVIDER_LABEL_RE = /^[\p{L}\p{N} ._\-/():&]+$/u;

export type DesiredInput = {
  revision?: number;
  asn: number;
  router_id: string;
  prefixes: string[];
  loopback_ips?: string[];
  manage_dummy_iface?: boolean;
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
    role?: SessionRole;
    provider?: string;
  }>;
};

const deniedIpv4Ranges = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const;

const deniedIpv6Ranges = [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["2001:db8::", 32],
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

// Parses a strict IPv6 address (with optional :: compression) into a 128-bit BigInt.
function parseIpv6(value: string): bigint | null {
  if (!value || !value.includes(":") || value.length > 39) return null;
  if (!/^[0-9a-fA-F:]+$/.test(value)) return null;

  const halves = value.split("::");
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const groups: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(token)) return null;
      groups.push(Number.parseInt(token, 16));
    }
    return groups;
  };

  let groups: number[];
  if (halves.length === 2) {
    const left = parseGroups(halves[0]);
    const right = parseGroups(halves[1]);
    if (!left || !right) return null;
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    const all = parseGroups(halves[0]);
    if (!all || all.length !== 8) return null;
    groups = all;
  }

  let address = 0n;
  for (const group of groups) {
    address = (address << 16n) | BigInt(group);
  }
  return address;
}

// Formats a 128-bit BigInt into canonical lowercase RFC 5952 compressed IPv6 text.
function formatIpv6(value: bigint): string {
  const groups: number[] = [];
  for (let i = 7; i >= 0; i -= 1) {
    groups.push(Number((value >> BigInt(i * 16)) & 0xffffn));
  }
  // Find longest run of zeroes (length >= 2).
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i += 1) {
    if (groups[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen += 1;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  if (bestLen < 2) {
    return groups.map((g) => g.toString(16)).join(":");
  }
  const left = groups.slice(0, bestStart).map((g) => g.toString(16)).join(":");
  const right = groups.slice(bestStart + bestLen).map((g) => g.toString(16)).join(":");
  return `${left}::${right}`;
}

function networkRangeIpv4(address: number, length: number): [number, number] {
  const mask = length === 0 ? 0 : (0xffffffff << (32 - length)) >>> 0;
  const start = (address & mask) >>> 0;
  const size = 2 ** (32 - length);
  return [start, start + size - 1];
}

function networkRangeIpv6(address: bigint, length: number): [bigint, bigint] {
  const allOnes = (1n << 128n) - 1n;
  const mask = length === 0 ? 0n : (allOnes << BigInt(128 - length)) & allOnes;
  const start = address & mask;
  const end = start | (~mask & allOnes);
  return [start, end];
}

function isDeniedIpv4Prefix(address: number, length: number): boolean {
  const [start, end] = networkRangeIpv4(address, length);
  return deniedIpv4Ranges.some(([range, bits]) => {
    const base = parseIpv4(range)!;
    const [rangeStart, rangeEnd] = networkRangeIpv4(base, bits);
    return start <= rangeEnd && rangeStart <= end;
  });
}

function isDeniedIpv6Prefix(address: bigint, length: number): boolean {
  const [start, end] = networkRangeIpv6(address, length);
  return deniedIpv6Ranges.some(([range, bits]) => {
    const base = parseIpv6(range)!;
    const [rangeStart, rangeEnd] = networkRangeIpv6(base, bits);
    return start <= rangeEnd && rangeStart <= end;
  });
}

function isValidUnicastPeerIp(value: string): "v4" | "v6" | null {
  const v4 = parseIpv4(value);
  if (v4 !== null) {
    if (v4 === 0 || v4 >= 0xe0000000) return null;
    return "v4";
  }
  const v6 = parseIpv6(value);
  if (v6 !== null) {
    // Reject unspecified (::), loopback (::1), and multicast (ff00::/8).
    if (v6 === 0n || v6 === 1n) return null;
    if ((v6 >> 120n) === 0xffn) return null;
    return "v6";
  }
  return null;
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
    if (extra.length || !lengthText) return null;

    if (addressText.includes(":")) {
      if (!/^(0|[1-9][0-9]{0,2})$/.test(lengthText)) return null;
      const length = Number(lengthText);
      if (length > 128) return null;
      const address = parseIpv6(addressText);
      if (address === null) return null;
      const [start] = networkRangeIpv6(address, length);
      if (address !== start || isDeniedIpv6Prefix(address, length)) return null;
      const canonical = `${formatIpv6(address)}/${length}`;
      if (prefixSet.has(canonical)) return null;
      prefixes.push(canonical);
      prefixSet.add(canonical);
    } else {
      if (!/^(0|[1-9]|[12][0-9]|3[0-2])$/.test(lengthText)) return null;
      const address = parseIpv4(addressText);
      if (address === null) return null;
      const length = Number(lengthText);
      const [start] = networkRangeIpv4(address, length);
      if (address !== start || isDeniedIpv4Prefix(address, length) || prefixSet.has(item)) return null;
      prefixes.push(item);
      prefixSet.add(item);
    }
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

// Parses a validated array of public unicast host CIDRs (/32 IPv4 or /128 IPv6).
export function parseLoopbackIps(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 64) return null;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") return null;
    const trimmed = item.trim();
    const [addressText, lengthText, ...extra] = trimmed.split("/");
    if (extra.length || !lengthText) return null;

    if (addressText.includes(":")) {
      if (lengthText !== "128") return null;
      const address = parseIpv6(addressText);
      if (address === null || isDeniedIpv6Prefix(address, 128)) return null;
      const canonical = `${formatIpv6(address)}/128`;
      if (seen.has(canonical)) return null;
      result.push(canonical);
      seen.add(canonical);
    } else {
      if (lengthText !== "32") return null;
      const address = parseIpv4(addressText);
      if (address === null || isDeniedIpv4Prefix(address, 32)) return null;
      const canonical = `${addressText}/32`;
      if (seen.has(canonical)) return null;
      result.push(canonical);
      seen.add(canonical);
    }
  }
  return result;
}

// Checks whether a single host CIDR (/32 IPv4 or /128 IPv6) falls inside at least one
// authorized prefix of the same address family.
export function isHostCidrWithinPrefixes(hostCidr: string, prefixes: string[]): boolean {
  const [hostAddrText, hostLenText, ...hostExtra] = hostCidr.trim().split("/");
  if (hostExtra.length || !hostLenText) return false;

  if (hostAddrText.includes(":")) {
    if (hostLenText !== "128") return false;
    const hostAddr = parseIpv6(hostAddrText);
    if (hostAddr === null || isDeniedIpv6Prefix(hostAddr, 128)) return false;
    return prefixes.some((prefix) => {
      const [pAddrText, pLenText, ...pExtra] = prefix.trim().split("/");
      if (pExtra.length || !pLenText || !pAddrText.includes(":")) return false;
      if (!/^(0|[1-9][0-9]{0,2})$/.test(pLenText)) return false;
      const pLen = Number(pLenText);
      if (pLen > 128) return false;
      const pAddr = parseIpv6(pAddrText);
      if (pAddr === null) return false;
      const [pStart, pEnd] = networkRangeIpv6(pAddr, pLen);
      return hostAddr >= pStart && hostAddr <= pEnd;
    });
  }

  if (hostLenText !== "32") return false;
  const hostAddr = parseIpv4(hostAddrText);
  if (hostAddr === null || isDeniedIpv4Prefix(hostAddr, 32)) return false;
  return prefixes.some((prefix) => {
    const [pAddrText, pLenText, ...pExtra] = prefix.trim().split("/");
    if (pExtra.length || !pLenText || pAddrText.includes(":")) return false;
    if (!/^(0|[1-9]|[12][0-9]|3[0-2])$/.test(pLenText)) return false;
    const pLen = Number(pLenText);
    const pAddr = parseIpv4(pAddrText);
    if (pAddr === null) return false;
    const [pStart, pEnd] = networkRangeIpv4(pAddr, pLen);
    return hostAddr >= pStart && hostAddr <= pEnd;
  });
}

export function parseDesired(value: unknown): DesiredInput | null {
  if (!record(value) || !onlyKeys(value, ["asn", "router_id", "prefixes", "loopback_ips", "manage_dummy_iface", "communities", "sessions"])) return null;
  if (!Number.isInteger(value.asn) || Number(value.asn) < 1 || Number(value.asn) > 4294967295) return null;
  if (typeof value.router_id !== "string" || parseIpv4(value.router_id) === null) return null;
  const prefixes = parsePrefixes(value.prefixes, true);
  if (!prefixes) return null;
  let loopbackIps: string[] = [];
  if (value.loopback_ips !== undefined) {
    const parsedLoopbacks = parseLoopbackIps(value.loopback_ips);
    if (!parsedLoopbacks) return null;
    loopbackIps = parsedLoopbacks;
  }
  const manageDummyIface = value.manage_dummy_iface ?? false;
  if (typeof manageDummyIface !== "boolean") return null;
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
        "role",
        "provider",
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
    const rawRole = valueSession.role ?? "";
    const rawProvider = valueSession.provider ?? "";

    const neighborFamily = typeof neighbor === "string" ? isValidUnicastPeerIp(neighbor) : null;
    if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name) || names.has(name)) return null;
    if (!neighborFamily) return null;
    if (!Number.isInteger(neighborAsn) || Number(neighborAsn) < 1 || Number(neighborAsn) > 4294967295) return null;
    if (!Number.isInteger(multihop) || Number(multihop) < 0 || Number(multihop) > 255) return null;
    if (typeof password !== "string" || password.length > 80 || /[^\x20-\x7e]|["\\]/.test(password)) return null;
    if (typeof sourceAddress !== "string") return null;
    let canonicalSource = "";
    if (sourceAddress !== "") {
      const sourceFamily = isValidUnicastPeerIp(sourceAddress);
      if (!sourceFamily || sourceFamily !== neighborFamily) return null;
      canonicalSource =
        sourceFamily === "v6" ? formatIpv6(parseIpv6(sourceAddress)!) : sourceAddress;
    }
    if (typeof nextHopSelf !== "boolean" || typeof rrClient !== "boolean") return null;
    // Route Reflector client ("rr client") is only valid on iBGP sessions (neighbor_asn == local asn).
    if (rrClient && Number(neighborAsn) !== localAsn) return null;

    let sessionRole: SessionRole | undefined;
    if (typeof rawRole !== "string") return null;
    const trimmedRole = rawRole.trim();
    if (trimmedRole !== "") {
      if (!SESSION_ROLE_SET.has(trimmedRole)) return null;
      sessionRole = trimmedRole as SessionRole;
    }

    let providerLabel: string | undefined;
    if (typeof rawProvider !== "string") return null;
    const trimmedProvider = rawProvider.trim();
    if (trimmedProvider !== "") {
      if (trimmedProvider.length > 48 || !PROVIDER_LABEL_RE.test(trimmedProvider)) return null;
      providerLabel = trimmedProvider;
    }

    const canonicalNeighbor =
      neighborFamily === "v6" ? formatIpv6(parseIpv6(neighbor as string)!) : (neighbor as string);

    sessions.push({
      name,
      neighbor_ip: canonicalNeighbor,
      neighbor_asn: Number(neighborAsn),
      multihop: Number(multihop),
      password,
      ...(canonicalSource ? { source_address: canonicalSource } : {}),
      ...(nextHopSelf ? { next_hop_self: true } : {}),
      ...(rrClient ? { rr_client: true } : {}),
      ...(sessionRole ? { role: sessionRole } : {}),
      ...(providerLabel ? { provider: providerLabel } : {}),
    });
    names.add(name);
  }

  return {
    asn: Number(value.asn),
    router_id: value.router_id,
    prefixes,
    ...(loopbackIps.length > 0 ? { loopback_ips: loopbackIps } : {}),
    ...(manageDummyIface ? { manage_dummy_iface: true } : {}),
    communities,
    sessions,
  };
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
