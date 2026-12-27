"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { isOnline, shortLocation } from "@/lib/format";
import type { NodeItem } from "@/lib/panel-types";

export type IpFamily = "v4" | "v6";

/** A prefix pill in the left column and the node IDs that announce it. */
export type TopologyPrefix = {
  prefix: string;
  nodeIds: string[];
  family?: IpFamily;
};

/** A single BGP session edge between a VPS node and an upstream peer. */
export type TopologyPeer = {
  key: string;
  name: string;
  subtitle?: string;
  nodeId: string;
  state: "established" | "down" | "pending";
  family?: IpFamily;
  roleLabel?: string;
  provider?: string;
  /** Optional relative traffic share (0..1) used to scale wire width and flow speed. */
  trafficShare?: number;
};

/** Internal representation of a deduplicated upstream card in the right column. */
type GroupedPeer = {
  key: string;
  title: string;
  subtitle?: string;
  families: IpFamily[];
  state: "established" | "down" | "pending";
  links: Array<{
    key: string;
    nodeId: string;
    state: "established" | "down" | "pending";
    trafficShare: number;
  }>;
  establishedCount: number;
};

type Props = {
  nodes: NodeItem[];
  prefixes?: TopologyPrefix[];
  peers?: TopologyPeer[];
  communities?: string[];
  nodeAsns?: Record<string, number | null>;
  title?: string;
  subtitle?: string;
  interactive?: boolean;
};

type Positioned = { x: number; y: number; h: number };

const SVG_W = 992;
const COL_W = 264;
const PREFIX_X = 8;
const NODE_X = 364;
const PEER_X = 720;
const TOP_PAD = 42;
const BOTTOM_PAD = 24;
const ITEM_GAP = 14;
const PREFIX_H = 44;
const NODE_H = 64;
const PEER_H = 54;

/** Truncates long text with an ellipsis so SVG labels never overflow their card. */
function trunc(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Detects whether a CIDR or IP string is IPv4 or IPv6. */
function detectFamily(value: string | undefined): IpFamily | undefined {
  if (!value) return undefined;
  if (value.includes(":")) return "v6";
  if (/\d+\.\d+\.\d+\.\d+/.test(value)) return "v4";
  return undefined;
}

/** Strips the paired Dual-Stack "_v6" suffix so "upstream1" and "upstream1_v6" share one key. */
function stripV6Suffix(name: string): string {
  return name.endsWith("_v6") && name.length > 3 ? name.slice(0, -3) : name;
}

/** Extracts an ASN token like "AS64515" from a peer subtitle when present. */
function extractAsn(subtitle: string | undefined): string | undefined {
  const match = subtitle?.match(/\bAS\d+\b/i);
  return match ? match[0].toUpperCase() : undefined;
}

/** Picks the card-level status color from its merged BGP session states. */
function combineStates(states: Array<"established" | "down" | "pending">): "established" | "down" | "pending" {
  if (states.some((s) => s === "down")) return "down";
  if (states.length > 0 && states.every((s) => s === "established")) return "established";
  return "pending";
}

/**
 * Deduplicates upstream peers into clean cards:
 * 1. Dual-Stack pairs (<base> + <base>_v6) collapse into one card showing both v4 and v6 badges.
 * 2. Multiple nodes sharing the same provider label or ASN merge into one shared card so wires
 *    from every connected VPS node converge smoothly into it.
 */
function groupPeers(peers: TopologyPeer[]): GroupedPeer[] {
  const buckets = new Map<
    string,
    {
      title: string;
      asn?: string;
      roleLabel?: string;
      subtitles: string[];
      families: Set<IpFamily>;
      links: GroupedPeer["links"];
    }
  >();

  for (const peer of peers) {
    const baseName = stripV6Suffix(peer.name);
    const asn = extractAsn(peer.subtitle);
    const providerKey = peer.provider?.trim().toLowerCase();
    // Prefer provider name, then ASN, then node-scoped base session name as the merge key.
    const groupKey = providerKey
      ? `provider:${providerKey}`
      : asn
        ? `asn:${asn}`
        : `session:${peer.nodeId}:${baseName.toLowerCase()}`;

    const fam = peer.family ?? detectFamily(peer.subtitle) ?? (peer.name.endsWith("_v6") ? "v6" : undefined);
    const existing = buckets.get(groupKey);
    const link = {
      key: peer.key,
      nodeId: peer.nodeId,
      state: peer.state,
      trafficShare: Math.min(1, Math.max(0, peer.trafficShare ?? 0.35)),
    };

    if (!existing) {
      buckets.set(groupKey, {
        title: peer.provider?.trim() || baseName,
        asn,
        roleLabel: peer.roleLabel,
        subtitles: peer.subtitle ? [peer.subtitle] : [],
        families: fam ? new Set([fam]) : new Set(),
        links: [link],
      });
      continue;
    }

    if (fam) existing.families.add(fam);
    if (!existing.roleLabel && peer.roleLabel) existing.roleLabel = peer.roleLabel;
    if (!existing.asn && asn) existing.asn = asn;
    if (peer.subtitle && !existing.subtitles.includes(peer.subtitle)) {
      existing.subtitles.push(peer.subtitle);
    }
    existing.links.push(link);
  }

  return Array.from(buckets.entries()).map(([key, bucket]) => {
    // Sort family badges consistently as ["v4", "v6"].
    const families: IpFamily[] = [];
    if (bucket.families.has("v4")) families.push("v4");
    if (bucket.families.has("v6")) families.push("v6");

    const subtitleParts: string[] = [];
    if (bucket.roleLabel) subtitleParts.push(bucket.roleLabel);
    if (bucket.asn) subtitleParts.push(bucket.asn);
    else if (bucket.subtitles.length === 1) subtitleParts.push(bucket.subtitles[0]);

    const establishedCount = bucket.links.filter((l) => l.state === "established").length;
    return {
      key,
      title: bucket.title,
      subtitle: subtitleParts.join(" · ") || undefined,
      families,
      state: combineStates(bucket.links.map((l) => l.state)),
      links: bucket.links,
      establishedCount,
    };
  });
}

/** Vertically centers a column of equal-height cards inside the SVG viewBox. */
function layoutColumn(count: number, itemH: number, totalH: number): Positioned[] {
  if (count === 0) return [];
  const used = count * itemH + (count - 1) * ITEM_GAP;
  const startY = Math.max(TOP_PAD, (totalH - used + TOP_PAD - BOTTOM_PAD) / 2);
  return Array.from({ length: count }, (_, i) => ({
    x: 0,
    y: startY + i * (itemH + ITEM_GAP),
    h: itemH,
  }));
}

/** Builds a smooth horizontal cubic bezier curve between two connection points. */
function curvePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(48, (x2 - x1) * 0.52);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

/** Maps a BGP session state to the theme's semantic CSS color variable. */
function stateColor(state: "established" | "down" | "pending"): string {
  if (state === "established") return "var(--ok)";
  if (state === "down") return "var(--bad)";
  return "var(--warn)";
}

/**
 * SVG route & egress topology diagram:
 * Announced Prefixes -> VPS Nodes (location + ASN) -> Upstream Gateways.
 * Deduplicates Dual-Stack pairs and shared upstream providers/ASNs automatically.
 */
export default function RouteTopologyMap({
  nodes,
  prefixes = [],
  peers,
  communities = [],
  nodeAsns = {},
  title,
  subtitle,
  interactive = false,
}: Props) {
  const router = useRouter();
  const t = useTranslations("topology");
  const tDash = useTranslations("dashboard");

  // Derive peers from live reported node sessions when detailed desired sessions are not provided.
  const derivedPeers: TopologyPeer[] =
    peers ??
    nodes.flatMap((node) =>
      node.sessions.map((s) => ({
        key: `${node.id}:${s.name}`,
        name: s.name,
        subtitle: shortLocation(node.location) || undefined,
        nodeId: node.id,
        state: s.code === "SESSION_ESTABLISHED" ? "established" : "down",
      }))
    );

  // Merge Dual-Stack pairs and shared providers/ASNs into single clean upstream cards.
  const groupedPeers = groupPeers(derivedPeers);

  // Track which nodes have at least one established upstream session for prefix flow animation.
  const nodeHasEstablished = new Set<string>();
  for (const peer of derivedPeers) {
    if (peer.state === "established") {
      nodeHasEstablished.add(peer.nodeId);
    }
  }

  // Count how many nodes share each ASN to highlight Anycast groups.
  const asnCounts = new Map<number, number>();
  for (const node of nodes) {
    const asn = nodeAsns[node.id];
    if (asn && asn > 0) {
      asnCounts.set(asn, (asnCounts.get(asn) ?? 0) + 1);
    }
  }

  const maxColH = Math.max(
    prefixes.length * (PREFIX_H + ITEM_GAP) - ITEM_GAP,
    nodes.length * (NODE_H + ITEM_GAP) - ITEM_GAP,
    groupedPeers.length * (PEER_H + ITEM_GAP) - ITEM_GAP,
    110
  );
  const svgH = Math.max(180, TOP_PAD + maxColH + BOTTOM_PAD);

  const prefixPos = layoutColumn(prefixes.length, PREFIX_H, svgH);
  const nodePos = layoutColumn(nodes.length, NODE_H, svgH);
  const peerPos = layoutColumn(groupedPeers.length, PEER_H, svgH);

  const nodeCenterY = new Map<string, number>();
  nodes.forEach((n, idx) => {
    nodeCenterY.set(n.id, nodePos[idx].y + NODE_H / 2);
  });

  if (nodes.length === 0) {
    return null;
  }

  return (
    <section className="card stack rise" aria-label={title ?? t("title")}>
      <div className="row-between" style={{ alignItems: "flex-start", gap: 12 }}>
        <div>
          <h2>{title ?? t("title")}</h2>
          <p className="muted" style={{ marginTop: 4, fontSize: 12.5 }}>
            {subtitle ?? t("subtitle")}
          </p>
        </div>
        <div className="row" style={{ gap: 12, fontSize: 12, color: "var(--text-2)" }}>
          <span className="row" style={{ gap: 5 }}>
            <span className="dot dot-ok" aria-hidden="true" />
            {t("legend_established")}
          </span>
          <span className="row" style={{ gap: 5 }}>
            <span className="dot dot-bad" aria-hidden="true" />
            {t("legend_down")}
          </span>
          <span className="row" style={{ gap: 5 }}>
            <span className="dot" style={{ background: "var(--warn)" }} aria-hidden="true" />
            {t("legend_pending")}
          </span>
        </div>
      </div>

      <div style={{ width: "100%", overflowX: "auto", paddingBottom: 2 }}>
        <svg
          viewBox={`0 0 ${SVG_W} ${svgH}`}
          style={{ width: "100%", minWidth: 660, display: "block" }}
          role="img"
          aria-label={title ?? t("title")}
        >
          {/* Column headers */}
          <text
            x={PREFIX_X + COL_W / 2}
            y={20}
            textAnchor="middle"
            fontSize={11}
            fontWeight={600}
            fill="var(--text-3)"
            style={{ letterSpacing: "0.06em", textTransform: "uppercase" }}
          >
            {t("col_prefixes")}
          </text>
          <text
            x={NODE_X + COL_W / 2}
            y={20}
            textAnchor="middle"
            fontSize={11}
            fontWeight={600}
            fill="var(--text-3)"
            style={{ letterSpacing: "0.06em", textTransform: "uppercase" }}
          >
            {t("col_nodes")}
          </text>
          <text
            x={PEER_X + COL_W / 2}
            y={20}
            textAnchor="middle"
            fontSize={11}
            fontWeight={600}
            fill="var(--text-3)"
            style={{ letterSpacing: "0.06em", textTransform: "uppercase" }}
          >
            {t("col_upstreams")}
          </text>

          {/* Connections: Prefixes -> Nodes (only nodes that announce each prefix) */}
          {prefixes.map((item, pIdx) => {
            const y1 = prefixPos[pIdx].y + PREFIX_H / 2;
            const uniqueNodeIds = Array.from(new Set(item.nodeIds));
            return uniqueNodeIds.map((nodeId) => {
              const y2 = nodeCenterY.get(nodeId);
              if (y2 === undefined) return null;
              const d = curvePath(PREFIX_X + COL_W, y1, NODE_X, y2);
              const active = nodeHasEstablished.has(nodeId);
              return (
                <g key={`p-${item.prefix}-${nodeId}`}>
                  <path
                    d={d}
                    className="topo-wire-base"
                    stroke="var(--accent)"
                    strokeWidth={1.5}
                    strokeOpacity={active ? 0.28 : 0.18}
                  />
                  {active && (
                    <path
                      d={d}
                      className="topo-prefix-wire"
                      stroke="var(--accent)"
                      strokeWidth={2.4}
                      strokeOpacity={0.92}
                    />
                  )}
                </g>
              );
            });
          })}

          {/* Connections: Nodes -> Grouped Upstream Cards (one wire per node-to-card pair) */}
          {groupedPeers.map((group, gIdx) => {
            const y2 = peerPos[gIdx].y + PEER_H / 2;
            // Deduplicate parallel wires from the same node into the same card (e.g. Dual-Stack).
            const perNode = new Map<string, { states: Array<"established" | "down" | "pending">; share: number }>();
            for (const link of group.links) {
              const entry = perNode.get(link.nodeId);
              if (!entry) {
                perNode.set(link.nodeId, { states: [link.state], share: link.trafficShare });
              } else {
                entry.states.push(link.state);
                entry.share = Math.max(entry.share, link.trafficShare);
              }
            }

            return Array.from(perNode.entries()).map(([nodeId, info]) => {
              const y1 = nodeCenterY.get(nodeId);
              if (y1 === undefined) return null;
              const wireState = combineStates(info.states);
              const d = curvePath(NODE_X + COL_W, y1, PEER_X, y2);
              const stroke = stateColor(wireState);
              const baseWidth = wireState === "established" ? 1.5 + info.share * 0.8 : 1.4;
              const pulseWidth = wireState === "established" ? 2.4 + info.share * 1.1 : 1.4;
              const flowSpeed = `${(2.2 - info.share * 0.9).toFixed(2)}s`;

              return (
                <g key={`wire-${group.key}-${nodeId}`}>
                  <path
                    d={d}
                    className="topo-wire-base"
                    stroke={stroke}
                    strokeWidth={baseWidth}
                    strokeOpacity={wireState === "established" ? 0.24 : 0.42}
                    strokeDasharray={wireState === "established" ? undefined : "3 5"}
                  />
                  {wireState === "established" && (
                    <path
                      d={d}
                      className="topo-flow-wire"
                      stroke={stroke}
                      strokeWidth={pulseWidth}
                      strokeOpacity={0.95}
                      style={{ ["--flow-speed" as string]: flowSpeed }}
                    />
                  )}
                </g>
              );
            });
          })}

          {/* Left column: Announced Prefixes */}
          {prefixes.length === 0 ? (
            <g>
              <rect
                x={PREFIX_X}
                y={svgH / 2 - 22}
                width={COL_W}
                height={44}
                rx={10}
                fill="var(--surface-2)"
                stroke="var(--line-strong)"
                strokeDasharray="4 4"
              />
              <text
                x={PREFIX_X + COL_W / 2}
                y={svgH / 2 + 4}
                textAnchor="middle"
                fontSize={12}
                fill="var(--text-3)"
              >
                {t("no_prefixes")}
              </text>
            </g>
          ) : (
            prefixes.map((item, idx) => {
              const pos = prefixPos[idx];
              const fam = item.family ?? detectFamily(item.prefix);
              return (
                <g key={item.prefix} className="topo-interactive">
                  <rect
                    x={PREFIX_X}
                    y={pos.y}
                    width={COL_W}
                    height={PREFIX_H}
                    rx={10}
                    fill="var(--surface-2)"
                    stroke="var(--accent)"
                    strokeOpacity={0.5}
                    strokeWidth={1.2}
                    className="topo-card-rect"
                  />
                  <circle cx={PREFIX_X + 15} cy={pos.y + PREFIX_H / 2} r={3.5} fill="var(--accent)" />
                  <text
                    x={PREFIX_X + 26}
                    y={pos.y + PREFIX_H / 2 + 4}
                    fontSize={Math.min(12, (COL_W - (fam ? 68 : 36)) / (item.prefix.length * 0.61))}
                    fontWeight={600}
                    fill="var(--text)"
                    style={{ fontFamily: "var(--mono)" }}
                  >
                    {item.prefix}
                  </text>
                  {fam && (
                    <g>
                      <rect
                        x={PREFIX_X + COL_W - 34}
                        y={pos.y + PREFIX_H / 2 - 9}
                        width={24}
                        height={18}
                        rx={5}
                        fill="var(--accent-soft)"
                      />
                      <text
                        x={PREFIX_X + COL_W - 22}
                        y={pos.y + PREFIX_H / 2 + 4}
                        textAnchor="middle"
                        fontSize={10}
                        fontWeight={700}
                        fill="var(--accent)"
                        style={{ fontFamily: "var(--mono)" }}
                      >
                        {fam === "v6" ? t("family_v6") : t("family_v4")}
                      </text>
                    </g>
                  )}
                </g>
              );
            })
          )}

          {/* Middle column: VPS Nodes */}
          {nodes.map((node, idx) => {
            const pos = nodePos[idx];
            const online = isOnline(node.last_seen_at);
            const asn = nodeAsns[node.id];
            const isAnycast = Boolean(asn && (asnCounts.get(asn) ?? 0) > 1);
            const border =
              node.status === "failed"
                ? "var(--bad)"
                : online
                  ? "var(--line-strong)"
                  : "var(--line)";
            const metaParts: string[] = [shortLocation(node.location) || tDash("unassigned_location")];
            if (asn) metaParts.push(`AS${asn}`);
            if (isAnycast) metaParts.push(t("anycast_badge"));

            return (
              <g
                key={node.id}
                role={interactive ? "link" : undefined}
                className={interactive ? "topo-interactive" : undefined}
                style={interactive ? { cursor: "pointer" } : undefined}
                onClick={interactive ? () => router.push(`/nodes/${node.id}`) : undefined}
              >
                <rect
                  x={NODE_X}
                  y={pos.y}
                  width={COL_W}
                  height={NODE_H}
                  rx={12}
                  fill="var(--surface-2)"
                  stroke={border}
                  strokeWidth={1.3}
                  className="topo-card-rect"
                />
                <circle
                  cx={NODE_X + 16}
                  cy={pos.y + 24}
                  r={4.5}
                  fill={online ? "var(--ok)" : "var(--text-3)"}
                />
                <text
                  x={NODE_X + 28}
                  y={pos.y + 28}
                  fontSize={13}
                  fontWeight={600}
                  fill="var(--text)"
                >
                  {trunc(node.hostname, 22)}
                </text>
                <text
                  x={NODE_X + 16}
                  y={pos.y + 47}
                  fontSize={11.5}
                  fill="var(--text-2)"
                  style={{ fontFamily: "var(--mono)" }}
                >
                  {trunc(metaParts.join(" · "), 34)}
                </text>
              </g>
            );
          })}

          {/* Right column: Deduplicated Upstream Gateways / Peers */}
          {groupedPeers.length === 0 ? (
            <g>
              <rect
                x={PEER_X}
                y={svgH / 2 - 22}
                width={COL_W}
                height={44}
                rx={10}
                fill="var(--surface-2)"
                stroke="var(--line-strong)"
                strokeDasharray="4 4"
              />
              <text
                x={PEER_X + COL_W / 2}
                y={svgH / 2 + 4}
                textAnchor="middle"
                fontSize={12}
                fill="var(--text-3)"
              >
                {t("no_upstreams")}
              </text>
            </g>
          ) : (
            groupedPeers.map((group, idx) => {
              const pos = peerPos[idx];
              const color = stateColor(group.state);
              const badgeSpace = group.families.length * 28;
              const subParts = [group.subtitle];
              if (group.links.length > 1) {
                subParts.push(`${group.establishedCount}/${group.links.length}`);
              }
              const subText = subParts.filter(Boolean).join(" · ");

              return (
                <g key={group.key} className="topo-interactive">
                  <rect
                    x={PEER_X}
                    y={pos.y}
                    width={COL_W}
                    height={PEER_H}
                    rx={10}
                    fill="var(--surface-2)"
                    stroke={color}
                    strokeOpacity={0.55}
                    strokeWidth={1.2}
                    className="topo-card-rect"
                  />
                  <circle
                    cx={PEER_X + 15}
                    cy={pos.y + (subText ? 21 : 27)}
                    r={4}
                    fill={color}
                  />
                  <text
                    x={PEER_X + 26}
                    y={pos.y + (subText ? 25 : 31)}
                    fontSize={12.5}
                    fontWeight={600}
                    fill="var(--text)"
                    style={{ fontFamily: "var(--mono)" }}
                  >
                    {trunc(group.title, badgeSpace >= 56 ? 14 : badgeSpace > 0 ? 17 : 21)}
                  </text>
                  {subText && (
                    <text
                      x={PEER_X + 26}
                      y={pos.y + 41}
                      fontSize={Math.min(10.5, (COL_W - 36) / (subText.length * 0.61))}
                      fill="var(--text-2)"
                      style={{ fontFamily: "var(--mono)" }}
                    >
                      {subText}
                    </text>
                  )}
                  {/* Render one badge per address family (supports Dual-Stack v4 + v6 together) */}
                  {group.families.map((fam, fIdx) => {
                    const offsetFromRight = 10 + (group.families.length - 1 - fIdx) * 28;
                    const badgeX = PEER_X + COL_W - 24 - offsetFromRight;
                    return (
                      <g key={fam}>
                        <rect
                          x={badgeX}
                          y={pos.y + 12}
                          width={24}
                          height={18}
                          rx={5}
                          fill={group.state === "established" ? "var(--ok-soft)" : "var(--surface-3)"}
                        />
                        <text
                          x={badgeX + 12}
                          y={pos.y + 25}
                          textAnchor="middle"
                          fontSize={10}
                          fontWeight={700}
                          fill={group.state === "established" ? "var(--ok)" : "var(--text-2)"}
                          style={{ fontFamily: "var(--mono)" }}
                        >
                          {fam === "v6" ? t("family_v6") : t("family_v4")}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })
          )}
        </svg>
      </div>

      {communities.length > 0 && (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <span className="faint" style={{ fontSize: 12 }}>
            {t("communities_label")}:
          </span>
          {communities.map((c) => (
            <span key={c} className="tag" style={{ fontSize: 11.5 }}>
              {c}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
