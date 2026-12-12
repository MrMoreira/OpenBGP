"use client";

import { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type {
  AuthorizedPrefix,
  NodeItem,
  PrefixMonitorItem,
  PrefixRequest,
} from "@/lib/panel-types";
import MonitoringTab from "./MonitoringTab";
import { AutoRefresh, EmptyState, TimeAgo, useApi } from "./ui/Bits";
import { Icon } from "./ui/Icon";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";

type TabId = "authorizations" | "monitoring";

type Props = {
  isAdmin: boolean;
  nodes: NodeItem[];
  authorizedPrefixes: AuthorizedPrefix[];
  requests: PrefixRequest[];
  monitors: PrefixMonitorItem[];
};

// Centralized view for prefix authorizations, announcement requests, and RPKI/IRR monitoring.
export default function PrefixesClient({
  isAdmin,
  nodes,
  authorizedPrefixes,
  requests,
  monitors,
}: Props) {
  const router = useRouter();
  const t = useTranslations("prefixes");
  const tDash = useTranslations("dashboard");
  const tCommon = useTranslations("common");
  const { call } = useApi();
  const toast = useToast();

  const [tab, setTab] = useState<TabId>("authorizations");
  const tabsRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState({ x: 0, w: 0 });

  const [addOpen, setAddOpen] = useState(false);
  const [targetNodeId, setTargetNodeId] = useState(nodes[0]?.id ?? "");
  const [prefixInput, setPrefixInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<AuthorizedPrefix | null>(null);

  const pendingRequests = requests.filter((r) => r.status === "pending");
  const attentionCount = monitors.filter((m) => m.state === "warn" || m.state === "crit").length;

  useLayoutEffect(() => {
    const container = tabsRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (!activeEl) return;
    setIndicator({ x: activeEl.offsetLeft, w: activeEl.offsetWidth });
  }, [tab]);

  async function submitPrefix(event: React.FormEvent) {
    event.preventDefault();
    if (!targetNodeId || !prefixInput.trim()) return;
    setBusy(true);
    const endpoint = isAdmin
      ? `/api/v1/admin/nodes/${targetNodeId}/prefix-authorizations`
      : `/api/v1/nodes/${targetNodeId}/prefix-authorization-requests`;
    const res = await call(endpoint, "POST", { prefixes: [prefixInput.trim()] });
    setBusy(false);
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    setPrefixInput("");
    setAddOpen(false);
    toast.ok(isAdmin ? tDash("prefix_saved") : tDash("prefix_requested"));
    router.refresh();
  }

  async function approveRequest(req: PrefixRequest) {
    const res = await call(`/api/v1/admin/nodes/${req.node_id}/prefix-authorizations`, "POST", {
      prefixes: [req.prefix],
    });
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    toast.ok(tDash("prefix_saved"));
    router.refresh();
  }

  async function confirmRevoke() {
    if (!revokeTarget) return;
    const item = revokeTarget;
    setRevokeTarget(null);
    const res = await call(`/api/v1/admin/nodes/${item.node_id}/prefix-authorizations`, "DELETE", {
      prefixes: [item.prefix],
    });
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    toast.ok(tDash("prefix_revoked"));
    router.refresh();
  }

  return (
    <>
      <AutoRefresh seconds={15} />

      <div className="page-head">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("subtitle")}</p>
        </div>
        {nodes.length > 0 && (
          <button type="button" className="btn btn-primary" onClick={() => setAddOpen(true)}>
            <Icon name="plus" size={16} />
            {isAdmin ? t("add_button") : t("request_button")}
          </button>
        )}
      </div>

      <div className="tabs" role="tablist" ref={tabsRef}>
        <button
          type="button"
          role="tab"
          className="tab"
          aria-selected={tab === "authorizations"}
          onClick={() => setTab("authorizations")}
        >
          {t("tab_authorizations")} ({authorizedPrefixes.length})
        </button>
        <button
          type="button"
          role="tab"
          className="tab"
          aria-selected={tab === "monitoring"}
          onClick={() => setTab("monitoring")}
        >
          {t("tab_monitoring")}
          {attentionCount > 0 ? ` (${attentionCount})` : ""}
        </button>
        <span
          className="tab-ind"
          aria-hidden="true"
          style={{ ["--x" as string]: `${indicator.x}px`, ["--w" as string]: indicator.w }}
        />
      </div>

      {tab === "monitoring" ? (
        <MonitoringTab nodes={nodes} monitors={monitors} />
      ) : (
        <div className="stack-lg">
          {pendingRequests.length > 0 && (
            <section className="card card-flush rise">
              <div className="list-item">
                <h2>{tDash("pending_requests_heading")}</h2>
                <span className="pill pill-warn">{pendingRequests.length}</span>
              </div>
              <div className="list">
                {pendingRequests.map((req) => (
                  <div key={`${req.node_id}-${req.prefix}`} className="list-item">
                    <div className="row" style={{ gap: 10 }}>
                      <span className="tag">{req.prefix}</span>
                      <Link href={`/nodes/${req.node_id}`} className="muted" style={{ fontWeight: 600 }}>
                        {req.hostname}
                      </Link>
                      {req.requested_by_email && (
                        <span className="faint" style={{ fontSize: 12 }}>
                          {req.requested_by_email}
                        </span>
                      )}
                    </div>
                    <div className="row">
                      <span className="faint" style={{ fontSize: 12 }}>
                        <TimeAgo iso={req.requested_at} />
                      </span>
                      {isAdmin ? (
                        <button
                          type="button"
                          className="btn btn-success btn-sm"
                          onClick={() => approveRequest(req)}
                        >
                          <Icon name="check" size={14} />
                          {tCommon("approve")}
                        </button>
                      ) : (
                        <span className="pill pill-warn">{t("status_pending")}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card card-flush rise" style={{ ["--i" as string]: 1 }}>
            <div className="list-item">
              <h2>{tDash("prefix_auth_heading")}</h2>
              <span className="pill">{authorizedPrefixes.length}</span>
            </div>

            {authorizedPrefixes.length === 0 ? (
              <EmptyState icon="shield" title={t("empty_authorized")} />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t("table_prefix")}</th>
                      <th>{t("table_node")}</th>
                      <th>{t("table_authorized_at")}</th>
                      {isAdmin && <th>{t("table_actions")}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {authorizedPrefixes.map((item) => (
                      <tr key={`${item.node_id}-${item.prefix}`}>
                        <td>
                          <span className="tag">{item.prefix}</span>
                        </td>
                        <td>
                          <Link href={`/nodes/${item.node_id}`} style={{ fontWeight: 600 }}>
                            {item.hostname}
                          </Link>
                        </td>
                        <td className="muted">
                          <TimeAgo iso={item.authorized_at} />
                        </td>
                        {isAdmin && (
                          <td>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => setRevokeTarget(item)}
                            >
                              {tDash("revoke_prefix_button")}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={isAdmin ? t("add_button") : t("request_button")}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setAddOpen(false)}>
              {tCommon("cancel")}
            </button>
            <button type="submit" form="prefix-modal-form" className="btn btn-primary" disabled={busy}>
              {busy && <span className="spinner" aria-hidden="true" />}
              {isAdmin ? tDash("authorize_prefix_button") : tDash("request_prefix_button")}
            </button>
          </>
        }
      >
        <form id="prefix-modal-form" onSubmit={submitPrefix} className="stack">
          <label className="field">
            <span>{t("select_node_label")}</span>
            <select
              className="select"
              value={targetNodeId}
              onChange={(e) => setTargetNodeId(e.target.value)}
            >
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.hostname} {n.location ? `(${n.location})` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t("table_prefix")}</span>
            <input
              className="input input-mono"
              required
              placeholder={tDash("prefix_placeholder")}
              value={prefixInput}
              onChange={(e) => setPrefixInput(e.target.value)}
            />
          </label>
        </form>
      </Modal>

      <Modal
        open={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        title={t("revoke_title")}
        description={tDash("prefix_revoke_confirm")}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setRevokeTarget(null)}>
              {tCommon("cancel")}
            </button>
            <button type="button" className="btn btn-danger" onClick={confirmRevoke}>
              {tCommon("confirm")}
            </button>
          </>
        }
      >
        {revokeTarget && (
          <div className="row">
            <span className="tag">{revokeTarget.prefix}</span>
            <span className="muted">{revokeTarget.hostname}</span>
          </div>
        )}
      </Modal>
    </>
  );
}
