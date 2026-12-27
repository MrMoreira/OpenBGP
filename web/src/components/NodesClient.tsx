"use client";

import { useCountryName, usePlaces } from "./Location";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { isAgentOutdated } from "@/lib/agent-version";
import { groupNodesByLocation, needsAttention } from "@/lib/format";
import type { NodeItem } from "@/lib/panel-types";
import AgentUpdateModal from "./AgentUpdateModal";
import EnrollModal from "./EnrollModal";
import NodeCard from "./NodeCard";
import { AutoRefresh, EmptyState } from "./ui/Bits";
import { Icon } from "./ui/Icon";

type Props = {
  appUrl: string;
  nodes: NodeItem[];
};

// Searchable, region-grouped list of all managed VPS nodes.
export default function NodesClient({ appUrl, nodes }: Props) {
  const t = useTranslations("nodes");
  const tDash = useTranslations("dashboard");
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [locationFilter, setLocationFilter] = useState("__all__");
  const [onlyAttention, setOnlyAttention] = useState(false);

  const outdatedNodes = useMemo(
    () => nodes.filter((node) => isAgentOutdated(node.agent_version)),
    [nodes]
  );

  const allGroups = useMemo(() => groupNodesByLocation(nodes), [nodes]);

  const tGeo = useTranslations("geo");
  const countryName = useCountryName();
  const places = usePlaces(nodes.map((node) => node.location));
  const [geo, setGeo] = useState({ country: "", state: "", city: "" });
  const geoLevels = ["country", "state", "city"] as const;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return nodes.filter((node) => {
      if (onlyAttention && !needsAttention(node)) return false;
      if (locationFilter !== "__all__" && node.location.trim() !== locationFilter) return false;
      const place = places[node.location.trim()];
      if (geoLevels.some((level) => geo[level] && place?.[level] !== geo[level])) return false;
      if (q) {
        const hay = `${node.hostname} ${node.location}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [nodes, query, locationFilter, onlyAttention, places, geo]);

  const grouped = useMemo(() => groupNodesByLocation(filtered), [filtered]);

  return (
    <>
      <AutoRefresh seconds={15} />

      <div className="page-head">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("subtitle")}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {outdatedNodes.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setUpdateOpen(true)}
            >
              <Icon name="refresh" size={15} />
              {t("agent_update_button")}
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={() => setEnrollOpen(true)}>
            <Icon name="plus" size={16} />
            {t("add_node")}
          </button>
        </div>
      </div>
      <div className="geo-picker" style={{ marginBottom: 14 }}>
        {geoLevels.map((level, i) => {
          const options = [
            ...new Set(
              Object.values(places)
                .filter((p) => geoLevels.slice(0, i).every((up) => !geo[up] || p[up] === geo[up]))
                .map((p) => p[level])
                .filter(Boolean)
            ),
          ].sort();
          const all = tGeo(level === "country" ? "all_countries" : level === "state" ? "all_states" : "all_cities");
          return (
            <select
              key={level}
              className="select"
              aria-label={all}
              value={geo[level]}
              onChange={(e) =>
                setGeo({
                  country: "",
                  state: "",
                  city: "",
                  ...Object.fromEntries(geoLevels.slice(0, i).map((up) => [up, geo[up]])),
                  [level]: e.target.value,
                })
              }
            >
              <option value="">{all}</option>
              {options.map((o) => (
                <option key={o} value={o}>{level === "country" ? countryName(o) : o}</option>
              ))}
            </select>
          );
        })}
      </div>

      {nodes.length > 0 && (
        <div className="row-between" style={{ marginBottom: 18 }}>
          <div className="search">
            <Icon name="search" size={15} />
            <input
              className="input"
              placeholder={t("search_placeholder")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="chips">
            <button
              type="button"
              className="chip"
              aria-pressed={!onlyAttention && locationFilter === "__all__"}
              onClick={() => {
                setOnlyAttention(false);
                setLocationFilter("__all__");
              }}
            >
              {t("filter_all")} <small>{nodes.length}</small>
            </button>
            <button
              type="button"
              className="chip"
              aria-pressed={onlyAttention}
              onClick={() => setOnlyAttention((v) => !v)}
            >
              {t("filter_attention")} <small>{nodes.filter(needsAttention).length}</small>
            </button>
            {allGroups.length > 1 &&
              allGroups.map((g) => (
                <button
                  key={g.key || "__unassigned__"}
                  type="button"
                  className="chip"
                  aria-pressed={locationFilter === g.key}
                  onClick={() => setLocationFilter(locationFilter === g.key ? "__all__" : g.key)}
                >
                  {g.key || tDash("unassigned_location")} <small>{g.items.length}</small>
                </button>
              ))}
          </div>
        </div>
      )}

      {nodes.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="server"
            title={tDash("empty_nodes")}
            action={
              <button type="button" className="btn btn-primary" onClick={() => setEnrollOpen(true)}>
                <Icon name="plus" size={16} />
                {t("add_node")}
              </button>
            }
          />
        </div>
      ) : grouped.length === 0 ? (
        <div className="card">
          <EmptyState icon="search" title={t("no_matches")} />
        </div>
      ) : (
        grouped.map((group) => (
          <section key={group.key || "__unassigned__"}>
            <div className="section-label">
              <span>{group.key || tDash("unassigned_location")}</span>
              <span className="num">{group.items.length}</span>
            </div>
            <div className="grid-cards">
              {group.items.map((node, idx) => {
                const versionText = node.agent_version?.trim()
                  ? `v${node.agent_version.trim().replace(/^v/i, "")}`
                  : t("agent_version_legacy");
                const outdated = isAgentOutdated(node.agent_version);
                return (
                  <div key={node.id} className="stack" style={{ gap: 4 }}>
                    <NodeCard node={node} index={idx} />
                    <div
                      className="row-between"
                      style={{ padding: "0 4px", fontSize: 11.5, color: "var(--text-3)" }}
                    >
                      <span className="mono">{t("agent_version_label", { version: versionText })}</span>
                      {outdated && (
                        <button
                          type="button"
                          onClick={() => setUpdateOpen(true)}
                          style={{
                            background: "none",
                            border: 0,
                            padding: 0,
                            color: "var(--text-2)",
                            fontSize: 11.5,
                            cursor: "pointer",
                            textDecoration: "underline",
                            textUnderlineOffset: 2,
                          }}
                        >
                          {t("agent_update_chip")}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))
      )}

      <EnrollModal open={enrollOpen} onClose={() => setEnrollOpen(false)} appUrl={appUrl} />
      <AgentUpdateModal
        open={updateOpen}
        onClose={() => setUpdateOpen(false)}
        appUrl={appUrl}
        outdatedNodes={outdatedNodes}
      />
    </>
  );
}
