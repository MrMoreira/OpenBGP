"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { NodeItem, PrefixMonitorItem } from "@/lib/panel-types";
import { EmptyState, TimeAgo, useApi } from "./ui/Bits";
import { Icon } from "./ui/Icon";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";

type AlertHistoryItem = {
  id: string;
  previous_state: string;
  new_state: string;
  reasons: string[];
  notified_channels: string[];
  created_at: string;
};

type Props = {
  nodes: NodeItem[];
  monitors: PrefixMonitorItem[];
};

// Prefix monitoring tab: RPKI, IRR, panel authorization, and external origin visibility.
// Always pairs icons with text labels for accessibility (never color alone).
export default function MonitoringTab({ nodes, monitors }: Props) {
  const router = useRouter();
  const t = useTranslations("monitoring");
  const tPref = useTranslations("prefixes");
  const tTraffic = useTranslations("traffic");
  const tCommon = useTranslations("common");
  const { call } = useApi();
  const toast = useToast();

  const [nodeFilter, setNodeFilter] = useState("all");
  const [locFilter, setLocFilter] = useState("all");
  const [stateFilter, setStateFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [checking, setChecking] = useState(false);

  // Detail modal state when clicking a monitored prefix row.
  const [selected, setSelected] = useState<PrefixMonitorItem | null>(null);
  const [alerts, setAlerts] = useState<AlertHistoryItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const locations = useMemo(() => {
    const set = new Set<string>();
    for (const m of monitors) {
      if (m.location.trim()) set.add(m.location.trim());
    }
    return Array.from(set).sort();
  }, [monitors]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return monitors.filter((m) => {
      if (nodeFilter !== "all" && m.node_id !== nodeFilter) return false;
      if (locFilter !== "all" && m.location.trim() !== locFilter) return false;
      if (stateFilter !== "all" && m.state !== stateFilter) return false;
      if (q) {
        const hay = `${m.prefix} as${m.expected_asn} ${m.expected_asn} ${m.seen_asns
          .map((a) => `as${a} ${a}`)
          .join(" ")} ${m.hostname} ${m.location}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [monitors, nodeFilter, locFilter, stateFilter, query]);

  async function runCheckNow() {
    setChecking(true);
    const res = await call("/api/v1/monitoring/check", "POST");
    setChecking(false);
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    toast.ok(
      t("check_done", {
        checked: Number(res.data.checked ?? 0),
        alerts: Number(res.data.alerts_emitted ?? 0),
      })
    );
    router.refresh();
  }

  async function openDetails(item: PrefixMonitorItem) {
    setSelected(item);
    setAlerts([]);
    setLoadingDetail(true);
    const params = new URLSearchParams({ node_id: item.node_id, prefix: item.prefix });
    const res = await call(`/api/v1/monitoring/details?${params.toString()}`, "GET");
    setLoadingDetail(false);
    if (res.ok && Array.isArray(res.data.alerts)) {
      setAlerts(res.data.alerts as AlertHistoryItem[]);
    }
  }

  function translateReason(code: string): string {
    const key = `reason_${code}`;
    return t.has(key) ? t(key) : code;
  }

  function renderStateChip(state: string) {
    if (state === "ok") {
      return (
        <span className="pill pill-ok">
          <Icon name="check" size={13} />
          {t("state_ok")}
        </span>
      );
    }
    if (state === "crit") {
      return (
        <span className="pill pill-bad">
          <Icon name="x" size={13} />
          {t("state_crit")}
        </span>
      );
    }
    return (
      <span className="pill pill-warn">
        <Icon name="alert" size={13} />
        {t("state_warn")}
      </span>
    );
  }

  function renderRpkiChip(status: string) {
    if (status === "valid") {
      return (
        <span className="pill pill-ok">
          <Icon name="check" size={13} />
          {t("rpki_valid")}
        </span>
      );
    }
    if (status === "invalid") {
      return (
        <span className="pill pill-bad">
          <Icon name="x" size={13} />
          {t("rpki_invalid")}
        </span>
      );
    }
    return (
      <span className="pill pill-warn">
        <Icon name="alert" size={13} />
        {t("rpki_unknown")}
      </span>
    );
  }

  function renderIrrChip(status: string) {
    if (status === "ok") {
      return (
        <span className="pill pill-ok">
          <Icon name="check" size={13} />
          {t("irr_ok")}
        </span>
      );
    }
    if (status === "missing") {
      return (
        <span className="pill pill-warn">
          <Icon name="alert" size={13} />
          {t("irr_missing")}
        </span>
      );
    }
    return (
      <span className="pill">
        <Icon name="alert" size={13} />
        {t("irr_unknown")}
      </span>
    );
  }

  function renderExternalLabel(status: string) {
    if (status === "match") return t("ext_match");
    if (status === "mismatch") return t("ext_mismatch");
    if (status === "not_seen") return t("ext_not_seen");
    return t("ext_unknown");
  }

  function clearFilters() {
    setNodeFilter("all");
    setLocFilter("all");
    setStateFilter("all");
    setQuery("");
  }

  return (
    <div className="stack-lg rise">
      <section className="traffic-filters">
        <div className="field">
          <label htmlFor="m-node">{tTraffic("filter_node")}</label>
          <select
            id="m-node"
            className="select"
            value={nodeFilter}
            onChange={(e) => setNodeFilter(e.target.value)}
          >
            <option value="all">{tTraffic("filter_all_nodes")}</option>
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.location ? `${n.hostname} · ${n.location}` : n.hostname}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="m-loc">{tTraffic("filter_location")}</label>
          <select
            id="m-loc"
            className="select"
            value={locFilter}
            onChange={(e) => setLocFilter(e.target.value)}
          >
            <option value="all">{tTraffic("filter_all_locations")}</option>
            {locations.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="m-state">{t("filter_state")}</label>
          <select
            id="m-state"
            className="select"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
          >
            <option value="all">{t("filter_all_states")}</option>
            <option value="crit">{t("state_crit")}</option>
            <option value="warn">{t("state_warn")}</option>
            <option value="ok">{t("state_ok")}</option>
          </select>
        </div>

        <div className="field grow">
          <label htmlFor="m-q">{tTraffic("filter_search")}</label>
          <div className="search" style={{ maxWidth: "none" }}>
            <Icon name="search" size={15} />
            <input
              id="m-q"
              className="input"
              type="search"
              placeholder={t("filter_search_placeholder")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <button type="button" className="btn btn-secondary" onClick={clearFilters}>
          <Icon name="x" size={14} />
          {tTraffic("filter_clear")}
        </button>

        <button type="button" className="btn btn-primary" onClick={runCheckNow} disabled={checking}>
          {checking && <span className="spinner" aria-hidden="true" />}
          <Icon name="refresh" size={14} />
          {t("check_now")}
        </button>
      </section>

      <section className="card card-flush">
        {monitors.length === 0 ? (
          <EmptyState
            icon="shield"
            title={t("empty_monitors")}
            action={
              <button type="button" className="btn btn-primary" onClick={runCheckNow} disabled={checking}>
                <Icon name="refresh" size={14} />
                {t("check_now")}
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{tPref("table_prefix")}</th>
                  <th>{tPref("table_node")}</th>
                  <th>{t("col_expected_origin")}</th>
                  <th>{t("col_seen_origin")}</th>
                  <th>{t("col_rpki")}</th>
                  <th>{t("col_irr")}</th>
                  <th>{t("col_state")}</th>
                  <th className="num">{t("col_checked_at")}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>
                      {tTraffic("empty_rows")}
                    </td>
                  </tr>
                ) : (
                  filtered.map((item) => (
                    <tr key={`${item.node_id}-${item.prefix}`}>
                      <td>
                        <button
                          type="button"
                          className="traffic-linkish"
                          onClick={() => openDetails(item)}
                        >
                          {item.prefix}
                        </button>
                      </td>
                      <td>
                        <strong>{item.hostname}</strong>
                        {item.location && <span className="traffic-sub">{item.location}</span>}
                      </td>
                      <td className="mono">
                        {item.expected_asn > 0 ? `AS${item.expected_asn}` : "—"}
                      </td>
                      <td className="mono">
                        {item.seen_asns.length > 0
                          ? item.seen_asns.map((a) => `AS${a}`).join(", ")
                          : t("not_seen_short")}
                      </td>
                      <td>{renderRpkiChip(item.rpki_status)}</td>
                      <td>{renderIrrChip(item.irr_status)}</td>
                      <td>{renderStateChip(item.state)}</td>
                      <td className="num muted">
                        <TimeAgo iso={item.checked_at} fallback={tCommon("never")} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={selected ? `${t("detail_title")} · ${selected.prefix}` : t("detail_title")}
        description={selected ? `${selected.hostname}${selected.location ? ` · ${selected.location}` : ""}` : undefined}
        footer={
          <button type="button" className="btn btn-secondary" onClick={() => setSelected(null)}>
            {tCommon("close")}
          </button>
        }
      >
        {selected && (
          <div className="stack-lg">
            <div className="stack" style={{ gap: 8 }}>
              <h3>{t("detail_checks")}</h3>
              <dl className="kv">
                <div>
                  <dt>{t("col_state")}</dt>
                  <dd>{renderStateChip(selected.state)}</dd>
                </div>
                <div>
                  <dt>{t("col_rpki")}</dt>
                  <dd>{renderRpkiChip(selected.rpki_status)}</dd>
                </div>
                <div>
                  <dt>{t("col_irr")}</dt>
                  <dd>{renderIrrChip(selected.irr_status)}</dd>
                </div>
                <div>
                  <dt>{t("detail_auth")}</dt>
                  <dd>
                    <span className={`pill ${selected.authorized ? "pill-ok" : "pill-warn"}`}>
                      <Icon name={selected.authorized ? "check" : "alert"} size={13} />
                      {selected.authorized ? t("detail_auth_yes") : t("detail_auth_no")}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>{t("detail_external")}</dt>
                  <dd>{renderExternalLabel(selected.external_status)}</dd>
                </div>
                <div>
                  <dt>{t("col_seen_origin")}</dt>
                  <dd className="mono">
                    {selected.seen_asns.length > 0
                      ? selected.seen_asns.map((a) => `AS${a}`).join(", ")
                      : t("not_seen_short")}
                  </dd>
                </div>
              </dl>
            </div>

            {selected.reasons.length > 0 && (
              <div className="stack" style={{ gap: 6 }}>
                <h3>{t("detail_reasons")}</h3>
                {selected.reasons.map((code) => (
                  <div
                    key={code}
                    className={`notice ${code === "RPKI_INVALID" || code === "ORIGIN_MISMATCH" ? "notice-bad" : ""}`}
                  >
                    <Icon name="alert" size={15} />
                    <span>{translateReason(code)}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="stack" style={{ gap: 8 }}>
              <h3>{t("detail_history")}</h3>
              {loadingDetail ? (
                <div className="row muted">
                  <span className="spinner" aria-hidden="true" />
                </div>
              ) : alerts.length === 0 ? (
                <p className="muted" style={{ fontSize: 13 }}>
                  {t("detail_no_alerts")}
                </p>
              ) : (
                <div className="list">
                  {alerts.map((a) => (
                    <div key={a.id} className="list-item" style={{ padding: "10px 0" }}>
                      <div className="stack" style={{ gap: 4 }}>
                        <div className="row" style={{ gap: 8 }}>
                          <span className="pill">{a.previous_state}</span>
                          <Icon name="arrowRight" size={14} />
                          {renderStateChip(a.new_state)}
                        </div>
                        {a.reasons.length > 0 && (
                          <span className="muted" style={{ fontSize: 12 }}>
                            {a.reasons.map(translateReason).join(" · ")}
                          </span>
                        )}
                      </div>
                      <span className="faint" style={{ fontSize: 12 }}>
                        <TimeAgo iso={a.created_at} />
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
