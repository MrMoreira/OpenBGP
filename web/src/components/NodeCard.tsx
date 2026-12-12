"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { sessionsUp } from "@/lib/format";
import type { NodeItem } from "@/lib/panel-types";
import { LiveDot, StatusPill, TimeAgo } from "./ui/Bits";
import { Icon } from "./ui/Icon";

type Props = {
  node: NodeItem;
  index?: number;
};

// Interactive card summarizing a VPS node's live status, sync progress, and BGP sessions.
export default function NodeCard({ node, index = 0 }: Props) {
  const tNodes = useTranslations("nodes");
  const tDash = useTranslations("dashboard");
  const tCommon = useTranslations("common");
  const tErr = useTranslations("errors");

  const up = sessionsUp(node);
  const total = node.sessions.length;
  const progress =
    node.desired_revision > 0 ? Math.min(1, node.applied_revision / node.desired_revision) : node.status === "applied" ? 1 : 0;

  return (
    <Link
      href={`/nodes/${node.id}`}
      className="card node-card rise"
      style={{ ["--i" as string]: index }}
    >
      <div className="row-between" style={{ flexWrap: "nowrap" }}>
        <div className="node-title">
          <LiveDot lastSeen={node.last_seen_at} />
          <strong title={node.hostname}>{node.hostname}</strong>
        </div>
        <StatusPill status={node.status} />
      </div>

      {node.location && (
        <div className="row" style={{ gap: 6, color: "var(--text-2)", fontSize: 12.5 }}>
          <Icon name="pin" size={14} />
          <span>{node.location}</span>
        </div>
      )}

      <div className={`meter ${node.status === "failed" ? "bad" : ""}`}>
        <i style={{ ["--p" as string]: progress }} />
      </div>

      <div className="meta-row">
        <span className="num">
          {tDash("revision_label")} {node.applied_revision}/{node.desired_revision}
        </span>

        {total > 0 ? (
          <span className="row" style={{ gap: 6 }}>
            <span className="session-dots">
              {node.sessions.slice(0, 8).map((s) => (
                <span
                  key={s.name}
                  className={`dot ${s.code === "SESSION_ESTABLISHED" ? "dot-ok" : "dot-bad"}`}
                  title={s.name}
                />
              ))}
            </span>
            <span className="num">{tNodes("sessions_count", { up, total })}</span>
          </span>
        ) : (
          <span>
            <TimeAgo iso={node.last_seen_at} fallback={tCommon("never")} />
          </span>
        )}
      </div>

      {node.error_code && (
        <div className="notice notice-bad" style={{ padding: "8px 10px", fontSize: 12 }}>
          <Icon name="alert" size={14} />
          <span>{tErr.has(node.error_code) ? tErr(node.error_code) : node.error_code}</span>
        </div>
      )}
    </Link>
  );
}
