"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { groupNodesByLocation, needsAttention } from "@/lib/format";
import type { NodeItem } from "@/lib/panel-types";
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
  const [query, setQuery] = useState("");
  const [locationFilter, setLocationFilter] = useState("__all__");
  const [onlyAttention, setOnlyAttention] = useState(false);

  const allGroups = useMemo(() => groupNodesByLocation(nodes), [nodes]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return nodes.filter((node) => {
      if (onlyAttention && !needsAttention(node)) return false;
      if (locationFilter !== "__all__" && node.location.trim() !== locationFilter) return false;
      if (q) {
        const hay = `${node.hostname} ${node.location}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [nodes, query, locationFilter, onlyAttention]);

  const grouped = useMemo(() => groupNodesByLocation(filtered), [filtered]);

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
          {t("add_node")}
        </button>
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
              {group.items.map((node, idx) => (
                <NodeCard key={node.id} node={node} index={idx} />
              ))}
            </div>
          </section>
        ))
      )}

      <EnrollModal open={enrollOpen} onClose={() => setEnrollOpen(false)} appUrl={appUrl} />
    </>
  );
}
