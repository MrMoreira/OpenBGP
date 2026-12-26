"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { isOnline } from "@/lib/format";
import type { NodeItem } from "@/lib/panel-types";

export type TopologyPrefix = {
  prefix: string;
  nodeIds: string[];
};

export type TopologyPeer = {
  key: string;
  name: string;
  subtitle?: string;
  nodeId: string;
  state: "established" | "down" | "pending";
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

const SVG_W = 900;
const COL_W = 212;
const PREFIX_X = 20;
const NODE_X = 344;
const PEER_X = 668;
const TOP_PAD = 42;
const BOTTOM_PAD = 24;
const ITEM_GAP = 14;
const PREFIX_H = 42;
const NODE_H = 62;
const PEER_H = 50;

function trunc(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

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

function curvePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(48, (x2 - x1) * 0.52);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function stateColor(state: "established" | "down" | "pending"): string {
  if (state === "established") return "var(--ok)";
  if (state === "down") return "var(--bad)";
  return "var(--warn)";
}

// Sleek SVG topology diagram showing Announced Prefixes -> VPS Nodes (location + ASN) -> Upstream Gateways.
// Automatically adapts to dark/light CSS variables and supports both global and per-node views.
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

  // Derive peers automatically from node.sessions when explicit peers are not provided.
  const derivedPeers: TopologyPeer[] =
    peers ??
    nodes.flatMap((node) =>
      node.sessions.map((s) => ({
        key: `${node.id}:${s.name}`,
        name: s.name,
        subtitle: node.location.trim() || undefined,
        nodeId: node.id,
        state: s.code === "SESSION_ESTABLISHED" ? "established" : "down",
      }))
    );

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
    derivedPeers.length * (PEER_H + ITEM_GAP) - ITEM_GAP,
    110
  );
  const svgH = Math.max(180, TOP_PAD + maxColH + BOTTOM_PAD);

  const prefixPos = layoutColumn(prefixes.length, PREFIX_H, svgH);
  const nodePos = layoutColumn(nodes.length, NODE_H, svgH);
  const peerPos = layoutColumn(derivedPeers.length, PEER_H, svgH);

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
          style={{ width: "100%", minWidth: 640, display: "block" }}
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

          {/* Connections: Prefixes -> Nodes */}
          {prefixes.map((item, pIdx) => {
            const y1 = prefixPos[pIdx].y + PREFIX_H / 2;
            return item.nodeIds.map((nodeId) => {
              const y2 = nodeCenterY.get(nodeId);
              if (y2 === undefined) return null;
              return (
                <path
                  key={`p-${item.prefix}-${nodeId}`}
                  d={curvePath(PREFIX_X + COL_W, y1, NODE_X, y2)}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={2}
                  strokeOpacity={0.72}
                />
              );
            });
          })}

          {/* Connections: Nodes -> Upstream Gateways */}
          {derivedPeers.map((peer, sIdx) => {
            const y1 = nodeCenterY.get(peer.nodeId);
            if (y1 === undefined) return null;
            const y2 = peerPos[sIdx].y + PEER_H / 2;
            const stroke = stateColor(peer.state);
            return (
              <path
                key={`s-${peer.key}`}
                d={curvePath(NODE_X + COL_W, y1, PEER_X, y2)}
                fill="none"
                stroke={stroke}
                strokeWidth={2.2}
                strokeOpacity={0.85}
                strokeDasharray={peer.state === "established" ? undefined : "5 5"}
              />
            );
          })}

          {/* Left column: Prefixes (or subtle placeholder) */}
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
              return (
                <g key={item.prefix}>
                  <rect
                    x={PREFIX_X}
                    y={pos.y}
                    width={COL_W}
                    height={PREFIX_H}
                    rx={10}
                    fill="var(--surface-2)"
                    stroke="var(--accent)"
                    strokeOpacity={0.55}
                    strokeWidth={1.2}
                  />
                  <circle cx={PREFIX_X + 16} cy={pos.y + PREFIX_H / 2} r={4} fill="var(--accent)" />
                  <text
                    x={PREFIX_X + 28}
                    y={pos.y + PREFIX_H / 2 + 4}
                    fontSize={12.5}
                    fontWeight={600}
                    fill="var(--text)"
                    style={{ fontFamily: "var(--mono)" }}
                  >
                    {trunc(item.prefix, 20)}
                  </text>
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
            const metaParts: string[] = [node.location.trim() || tDash("unassigned_location")];
            if (asn) metaParts.push(`AS${asn}`);
            if (isAnycast) metaParts.push(t("anycast_badge"));

            return (
              <g
                key={node.id}
                role={interactive ? "link" : undefined}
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
                />
                <circle
                  cx={NODE_X + 16}
                  cy={pos.y + 23}
                  r={4.5}
                  fill={online ? "var(--ok)" : "var(--text-3)"}
                />
                <text
                  x={NODE_X + 28}
                  y={pos.y + 27}
                  fontSize={13}
                  fontWeight={600}
                  fill="var(--text)"
                >
                  {trunc(node.hostname, 21)}
                </text>
                <text
                  x={NODE_X + 16}
                  y={pos.y + 46}
                  fontSize={11.5}
                  fill="var(--text-2)"
                  style={{ fontFamily: "var(--mono)" }}
                >
                  {trunc(metaParts.join(" · "), 26)}
                </text>
              </g>
            );
          })}

          {/* Right column: Upstream Gateways / Peers */}
          {derivedPeers.length === 0 ? (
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
            derivedPeers.map((peer, idx) => {
              const pos = peerPos[idx];
              const color = stateColor(peer.state);
              return (
                <g key={peer.key}>
                  <rect
                    x={PEER_X}
                    y={pos.y}
                    width={COL_W}
                    height={PEER_H}
                    rx={10}
                    fill="var(--surface-2)"
                    stroke={color}
                    strokeOpacity={0.6}
                    strokeWidth={1.2}
                  />
                  <circle cx={PEER_X + 16} cy={pos.y + (peer.subtitle ? 19 : 25)} r={4} fill={color} />
                  <text
                    x={PEER_X + 28}
                    y={pos.y + (peer.subtitle ? 23 : 29)}
                    fontSize={12.5}
                    fontWeight={600}
                    fill="var(--text)"
                    style={{ fontFamily: "var(--mono)" }}
                  >
                    {trunc(peer.name, 20)}
                  </text>
                  {peer.subtitle && (
                    <text
                      x={PEER_X + 28}
                      y={pos.y + 39}
                      fontSize={11}
                      fill="var(--text-2)"
                      style={{ fontFamily: "var(--mono)" }}
                    >
                      {trunc(peer.subtitle, 22)}
                    </text>
                  )}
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
