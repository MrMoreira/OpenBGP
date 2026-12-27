"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  buildSampleTrafficData,
  type TrafficFlow,
  type TrafficNode,
  type TrafficNodeStatus,
  type TrafficPayload,
  type TrafficPrefix,
  type TrafficRpkiStatus,
} from "@/lib/traffic-types";
import { AutoRefresh } from "./ui/Bits";
import { Icon } from "./ui/Icon";

type Props = {
  initialData: TrafficPayload;
};

// Rounds a chart maximum up to a clean human-readable axis tick.
function niceMax(v: number): number {
  if (v <= 0) return 10;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const frac = v / exp;
  const mult = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10;
  return mult * exp;
}

function sum(values: number[]): number {
  return values.reduce((acc, v) => acc + v, 0);
}

function hh(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

// Groups flow rows by a derived key and accumulates request counts and traffic MB.
function groupSum<T extends { req: number; bytes: number }>(
  rows: TrafficFlow[],
  keyFn: (row: TrafficFlow) => string,
  initFn: (row: TrafficFlow) => T
): T[] {
  const map = new Map<string, T>();
  for (const r of rows) {
    const k = keyFn(r);
    let item = map.get(k);
    if (!item) {
      item = initFn(r);
      map.set(k, item);
    }
    item.req += r.req;
    item.bytes += r.bytes;
  }
  return Array.from(map.values());
}

// Returns the key with the highest request count from a list of flows.
function topBy(rows: TrafficFlow[], keyFn: (row: TrafficFlow) => string): [string, number] | null {
  const map = new Map<string, number>();
  for (const r of rows) {
    const k = keyFn(r);
    map.set(k, (map.get(k) ?? 0) + r.req);
  }
  let best: [string, number] | null = null;
  for (const [k, v] of map.entries()) {
    if (!best || v > best[1]) best = [k, v];
  }
  return best;
}

// Compact SVG sparkline rendered inside KPI cards.
function Sparkline({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return null;
  const w = 100;
  const h = 30;
  const mx = Math.max(...values) || 1;
  const mn = Math.min(...values);
  const span = mx - mn || 1;
  const pts = values.map((v, i) => [
    (i / (values.length - 1)) * w,
    h - 3 - ((v - mn) / span) * (h - 8),
  ]);
  const line = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ");

  return (
    <svg className="traffic-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`${line} L${w} ${h} L0 ${h}Z`} style={{ fill: color, opacity: 0.14 }} />
      <path
        d={line}
        style={{
          fill: "none",
          stroke: color,
          strokeWidth: 2,
          strokeLinejoin: "round",
          strokeLinecap: "round",
        }}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

// Full BGP Traffic & Analytics dashboard converted to React with live agent data + sample preview.
export default function TrafficClient({ initialData }: Props) {
  const locale = useLocale();
  const t = useTranslations("traffic");

  const sampleData = useMemo(() => buildSampleTrafficData(), []);
  // Automatically display real data as soon as any VPS reports metrics; otherwise preview sample data.
  const [useSample, setUseSample] = useState(!initialData.hasRealData);

  const data: TrafficPayload = useSample ? sampleData : initialData;

  // Filter & chart view state.
  const [nodeFilter, setNodeFilter] = useState("all");
  const [locFilter, setLocFilter] = useState("all");
  const [prefixFilter, setPrefixFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"chart" | "table">("chart");

  // Interactive SVG area chart width + hover index.
  const chartWrapRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(820);
  const [hoverHour, setHoverHour] = useState<number | null>(null);

  useEffect(() => {
    const el = chartWrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateWidth = () => {
      const next = Math.max(320, Math.round(el.clientWidth || 820));
      setChartWidth(next);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  // Locale-aware formatters using Intl (per AGENTS.md).
  const nf = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const compact = (n: number) =>
    n >= 1e6
      ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(n / 1e6)} M`
      : n >= 1e4
        ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(n / 1e3)} K`
        : nf.format(Math.round(n));

  const formatMbps = (v: number) =>
    v >= 1000
      ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(v / 1000)} Gbps`
      : `${nf.format(Math.round(v))} Mbps`;

  const formatBytes = (mb: number) =>
    mb >= 1e6
      ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(mb / 1e6)} TB`
      : mb >= 1e3
        ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(mb / 1e3)} GB`
        : `${nf.format(Math.round(mb))} MB`;

  const formatPct = (a: number, b: number) =>
    b
      ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format((a / b) * 100)}%`
      : "0%";

  const regionNames = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      return null;
    }
  }, [locale]);

  const nodeMap = useMemo(() => {
    const m = new Map<string, TrafficNode>();
    for (const n of data.nodes) m.set(n.id, n);
    return m;
  }, [data.nodes]);

  const matchesBase = (p: TrafficPrefix, skip?: "node" | "loc" | "prefix") => {
    const n = nodeMap.get(p.nodeId);
    return (
      (skip === "node" || nodeFilter === "all" || p.nodeId === nodeFilter) &&
      (skip === "loc" || locFilter === "all" || (n?.location ?? "") === locFilter) &&
      (skip === "prefix" || prefixFilter === "all" || p.cidr === prefixFilter)
    );
  };

  // Cascading select options: each dropdown reflects remaining valid choices.
  const nodeOptions = useMemo(
    () => data.nodes.filter((n) => data.prefixes.some((p) => p.nodeId === n.id && matchesBase(p, "node"))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, locFilter, prefixFilter]
  );

  const locationOptions = useMemo(() => {
    const set = new Set<string>();
    for (const n of data.nodes) {
      if (n.location && data.prefixes.some((p) => p.nodeId === n.id && matchesBase(p, "loc"))) {
        set.add(n.location);
      }
    }
    return Array.from(set).sort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, nodeFilter, prefixFilter]);

  const prefixOptions = useMemo(
    () => data.prefixes.filter((p) => matchesBase(p, "prefix")),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, nodeFilter, locFilter]
  );

  const filteredPrefixes = useMemo(
    () => data.prefixes.filter((p) => matchesBase(p)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, nodeFilter, locFilter, prefixFilter]
  );

  const prefixSet = useMemo(() => new Set(filteredPrefixes.map((p) => p.cidr)), [filteredPrefixes]);

  const flowsInScope = useMemo(
    () => data.flows.filter((f) => prefixSet.has(f.prefix)),
    [data.flows, prefixSet]
  );

  const searchedFlows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return flowsInScope;
    return flowsInScope.filter((f) =>
      `as${f.asn} ${f.asn} ${f.asName} ${f.srcIp} ${f.dst} ${f.cc}`.toLowerCase().includes(q)
    );
  }, [flowsInScope, query]);

  const nodesShown = useMemo(() => {
    const ids = new Set(filteredPrefixes.map((p) => p.nodeId));
    const matched = data.nodes.filter((n) => ids.has(n.id));
    return matched.length ? matched : nodeFilter === "all" && locFilter === "all" ? data.nodes : [];
  }, [data.nodes, filteredPrefixes, nodeFilter, locFilter]);

  // 24-hour summed series across filtered prefixes.
  const { outH, inH, reqH, totalReq, avgOut, peak, v4Count, v6Count, uniqIps, uniqAsns } = useMemo(() => {
    const out = Array.from({ length: 24 }, (_, h) => sum(filteredPrefixes.map((p) => p.outMbps[h] ?? 0)));
    const inn = Array.from({ length: 24 }, (_, h) => sum(filteredPrefixes.map((p) => p.inMbps[h] ?? 0)));
    const req = Array.from({ length: 24 }, (_, h) => sum(filteredPrefixes.map((p) => p.reqHourly[h] ?? 0)));
    const tot = sum(req);
    const avg = sum(out) / 24;
    const pk = Math.max(0, ...out.map((v, i) => v + inn[i]));
    const v4 = filteredPrefixes.filter((p) => !p.cidr.includes(":")).length;
    return {
      outH: out,
      inH: inn,
      reqH: req,
      totalReq: tot,
      avgOut: avg,
      peak: pk,
      v4Count: v4,
      v6Count: filteredPrefixes.length - v4,
      uniqIps: new Set(flowsInScope.map((f) => f.srcIp)).size,
      uniqAsns: new Set(flowsInScope.map((f) => f.asn).filter((a) => a > 0)).size,
    };
  }, [filteredPrefixes, flowsInScope]);

  // Aggregated table rows.
  const nodeRows = useMemo(() => {
    const rows = nodesShown.map((n) => {
      const ps = filteredPrefixes.filter((p) => p.nodeId === n.id);
      const r = sum(ps.map((p) => sum(p.reqHourly)));
      const b = sum(ps.map((p) => sum(p.outMbps) / 24));
      return { n, count: ps.length, r, b };
    });
    const maxR = Math.max(1, ...rows.map((x) => x.r));
    return { rows, maxR };
  }, [nodesShown, filteredPrefixes]);

  const prefixRows = useMemo(() => {
    const rows = filteredPrefixes.map((p) => {
      const fl = flowsInScope.filter((f) => f.prefix === p.cidr);
      return {
        p,
        r: sum(p.reqHourly),
        b: sum(p.outMbps) / 24,
        asn: topBy(fl, (f) => `${f.asn}|${f.asName}`),
        ip: topBy(fl, (f) => f.srcIp),
      };
    });
    const maxR = Math.max(1, ...rows.map((x) => x.r));
    return { rows, maxR };
  }, [filteredPrefixes, flowsInScope]);

  const totalSearchedReq = useMemo(() => sum(searchedFlows.map((f) => f.req)), [searchedFlows]);

  const dstRows = useMemo(() => {
    const rows = groupSum(
      searchedFlows,
      (f) => f.dst,
      (f) => ({ dst: f.dst, prefix: f.prefix, req: 0, bytes: 0 })
    )
      .sort((a, b) => b.req - a.req)
      .slice(0, 8);
    return { rows, max: Math.max(1, ...rows.map((r) => r.req)) };
  }, [searchedFlows]);

  const asnRows = useMemo(() => {
    const rows = groupSum(
      searchedFlows,
      (f) => String(f.asn),
      (f) => ({ asn: f.asn, name: f.asName, cc: f.cc, req: 0, bytes: 0 })
    )
      .sort((a, b) => b.req - a.req)
      .slice(0, 8);
    return { rows, max: Math.max(1, ...rows.map((r) => r.req)) };
  }, [searchedFlows]);

  const srcRows = useMemo(() => {
    const rows = groupSum(
      searchedFlows,
      (f) => f.srcIp,
      (f) => ({ ip: f.srcIp, asn: f.asn, name: f.asName, cc: f.cc, req: 0, bytes: 0 })
    )
      .sort((a, b) => b.req - a.req)
      .slice(0, 8);
    return { rows, max: Math.max(1, ...rows.map((r) => r.req)) };
  }, [searchedFlows]);

  const ccRows = useMemo(() => {
    const rows = groupSum(
      searchedFlows,
      (f) => f.cc || "—",
      (f) => ({ cc: f.cc || "—", req: 0, bytes: 0 })
    )
      .sort((a, b) => b.req - a.req)
      .slice(0, 8);
    return { rows, max: Math.max(1, ...rows.map((r) => r.req)) };
  }, [searchedFlows]);

  function resetFilters() {
    setNodeFilter("all");
    setLocFilter("all");
    setPrefixFilter("all");
    setQuery("");
  }

  function renderNodeStatus(status: TrafficNodeStatus) {
    if (status === "online") return <span className="pill pill-ok">{t("status_online")}</span>;
    if (status === "warn") return <span className="pill pill-warn">{t("status_warn")}</span>;
    return <span className="pill pill-bad">{t("status_offline")}</span>;
  }

  function renderRpkiStatus(status: TrafficRpkiStatus) {
    if (status === "valid") return <span className="pill pill-ok">{t("rpki_valid")}</span>;
    if (status === "invalid") return <span className="pill pill-bad">{t("rpki_invalid")}</span>;
    return <span className="pill pill-warn">{t("rpki_unknown")}</span>;
  }

  // SVG area chart geometry.
  const chartH = 280;
  const margin = { t: 14, r: 16, b: 28, l: 82 };
  const maxVal = niceMax(Math.max(...outH, ...inH));
  const xPos = (i: number) => margin.l + (i * (chartWidth - margin.l - margin.r)) / 23;
  const yPos = (v: number) => margin.t + (chartH - margin.t - margin.b) * (1 - v / maxVal);
  const buildLine = (arr: number[]) =>
    arr.map((v, i) => `${i ? "L" : "M"}${xPos(i).toFixed(1)} ${yPos(v).toFixed(1)}`).join(" ");
  const buildArea = (arr: number[]) =>
    `${buildLine(arr)} L${xPos(23).toFixed(1)} ${yPos(0).toFixed(1)} L${xPos(0).toFixed(1)} ${yPos(0).toFixed(1)}Z`;

  function handlePointerMove(event: React.PointerEvent<SVGRectElement>) {
    const rect = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const px = (event.clientX - rect.left) * (chartWidth / rect.width);
    const idx = Math.max(
      0,
      Math.min(23, Math.round((px - margin.l) / ((chartWidth - margin.l - margin.r) / 23)))
    );
    setHoverHour(idx);
  }

  const tooltipLeft =
    hoverHour !== null
      ? (() => {
          const raw = xPos(hoverHour) + 14;
          return raw + 190 > chartWidth ? Math.max(8, xPos(hoverHour) - 204) : raw;
        })()
      : 0;

  return (
    <>
      <AutoRefresh seconds={30} />

      <div className="page-head">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("subtitle")}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <span className={`traffic-badge ${!useSample ? "live" : ""}`}>
            <Icon name="activity" size={14} />
            {useSample ? t("badge_sample") : t("badge_live")}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setUseSample((v) => !v);
              resetFilters();
            }}
          >
            {useSample ? t("toggle_live") : t("toggle_sample")}
          </button>
        </div>
      </div>

      {/* Filters */}
      <section className="traffic-filters" aria-label={t("title")}>
        <div className="field">
          <label htmlFor="f-node">{t("filter_node")}</label>
          <select
            id="f-node"
            className="select"
            value={nodeFilter}
            onChange={(e) => setNodeFilter(e.target.value)}
          >
            <option value="all">{t("filter_all_nodes")}</option>
            {nodeOptions.map((n) => (
              <option key={n.id} value={n.id}>
                {n.location ? `${n.hostname} · ${n.location}` : n.hostname}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="f-loc">{t("filter_location")}</label>
          <select
            id="f-loc"
            className="select"
            value={locFilter}
            onChange={(e) => setLocFilter(e.target.value)}
          >
            <option value="all">{t("filter_all_locations")}</option>
            {locationOptions.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="f-prefix">{t("filter_prefix")}</label>
          <select
            id="f-prefix"
            className="select"
            value={prefixFilter}
            onChange={(e) => setPrefixFilter(e.target.value)}
          >
            <option value="all">{t("filter_all_prefixes")}</option>
            {prefixOptions.map((p) => (
              <option key={`${p.nodeId}-${p.cidr}`} value={p.cidr}>
                {p.cidr}
              </option>
            ))}
          </select>
        </div>

        <div className="field grow">
          <label htmlFor="f-q">{t("filter_search")}</label>
          <div className="search" style={{ maxWidth: "none" }}>
            <Icon name="search" size={15} />
            <input
              id="f-q"
              className="input"
              type="search"
              placeholder={t("filter_search_placeholder")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <button type="button" className="btn btn-secondary" onClick={resetFilters}>
          <Icon name="x" size={14} />
          {t("filter_clear")}
        </button>
      </section>

      <p className="traffic-summary" aria-live="polite">
        {t("summary", {
          prefixes: filteredPrefixes.length,
          nodes: nodesShown.length,
          requests: nf.format(totalReq),
        })}
      </p>

      {/* 5 KPI cards with sparklines */}
      <section className="traffic-kpis kpi-strip">
        <article className="card traffic-kpi rise" style={{ ["--i" as string]: 0 }}>
          <div className="traffic-kpi-top">
            <span>{t("kpi_prefixes")}</span>
            <span className="stat-icon">
              <Icon name="shield" size={15} />
            </span>
          </div>
          <div className="traffic-kpi-value">{filteredPrefixes.length}</div>
          <div className="traffic-kpi-sub">{t("kpi_prefixes_sub", { v4: v4Count, v6: v6Count })}</div>
        </article>

        <article className="card traffic-kpi rise" style={{ ["--i" as string]: 1 }}>
          <div className="traffic-kpi-top">
            <span>{t("kpi_requests")}</span>
            <span className="stat-icon">
              <Icon name="activity" size={15} />
            </span>
          </div>
          <div className="traffic-kpi-value">{compact(totalReq)}</div>
          <div className="traffic-kpi-sub">
            {t("kpi_requests_sub", {
              rps: nf.format(Math.round((totalReq / 86400) * 10) / 10),
            })}
          </div>
          <Sparkline values={reqH} color="var(--series-1)" />
        </article>

        <article className="card traffic-kpi rise" style={{ ["--i" as string]: 2 }}>
          <div className="traffic-kpi-top">
            <span>{t("kpi_bandwidth")}</span>
            <span className="stat-icon">
              <Icon name="chart" size={15} />
            </span>
          </div>
          <div className="traffic-kpi-value">{formatMbps(avgOut)}</div>
          <div className="traffic-kpi-sub">{t("kpi_bandwidth_sub", { peak: formatMbps(peak) })}</div>
          <Sparkline values={outH} color="var(--series-1)" />
        </article>

        <article className="card traffic-kpi rise" style={{ ["--i" as string]: 3 }}>
          <div className="traffic-kpi-top">
            <span>{t("kpi_src_ips")}</span>
            <span className="stat-icon">
              <Icon name="globe" size={15} />
            </span>
          </div>
          <div className="traffic-kpi-value">{nf.format(uniqIps)}</div>
          <div className="traffic-kpi-sub">{t("kpi_src_ips_sub")}</div>
        </article>

        <article className="card traffic-kpi rise" style={{ ["--i" as string]: 4 }}>
          <div className="traffic-kpi-top">
            <span>{t("kpi_src_asns")}</span>
            <span className="stat-icon">
              <Icon name="server" size={15} />
            </span>
          </div>
          <div className="traffic-kpi-value">{nf.format(uniqAsns)}</div>
          <div className="traffic-kpi-sub">{t("kpi_src_asns_sub")}</div>
        </article>
      </section>

      {/* Bandwidth over the day chart / table */}
      <section className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <div>
            <h2>{t("chart_title")}</h2>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
              {t("chart_sub")}
            </p>
          </div>
          <div className="row" style={{ gap: 14 }}>
            <div className="traffic-legend">
              <span>
                <i style={{ background: "var(--series-1)" }} />
                {t("legend_outbound")}
              </span>
              <span>
                <i style={{ background: "var(--series-2)" }} />
                {t("legend_inbound")}
              </span>
            </div>
            <div className="seg" role="group">
              <button
                type="button"
                aria-pressed={mode === "chart"}
                onClick={() => setMode("chart")}
              >
                <Icon name="chart" size={14} />
                {t("mode_chart")}
              </button>
              <button
                type="button"
                aria-pressed={mode === "table"}
                onClick={() => setMode("table")}
              >
                <Icon name="table" size={14} />
                {t("mode_table")}
              </button>
            </div>
          </div>
        </div>

        {mode === "chart" ? (
          <div className="traffic-chart-wrap" ref={chartWrapRef}>
            <svg
              viewBox={`0 0 ${chartWidth} ${chartH}`}
              width={chartWidth}
              height={chartH}
              role="img"
              aria-label={t("chart_title")}
            >
              <defs>
                <linearGradient id="obgp-g1" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" style={{ stopColor: "var(--series-1)", stopOpacity: 0.36 }} />
                  <stop offset="100%" style={{ stopColor: "var(--series-1)", stopOpacity: 0 }} />
                </linearGradient>
                <linearGradient id="obgp-g2" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" style={{ stopColor: "var(--series-2)", stopOpacity: 0.26 }} />
                  <stop offset="100%" style={{ stopColor: "var(--series-2)", stopOpacity: 0 }} />
                </linearGradient>
              </defs>

              {[0, 1, 2, 3, 4].map((tick) => {
                const v = (maxVal * tick) / 4;
                const y = yPos(v);
                return (
                  <g key={tick}>
                    <line
                      x1={margin.l}
                      x2={chartWidth - margin.r}
                      y1={y}
                      y2={y}
                      style={{ stroke: tick ? "var(--chart-grid)" : "var(--chart-axis)" }}
                      strokeWidth="1"
                    />
                    <text
                      x={margin.l - 10}
                      y={y + 4}
                      textAnchor="end"
                      style={{ fill: "var(--text-3)" }}
                      fontSize="11"
                    >
                      {v >= 1000
                        ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(v / 1000)} Gbps`
                        : `${nf.format(Math.round(v))}${v ? " Mbps" : ""}`}
                    </text>
                  </g>
                );
              })}

              {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => (
                <text
                  key={h}
                  x={xPos(h)}
                  y={chartH - 8}
                  textAnchor="middle"
                  style={{ fill: "var(--text-3)" }}
                  fontSize="11"
                >
                  {hh(h)}
                </text>
              ))}

              <path d={buildArea(outH)} fill="url(#obgp-g1)" />
              <path d={buildArea(inH)} fill="url(#obgp-g2)" />
              <path
                d={buildLine(outH)}
                fill="none"
                style={{ stroke: "var(--series-1)" }}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <path
                d={buildLine(inH)}
                fill="none"
                style={{ stroke: "var(--series-2)" }}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />

              {hoverHour !== null && (
                <g>
                  <line
                    x1={xPos(hoverHour)}
                    x2={xPos(hoverHour)}
                    y1={margin.t}
                    y2={chartH - margin.b}
                    style={{ stroke: "var(--text-3)" }}
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={xPos(hoverHour)}
                    cy={yPos(outH[hoverHour])}
                    r="4.5"
                    style={{ fill: "var(--series-1)", stroke: "var(--surface)" }}
                    strokeWidth="2"
                  />
                  <circle
                    cx={xPos(hoverHour)}
                    cy={yPos(inH[hoverHour])}
                    r="4.5"
                    style={{ fill: "var(--series-2)", stroke: "var(--surface)" }}
                    strokeWidth="2"
                  />
                </g>
              )}

              <rect
                x={margin.l}
                y={margin.t}
                width={Math.max(1, chartWidth - margin.l - margin.r)}
                height={chartH - margin.t - margin.b}
                fill="transparent"
                onPointerMove={handlePointerMove}
                onPointerDown={handlePointerMove}
                onPointerLeave={() => setHoverHour(null)}
              />
            </svg>

            {hoverHour !== null && (
              <div className="traffic-tooltip" style={{ left: tooltipLeft }} role="status">
                <b>
                  {hh(hoverHour)} – {hh((hoverHour + 1) % 24)}
                </b>
                <div className="traffic-tooltip-row" style={{ ["--c" as string]: "var(--series-1)" }}>
                  <span>{t("legend_outbound")}</span>
                  <strong>{formatMbps(outH[hoverHour])}</strong>
                </div>
                <div className="traffic-tooltip-row" style={{ ["--c" as string]: "var(--series-2)" }}>
                  <span>{t("legend_inbound")}</span>
                  <strong>{formatMbps(inH[hoverHour])}</strong>
                </div>
                <div className="traffic-tooltip-row plain">
                  <span className="muted">{t("col_requests")}</span>
                  <strong>{nf.format(reqH[hoverHour])}</strong>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="traffic-table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("col_hour")}</th>
                  <th className="num">{t("col_outbound")}</th>
                  <th className="num">{t("col_inbound")}</th>
                  <th className="num">{t("col_requests")}</th>
                </tr>
              </thead>
              <tbody>
                {outH.map((v, h) => (
                  <tr key={h}>
                    <td className="mono">{hh(h)}</td>
                    <td className="num">{formatMbps(v)}</td>
                    <td className="num">{formatMbps(inH[h])}</td>
                    <td className="num">{nf.format(reqH[h])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Nodes table */}
      <section className="card card-flush" style={{ marginBottom: 16 }}>
        <div className="list-item">
          <div>
            <h2>{t("sec_nodes_title")}</h2>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
              {t("sec_nodes_sub")}
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t("col_node")}</th>
                <th>{t("col_location")}</th>
                <th>{t("col_status")}</th>
                <th className="num">{t("col_sessions")}</th>
                <th className="num">{t("col_prefixes")}</th>
                <th className="num">{t("col_avg_bw")}</th>
                <th className="num">{t("col_requests")}</th>
              </tr>
            </thead>
            <tbody>
              {nodeRows.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted" style={{ textAlign: "center", padding: 24 }}>
                    {t("empty_rows")}
                  </td>
                </tr>
              ) : (
                nodeRows.rows.map(({ n, count, r, b }) => (
                  <tr key={n.id}>
                    <td>
                      <strong>{n.hostname}</strong>
                      <span className="traffic-sub mono">{n.ip}</span>
                    </td>
                    <td>{n.location || "—"}</td>
                    <td>{renderNodeStatus(n.status)}</td>
                    <td className="num">
                      {n.up}/{n.total}
                    </td>
                    <td className="num">{count}</td>
                    <td className="num">{formatMbps(b)}</td>
                    <td className="num">
                      <div className="traffic-cell-bar">
                        <span>{nf.format(r)}</span>
                        <span className="traffic-bar">
                          <i style={{ width: `${Math.max(2, (r / nodeRows.maxR) * 100)}%` }} />
                        </span>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Announced prefixes table */}
      <section className="card card-flush" style={{ marginBottom: 16 }}>
        <div className="list-item">
          <div>
            <h2>{t("sec_prefixes_title")}</h2>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
              {t("sec_prefixes_sub")}
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t("col_prefix")}</th>
                <th>{t("col_node")}</th>
                <th>{t("col_rpki")}</th>
                <th className="num">{t("col_avg_bw")}</th>
                <th className="num">{t("col_requests")}</th>
                <th>{t("col_top_asn")}</th>
                <th>{t("col_top_ip")}</th>
              </tr>
            </thead>
            <tbody>
              {prefixRows.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted" style={{ textAlign: "center", padding: 24 }}>
                    {t("empty_rows")}
                  </td>
                </tr>
              ) : (
                prefixRows.rows.map(({ p, r, b, asn, ip }) => {
                  const [asnNum, asnName] = asn ? asn[0].split("|") : ["", ""];
                  return (
                    <tr
                      key={`${p.nodeId}-${p.cidr}`}
                      className={prefixFilter === p.cidr ? "traffic-sel" : undefined}
                    >
                      <td>
                        <button
                          type="button"
                          className="traffic-linkish"
                          onClick={() => setPrefixFilter(prefixFilter === p.cidr ? "all" : p.cidr)}
                        >
                          {p.cidr}
                        </button>
                        <span className="traffic-sub">{t("origin_label", { origin: p.origin })}</span>
                      </td>
                      <td>{p.nodeLabel}</td>
                      <td>{renderRpkiStatus(p.rpki)}</td>
                      <td className="num">{formatMbps(b)}</td>
                      <td className="num">
                        <div className="traffic-cell-bar">
                          <span>{nf.format(r)}</span>
                          <span className="traffic-bar">
                            <i style={{ width: `${Math.max(2, (r / prefixRows.maxR) * 100)}%` }} />
                          </span>
                        </div>
                      </td>
                      <td>
                        {asn ? (
                          <>
                            <span className="traffic-asn">AS{asnNum}</span>
                            <span className="traffic-sub">
                              {asnName} · {formatPct(asn[1], r)}
                            </span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        {ip ? (
                          <>
                            <span className="mono">{ip[0]}</span>
                            <span className="traffic-sub">{nf.format(ip[1])} req</span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Top destination IPs + Source ASNs */}
      <div className="grid-2" style={{ marginBottom: 16 }}>
        <section className="card card-flush">
          <div className="list-item">
            <div>
              <h2>{t("sec_dst_title")}</h2>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {t("sec_dst_sub")}
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("col_dst_ip")}</th>
                  <th>{t("col_block")}</th>
                  <th className="num">{t("col_requests")}</th>
                  <th className="num">{t("col_traffic")}</th>
                </tr>
              </thead>
              <tbody>
                {dstRows.rows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted" style={{ textAlign: "center", padding: 24 }}>
                      {useSample ? t("empty_rows") : t("empty_flows_hint")}
                    </td>
                  </tr>
                ) : (
                  dstRows.rows.map((d) => (
                    <tr key={d.dst}>
                      <td className="mono">{d.dst}</td>
                      <td className="muted mono">{d.prefix}</td>
                      <td className="num">
                        <div className="traffic-cell-bar">
                          <span>{nf.format(d.req)}</span>
                          <span className="traffic-bar">
                            <i style={{ width: `${Math.max(2, (d.req / dstRows.max) * 100)}%` }} />
                          </span>
                        </div>
                      </td>
                      <td className="num">{formatBytes(d.bytes)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card card-flush">
          <div className="list-item">
            <div>
              <h2>{t("sec_asn_title")}</h2>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {t("sec_asn_sub")}
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("col_asn")}</th>
                  <th>{t("col_operator")}</th>
                  <th className="num">{t("col_requests")}</th>
                  <th className="num">{t("col_traffic")}</th>
                </tr>
              </thead>
              <tbody>
                {asnRows.rows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted" style={{ textAlign: "center", padding: 24 }}>
                      {useSample ? t("empty_rows") : t("empty_flows_hint")}
                    </td>
                  </tr>
                ) : (
                  asnRows.rows.map((a) => {
                    const topPrefix = topBy(
                      searchedFlows.filter((f) => f.asn === a.asn),
                      (f) => f.prefix
                    );
                    return (
                      <tr key={a.asn}>
                        <td>
                          <span className="traffic-asn">AS{a.asn}</span>
                        </td>
                        <td>
                          {a.name || "—"}{" "}
                          {a.cc && <span className="traffic-cc">{a.cc}</span>}
                          <span className="traffic-sub">
                            {t("top_access_label", { target: topPrefix ? topPrefix[0] : "—" })}
                          </span>
                        </td>
                        <td className="num">
                          <div className="traffic-cell-bar">
                            <span>{nf.format(a.req)}</span>
                            <span className="traffic-bar">
                              <i style={{ width: `${Math.max(2, (a.req / asnRows.max) * 100)}%` }} />
                            </span>
                          </div>
                        </td>
                        <td className="num">{formatBytes(a.bytes)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Source IPs + Source Countries */}
      <div className="grid-2">
        <section className="card card-flush">
          <div className="list-item">
            <div>
              <h2>{t("sec_src_title")}</h2>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {t("sec_src_sub")}
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("col_src_ip")}</th>
                  <th>{t("col_asn")}</th>
                  <th className="num">{t("col_requests")}</th>
                  <th className="num">{t("col_traffic")}</th>
                </tr>
              </thead>
              <tbody>
                {srcRows.rows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted" style={{ textAlign: "center", padding: 24 }}>
                      {useSample ? t("empty_rows") : t("empty_flows_hint")}
                    </td>
                  </tr>
                ) : (
                  srcRows.rows.map((s) => {
                    const topDst = topBy(
                      searchedFlows.filter((f) => f.srcIp === s.ip),
                      (f) => f.dst
                    );
                    return (
                      <tr key={s.ip}>
                        <td className="mono">
                          {s.ip}
                          <span className="traffic-sub">
                            {t("top_access_label", { target: topDst ? topDst[0] : "—" })}
                          </span>
                        </td>
                        <td>
                          <span className="traffic-asn">AS{s.asn}</span>{" "}
                          {s.cc && <span className="traffic-cc">{s.cc}</span>}
                          <span className="traffic-sub">{s.name || "—"}</span>
                        </td>
                        <td className="num">
                          <div className="traffic-cell-bar">
                            <span>{nf.format(s.req)}</span>
                            <span className="traffic-bar">
                              <i style={{ width: `${Math.max(2, (s.req / srcRows.max) * 100)}%` }} />
                            </span>
                          </div>
                        </td>
                        <td className="num">{formatBytes(s.bytes)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card card-flush">
          <div className="list-item">
            <div>
              <h2>{t("sec_cc_title")}</h2>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {t("sec_cc_sub")}
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("col_country")}</th>
                  <th className="num">{t("col_requests")}</th>
                  <th className="num">{t("col_share")}</th>
                  <th className="num">{t("col_traffic")}</th>
                </tr>
              </thead>
              <tbody>
                {ccRows.rows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted" style={{ textAlign: "center", padding: 24 }}>
                      {useSample ? t("empty_rows") : t("empty_flows_hint")}
                    </td>
                  </tr>
                ) : (
                  ccRows.rows.map((c) => {
                    const countryLabel =
                      c.cc.length === 2 && regionNames ? regionNames.of(c.cc) ?? c.cc : c.cc;
                    return (
                      <tr key={c.cc}>
                        <td>
                          <span className="traffic-cc">{c.cc}</span> {countryLabel}
                        </td>
                        <td className="num">
                          <div className="traffic-cell-bar">
                            <span>{nf.format(c.req)}</span>
                            <span className="traffic-bar">
                              <i style={{ width: `${Math.max(2, (c.req / ccRows.max) * 100)}%` }} />
                            </span>
                          </div>
                        </td>
                        <td className="num">{formatPct(c.req, totalSearchedReq)}</td>
                        <td className="num">{formatBytes(c.bytes)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
