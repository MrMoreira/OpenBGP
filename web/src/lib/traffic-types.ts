// Shared client-safe types for the OpenBGP Traffic / Analytics view.

export type TrafficNodeStatus = "online" | "warn" | "offline";
export type TrafficRpkiStatus = "valid" | "invalid" | "unknown";

export type TrafficNode = {
  id: string;
  hostname: string;
  location: string;
  status: TrafficNodeStatus;
  up: number;
  total: number;
  ip: string;
};

export type TrafficPrefix = {
  cidr: string;
  nodeId: string;
  nodeLabel: string;
  rpki: TrafficRpkiStatus;
  origin: string;
  inMbps: number[];
  outMbps: number[];
  reqHourly: number[];
};

export type TrafficFlow = {
  prefix: string;
  dst: string;
  srcIp: string;
  asn: number;
  asName: string;
  cc: string;
  req: number;
  bytes: number; // Volume in MB
};

export type TrafficPayload = {
  hasRealData: boolean;
  nodes: TrafficNode[];
  prefixes: TrafficPrefix[];
  flows: TrafficFlow[];
};

// Deterministic pseudo-random generator used only for the built-in sample preview dataset.
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Builds a deterministic 24-hour preview dataset shown before any VPS agent reports metrics.
export function buildSampleTrafficData(): TrafficPayload {
  const rnd = mulberry32(20261211);

  const nodes: TrafficNode[] = [
    { id: "gru-01", hostname: "gru-01", location: "São Paulo (BR)", status: "online", up: 2, total: 2, ip: "203.0.113.11" },
    { id: "gru-02", hostname: "gru-02", location: "São Paulo (BR)", status: "online", up: 2, total: 2, ip: "203.0.113.12" },
    { id: "ams-01", hostname: "ams-01", location: "Amsterdã (NL)", status: "online", up: 2, total: 2, ip: "192.0.2.21" },
    { id: "ash-01", hostname: "ash-01", location: "Ashburn (US)", status: "warn", up: 1, total: 2, ip: "198.51.100.31" },
    { id: "mia-01", hostname: "mia-01", location: "Miami (US)", status: "online", up: 2, total: 2, ip: "198.51.100.41" },
  ];

  const prefixSpecs: Array<{
    cidr: string;
    node: string;
    w: number;
    rpki: TrafficRpkiStatus;
    v6: boolean;
  }> = [
    { cidr: "198.51.100.0/24", node: "gru-01", w: 1.0, rpki: "valid", v6: false },
    { cidr: "203.0.113.0/24", node: "gru-02", w: 0.7, rpki: "valid", v6: false },
    { cidr: "192.0.2.0/24", node: "ams-01", w: 0.55, rpki: "valid", v6: false },
    { cidr: "2001:db8:10::/48", node: "ash-01", w: 0.35, rpki: "unknown", v6: true },
    { cidr: "2001:db8:20::/48", node: "gru-01", w: 0.4, rpki: "valid", v6: true },
    { cidr: "2001:db8:30::/48", node: "mia-01", w: 0.25, rpki: "valid", v6: true },
  ];

  const pool = (
    [
      [28573, "Claro S.A.", "BR", 14],
      [18881, "Telefônica Brasil", "BR", 12],
      [7738, "Telemar (Oi)", "BR", 6],
      [16509, "Amazon AWS", "US", 11],
      [15169, "Google LLC", "US", 10],
      [13335, "Cloudflare", "US", 8],
      [14061, "DigitalOcean", "US", 6],
      [8075, "Microsoft", "US", 5],
      [6939, "Hurricane Electric", "US", 4],
      [3356, "Lumen", "US", 3],
      [3320, "Deutsche Telekom", "DE", 3],
      [4837, "China Unicom", "CN", 2.5],
      [1299, "Arelion", "SE", 2],
    ] as const
  ).map(([asn, name, cc, w], i) => ({
    asn,
    name,
    cc,
    w,
    v4: [0, 1, 2].map(
      () => `198.18.${i * 7 + Math.floor(rnd() * 6)}.${1 + Math.floor(rnd() * 250)}`
    ),
    v6: [0, 1].map(
      () => `2001:db8:f${i.toString(16)}::${(1 + Math.floor(rnd() * 4000)).toString(16)}`
    ),
  }));

  const hosts = [10, 25, 53, 80, 110, 200];
  const prefixes: TrafficPrefix[] = [];
  const flows: TrafficFlow[] = [];

  for (const p of prefixSpecs) {
    const curve = (h: number) => 0.65 + 0.35 * Math.cos(((h - 21) / 24) * 2 * Math.PI);
    const outMbps: number[] = [];
    const inMbps: number[] = [];
    const reqHourly: number[] = [];

    for (let h = 0; h < 24; h++) {
      const noise = 0.92 + rnd() * 0.16;
      outMbps.push(Number((430 * p.w * curve(h) * noise).toFixed(1)));
      inMbps.push(Number((430 * p.w * curve(h) * 0.22 * (0.9 + rnd() * 0.2)).toFixed(1)));
      reqHourly.push(Math.round(9000 * p.w * curve(h) * noise));
    }

    prefixes.push({
      cidr: p.cidr,
      nodeId: p.node,
      nodeLabel: p.node,
      rpki: p.rpki,
      origin: "AS64512",
      inMbps,
      outMbps,
      reqHourly,
    });

    const totalReq = reqHourly.reduce((a, b) => a + b, 0);
    const totalMB = (outMbps.reduce((a, b) => a + b, 0) + inMbps.reduce((a, b) => a + b, 0)) * 450;

    const rows: Array<{ dst: string; s: (typeof pool)[number]; ip: string; w: number }> = [];
    hosts.forEach((hn, hi) => {
      const dst = p.v6
        ? p.cidr.replace("::/48", `::${hn.toString(16)}`)
        : p.cidr.replace(".0/24", `.${hn}`);
      const wd = 1 / Math.pow(hi + 1, 1.1);
      const pick = [...pool].sort(() => rnd() - 0.5).slice(0, 8);
      pick.forEach((s) => {
        const ips = p.v6 ? s.v6 : s.v4;
        rows.push({
          dst,
          s,
          ip: ips[Math.floor(rnd() * ips.length)],
          w: wd * s.w * (0.6 + rnd() * 0.8),
        });
      });
    });

    const totalWeight = rows.reduce((a, r) => a + r.w, 0) || 1;
    rows.forEach((r) => {
      flows.push({
        prefix: p.cidr,
        dst: r.dst,
        srcIp: r.ip,
        asn: r.s.asn,
        asName: r.s.name,
        cc: r.s.cc,
        req: Math.round((totalReq * r.w) / totalWeight),
        bytes: (totalMB * r.w) / totalWeight,
      });
    });
  }

  return { hasRealData: false, nodes, prefixes, flows };
}
