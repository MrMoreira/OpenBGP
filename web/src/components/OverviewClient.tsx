"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { isOnline, needsAttention, sessionsUp } from "@/lib/format";
import type { AuthorizedPrefix, NodeItem } from "@/lib/panel-types";
import EnrollModal from "./EnrollModal";
import NodeCard from "./NodeCard";
import RouteTopologyMap from "./RouteTopologyMap";
import WorldNetworkMap from "./WorldNetworkMap";
import { AutoRefresh, EmptyState } from "./ui/Bits";
import { Icon } from "./ui/Icon";

type Props = {
  appUrl: string;
  isAdmin: boolean;
  nodes: NodeItem[];
  authorizedPrefixes: AuthorizedPrefix[];
  authorizedPrefixCount: number;
  pendingRequestCount: number;
  monitorAttentionCount: number;
};

// Main overview dashboard with key network metrics, attention queue, and onboarding steps.
export default function OverviewClient({
  appUrl,
  isAdmin,
  nodes,
  authorizedPrefixes,
  authorizedPrefixCount,
  pendingRequestCount,
  monitorAttentionCount,
}: Props) {
  const t = useTranslations("overview");
  const tNodes = useTranslations("nodes");
  const [enrollOpen, setEnrollOpen] = useState(false);

  const onlineCount = nodes.filter((n) => isOnline(n.last_seen_at)).length;
  const totalSessions = nodes.reduce((sum, n) => sum + n.sessions.length, 0);
  const upSessions = nodes.reduce((sum, n) => sum + sessionsUp(n), 0);
  const alertNodes = nodes.filter(needsAttention);
  const totalAttention = alertNodes.length + monitorAttentionCount;

  return (
    <>
      <AutoRefresh seconds={15} />

      <div className="page-head">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("subtitle")}</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setEnrollOpen(true)}>
          <Icon name="plus" size={16} />
          {tNodes("add_node")}
        </button>
      </div>

      <section className="grid-stats kpi-strip">
        <div className="card stat rise" style={{ ["--i" as string]: 0 }}>
          <div className="stat-top">
            <span>{t("stat_nodes")}</span>
            <span className="stat-icon">
              <Icon name="server" size={16} />
            </span>
          </div>
          <div className="stat-value">{nodes.length}</div>
          <div className="stat-sub">{t("stat_nodes_sub", { online: onlineCount })}</div>
        </div>

        <div className="card stat rise" style={{ ["--i" as string]: 1 }}>
          <div className="stat-top">
            <span>{t("stat_sessions")}</span>
            <span className="stat-icon ok">
              <Icon name="activity" size={16} />
            </span>
          </div>
          <div className="stat-value">{upSessions}</div>
          <div className="stat-sub">{t("stat_sessions_sub", { up: upSessions, total: totalSessions })}</div>
        </div>

        <div className="card stat rise" style={{ ["--i" as string]: 2 }}>
          <div className="stat-top">
            <span>{t("stat_prefixes")}</span>
            <span className="stat-icon">
              <Icon name="shield" size={16} />
            </span>
          </div>
          <div className="stat-value">{authorizedPrefixCount}</div>
          <div className="stat-sub">{t("stat_prefixes_sub")}</div>
        </div>

        <div className="card stat rise" style={{ ["--i" as string]: 3 }}>
          <div className="stat-top">
            <span>{t("stat_attention")}</span>
            <span className={`stat-icon ${totalAttention > 0 ? "bad" : pendingRequestCount > 0 ? "warn" : "ok"}`}>
              <Icon name="alert" size={16} />
            </span>
          </div>
          <div className="stat-value">{totalAttention}</div>
          <div className="stat-sub">
            {monitorAttentionCount > 0
              ? t("stat_attention_prefixes", { count: monitorAttentionCount })
              : isAdmin && pendingRequestCount > 0
                ? t("stat_attention_pending", { count: pendingRequestCount })
                : t("stat_attention_ok")}
          </div>
        </div>
      </section>

      {nodes.length === 0 ? (
        <section className="card rise" style={{ marginTop: 22, ["--i" as string]: 4 }}>
          <EmptyState
            icon="network"
            title={t("empty_title")}
            body={t("empty_body")}
            action={
              <div className="stack" style={{ width: "min(440px, 100%)", textAlign: "left", marginTop: 8 }}>
                <ul className="steps">
                  <li>{t("step_1")}</li>
                  <li>{t("step_2")}</li>
                  <li>{t("step_3")}</li>
                </ul>
                <div style={{ display: "flex", justifyContent: "center", marginTop: 8 }}>
                  <button type="button" className="btn btn-primary" onClick={() => setEnrollOpen(true)}>
                    <Icon name="plus" size={16} />
                    {tNodes("add_node")}
                  </button>
                </div>
              </div>
            }
          />
        </section>
      ) : (
        <>
          <div className="stack-lg" style={{ marginTop: 22 }}>
            <WorldNetworkMap nodes={nodes} />
            <RouteTopologyMap
              nodes={nodes}
              prefixes={[...new Set(authorizedPrefixes.map((p) => p.prefix))].map((prefix) => ({
                prefix,
                nodeIds: authorizedPrefixes.filter((p) => p.prefix === prefix).map((p) => p.node_id),
              }))}
              interactive
            />
          </div>

          {alertNodes.length > 0 && (
            <>
              <div className="section-label">
                <span>{t("section_attention")}</span>
                <span className="num">{alertNodes.length}</span>
              </div>
              <div className="grid-cards">
                {alertNodes.map((node, idx) => (
                  <NodeCard key={node.id} node={node} index={idx} />
                ))}
              </div>
            </>
          )}

          <div className="section-label">
            <span>{t("section_nodes")}</span>
            <Link href="/nodes" className="row" style={{ gap: 4, textTransform: "none", letterSpacing: 0 }}>
              <span>{t("view_all")}</span>
              <Icon name="arrowRight" size={14} />
            </Link>
          </div>
          <div className="grid-cards">
            {nodes.slice(0, 6).map((node, idx) => (
              <NodeCard key={node.id} node={node} index={idx} />
            ))}
          </div>
        </>
      )}

      <EnrollModal open={enrollOpen} onClose={() => setEnrollOpen(false)} appUrl={appUrl} />
    </>
  );
}
