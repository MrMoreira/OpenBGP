"use client";

import { flag, usePlaces } from "./Location";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { isOnline, sessionsUp } from "@/lib/format";
import { ALL_GEO_REGIONS, resolveGeoLocation, type GeoRegion } from "@/lib/geo-locations";
import type { NodeItem } from "@/lib/panel-types";
import { WORLD_DOTS } from "@/lib/world-dots";

type PoP = { node: NodeItem; lat: number; lon: number; label: string };
type Point = { x: number; y: number; visible: boolean };

const W = 1000;
const H = 400;
const R = 188;
const DEG = Math.PI / 180;

type SiteLabelOffset = {
  dx: number;
  dy: number;
  anchor: "start" | "end";
  moved: boolean;
};

/**
 * Simple deterministic collision avoidance for SVG marker labels.
 * Works in zoomed screen pixels so close PoPs (e.g. São Paulo and Flórida Paulista)
 * never render overlapping text labels at any zoom level.
 */
function computeSiteLabelOffsets(
  entries: Array<{ key: string; x: number; y: number; text: string }>,
  zoom: number
): Map<string, SiteLabelOffset> {
  const result = new Map<string, SiteLabelOffset>();
  const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const charW = 6.6;
  const labelH = 14;
  const pad = 4;

  // Sort left-to-right, then top-to-bottom so placement stays stable across renders.
  const sorted = [...entries].sort((a, b) => a.x - b.x || a.y - b.y);
  const candidates: Array<{ dx: number; dy: number; anchor: "start" | "end"; moved: boolean }> = [
    { dx: 13, dy: 4, anchor: "start", moved: false },
    { dx: 13, dy: -12, anchor: "start", moved: true },
    { dx: 13, dy: 20, anchor: "start", moved: true },
    { dx: -13, dy: 4, anchor: "end", moved: true },
    { dx: -13, dy: -12, anchor: "end", moved: true },
    { dx: -13, dy: 20, anchor: "end", moved: true },
    { dx: 13, dy: 34, anchor: "start", moved: true },
    { dx: 13, dy: -26, anchor: "start", moved: true },
  ];

  for (const entry of sorted) {
    const w = Math.max(42, entry.text.length * charW);
    const sx = entry.x * zoom;
    const sy = entry.y * zoom;

    const boxFor = (c: (typeof candidates)[number]) => {
      const x1 = c.anchor === "start" ? sx + c.dx : sx + c.dx - w;
      return { x1, y1: sy + c.dy - labelH + 3, x2: x1 + w, y2: sy + c.dy + 3 };
    };

    const overlaps = (b: ReturnType<typeof boxFor>) =>
      placed.some(
        (p) => !(b.x2 + pad < p.x1 || b.x1 - pad > p.x2 || b.y2 + pad < p.y1 || b.y1 - pad > p.y2)
      );

    let chosen = candidates[0];
    for (const candidate of candidates) {
      if (!overlaps(boxFor(candidate))) {
        chosen = candidate;
        break;
      }
    }

    placed.push(boxFor(chosen));
    result.set(entry.key, chosen);
  }

  return result;
}

/** Projects geographic lat/lon to 2D equirectangular coordinates for the flat map. */
const flat = (lat: number, lon: number): Point => ({
  x: ((lon + 180) / 360) * W,
  y: ((82 - lat) / 144) * H,
  visible: true,
});

/** Orthographic projection onto the 3D globe; `lift` raises a point above the surface. */
function ortho(lat: number, lon: number, rot: { lat: number; lon: number }, lift = 1): Point {
  const phi = lat * DEG;
  const lam = (lon - rot.lon) * DEG;
  const phi0 = rot.lat * DEG;
  const z = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(lam);
  const x = R * lift * Math.cos(phi) * Math.sin(lam);
  const y = R * lift * (Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(lam));
  return { x: W / 2 + x, y: H / 2 - y, visible: z >= 0 || Math.hypot(x, y) > R };
}

function regionOf(lat: number, lon: number): GeoRegion {
  if (lon < -30) return lat > 13 ? "na" : "sa";
  if (lon > 110 && lat < -8) return "oc";
  if (lon > -25 && lon < 45 && lat > 35) return "eu";
  if (lon > -25 && lon < 52 && lat <= 35) return lon > 34 && lat > 12 ? "as" : "af";
  return "as";
}

// Zero-length segments drawn with round caps: thousands of dots in a single path.
const dotPath = (points: Point[]) =>
  points.map((p) => (p.visible ? `M${p.x.toFixed(1)} ${p.y.toFixed(1)}h0` : "")).join("");

const FLAT_DOTS = dotPath(WORLD_DOTS.map(([lat, lon]) => flat(lat, lon)));

function flatArc(a: PoP, b: PoP): string {
  const p = flat(a.lat, a.lon);
  const q = flat(b.lat, b.lon);
  const lift = Math.min(110, Math.hypot(q.x - p.x, q.y - p.y) * 0.28);
  return `M${p.x} ${p.y}Q${(p.x + q.x) / 2} ${(p.y + q.y) / 2 - lift} ${q.x} ${q.y}`;
}

// Raised great-circle route (spherical interpolation), split where it passes behind the globe.
function globeArc(a: PoP, b: PoP, rot: { lat: number; lon: number }): string {
  const vec = (p: PoP) => [
    Math.cos(p.lat * DEG) * Math.cos(p.lon * DEG),
    Math.cos(p.lat * DEG) * Math.sin(p.lon * DEG),
    Math.sin(p.lat * DEG),
  ];
  const u = vec(a);
  const v = vec(b);
  const angle = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])));
  if (angle < 0.001) return "";
  let d = "";
  let pen = "M";
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const [x, y, z] = u.map((c, k) => (Math.sin((1 - t) * angle) * c + Math.sin(t * angle) * v[k]) / Math.sin(angle));
    const p = ortho(Math.asin(z) / DEG, Math.atan2(y, x) / DEG, rot, 1 + Math.sin(Math.PI * t) * 0.22);
    if (p.visible) d += `${pen}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    pen = p.visible ? "L" : "M";
  }
  return d;
}

// Animated PoP network map (flat or globe), pure SVG and browser-side.
export default function WorldNetworkMap({ nodes }: { nodes: NodeItem[] }) {
  const router = useRouter();
  const t = useTranslations("worldmap");
  const [mode, setMode] = useState<"flat" | "globe">("flat");
  const [region, setRegion] = useState<"all" | GeoRegion>("all");
  const [active, setActive] = useState<string | null>(null);
  const [rot, setRot] = useState({ lat: 14, lon: -40 });
  const drag = useRef<{ x: number; y: number; lat: number; lon: number } | null>(null);
  const paused = useRef(false);
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState({ z: 1, x: W / 2, y: H / 2 });
  const zoom = view.z;

  const clamp = (z: number, x: number, y: number) => ({
    z,
    x: Math.max(W / z / 2, Math.min(W - W / z / 2, x)),
    y: Math.max(H / z / 2, Math.min(H - H / z / 2, y)),
  });
  const zoomBy = (factor: number, x?: number, y?: number) =>
    setView((v) => clamp(Math.max(1, Math.min(8, v.z * factor)), x ?? v.x, y ?? v.y));

  // Ctrl + wheel (or trackpad pinch) zooms; a plain wheel keeps scrolling the page.
  useEffect(() => {
    const el = svg.current;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2);
    };
    el?.addEventListener("wheel", onWheel, { passive: false });
    return () => el?.removeEventListener("wheel", onWheel);
  }, [nodes.length]);

  useEffect(() => {
    if (mode !== "globe" || zoom > 1 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      if (!paused.current && !drag.current) setRot((r) => ({ ...r, lon: ((r.lon + 540.3) % 360) - 180 }));
    }, 50);
    return () => window.clearInterval(id);
  }, [mode, zoom]);

  const places = usePlaces(nodes.map((node) => node.location));

  const pops = useMemo(
    () =>
      nodes.flatMap((node): PoP[] => {
        const place = places[node.location.trim()];
        const geo = place
          ? { lat: place.lat, lon: place.lon, label: `${flag(place.country)} ${place.city}`, region: regionOf(place.lat, place.lon) }
          : resolveGeoLocation(node.location);
        return geo && (region === "all" || geo.region === region)
          ? [{ node, lat: geo.lat, lon: geo.lon, label: geo.label }]
          : [];
      }),
    [nodes, region, places]
  );

  if (nodes.length === 0) return null;

  const globe = mode === "globe";
  const project = (lat: number, lon: number) => (globe ? ortho(lat, lon, rot) : flat(lat, lon));
  const dots = globe ? dotPath(WORLD_DOTS.map(([lat, lon]) => ortho(lat, lon, rot))) : FLAT_DOTS;
  // Markers closer than this on screen merge; zooming in splits them again.
  const sites: PoP[][] = [];
  for (const pop of pops) {
    const p = project(pop.lat, pop.lon);
    const near = sites.find((site) => {
      const q = project(site[0].lat, site[0].lon);
      return Math.hypot(q.x - p.x, q.y - p.y) < 28 / zoom;
    });
    if (near) near.push(pop);
    else sites.push([pop]);
  }
  const links = sites.flatMap((a, i) => sites.slice(i + 1).map((b) => [a, b])).slice(0, 18);

  // Compute collision-avoided label offsets for all currently visible markers.
  const labelOffsets = computeSiteLabelOffsets(
    sites.flatMap((site) => {
      const { node, lat, lon, label } = site[0];
      const p = project(lat, lon);
      if (!p.visible) return [];
      const text = site.length === 1 ? node.hostname : `${label} · ${site.length}`;
      return [{ key: label, x: p.x, y: p.y, text }];
    }),
    zoom
  );

  return (
    <section className="card stack rise" aria-label={t("title")}>
      <div className="row-between" style={{ gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2>{t("title")}</h2>
          <p className="muted" style={{ marginTop: 4, fontSize: 12.5 }}>{t("subtitle")}</p>
        </div>
        <div className="seg" role="group" aria-label={t("mode_label")}>
          {(["flat", "globe"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); setView({ z: 1, x: W / 2, y: H / 2 }); }}>
              {t(`mode_${m}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="chips">
        {(["all", ...ALL_GEO_REGIONS] as const).map((r) => (
          <button key={r} type="button" className="chip" aria-pressed={region === r} onClick={() => setRegion(r)}>
            {r === "all" ? t("filter_all") : t(`region_${r}`)}
          </button>
        ))}
      </div>

      <div className="net-layout">
        <div
          className="net-stage"
          onPointerEnter={() => (paused.current = true)}
          onPointerLeave={() => {
            paused.current = false;
            setActive(null);
          }}
        >
          <div className="net-zoom">
            <button type="button" aria-label={t("zoom_in")} title={t("zoom_in")} onClick={() => zoomBy(1.6)}>+</button>
            <button type="button" aria-label={t("zoom_out")} title={t("zoom_out")} onClick={() => zoomBy(1 / 1.6)}>−</button>
            <button type="button" aria-label={t("zoom_reset")} title={t("zoom_reset")} onClick={() => setView({ z: 1, x: W / 2, y: H / 2 })}>⟲</button>
          </div>
          <svg
            ref={svg}
            viewBox={`${view.x - W / zoom / 2} ${view.y - H / zoom / 2} ${W / zoom} ${H / zoom}`}
            role="img"
            aria-label={t("title")}
            style={globe || zoom > 1 ? { cursor: "grab", touchAction: "none" } : undefined}
            onPointerDown={(e) => {
              if ((!globe && zoom === 1) || (e.target as Element).closest(".net-pop")) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { x: e.clientX, y: e.clientY, ...(globe ? rot : { lat: view.y, lon: view.x }) };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d && !globe) {
                const unit = W / zoom / e.currentTarget.getBoundingClientRect().width;
                setView(clamp(zoom, d.lon - (e.clientX - d.x) * unit, d.lat - (e.clientY - d.y) * unit));
              } else if (d) {
                setRot({
                  lon: d.lon - ((e.clientX - d.x) * 0.35) / zoom,
                  lat: Math.max(-65, Math.min(65, d.lat + ((e.clientY - d.y) * 0.35) / zoom)),
                });
              }
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            {globe && <circle cx={W / 2} cy={H / 2} r={R} className="net-sphere" />}
            <path d={dots} className="net-dots" style={{ strokeWidth: 3 / Math.sqrt(zoom) }} />

            {links.map(([from, to], i) => {
              const a = from[0];
              const b = to[0];
              const d = globe ? globeArc(a, b, rot) : flatArc(a, b);
              const on = [...from, ...to].some((p) => p.node.id === active);
              const live = [from, to].every((site) => site.some((p) => isOnline(p.node.last_seen_at)));
              return (
                <g key={`${mode}-${a.label}-${b.label}`}>
                  <path d={d} className={`net-link ${on ? "on" : ""}`} />
                  {live && !globe && (
                    <circle r={3 / zoom} className="net-packet">
                      <animateMotion dur={`${2.4 + (i % 4) * 0.5}s`} repeatCount="indefinite" path={d} />
                    </circle>
                  )}
                  {live && <path d={d} className="topo-flow-wire" stroke="var(--accent-2)" strokeWidth={1.6} />}
                </g>
              );
            })}

            {sites.map((site) => {
              const { node, lat, lon, label } = site[0];
              const p = project(lat, lon);
              if (!p.visible) return null;
              const online = site.some((item) => isOnline(item.node.last_seen_at));
              const on = site.some((item) => item.node.id === active);
              const single = site.length === 1;
              return (
                <g
                  key={label}
                  className="net-pop"
                  transform={`translate(${p.x} ${p.y}) scale(${1 / zoom})`}
                  style={{ color: online ? "var(--ok)" : "var(--text-3)" }}
                  onPointerEnter={() => setActive(node.id)}
                  onClick={() => {
                    // A cluster zooms in first; nodes in the very same spot open the list.
                    if (single) router.push(`/nodes/${node.id}`);
                    else if (zoom < 8 && !globe) zoomBy(2.5, p.x, p.y);
                    else router.push("/nodes");
                  }}
                >
                  {online && <circle r={6} className="net-ring" />}
                  {online && <circle r={6} className="net-ring late" />}
                  <circle r={on ? 9 : 7} className="net-halo" />
                  <circle r={4} fill="currentColor" />
                  {(on || sites.length <= 6) && (() => {
                    const offset = labelOffsets.get(label) ?? { dx: 13, dy: 4, anchor: "start" as const, moved: false };
                    return (
                      <>
                        {offset.moved && (
                          <line
                            x1={0}
                            y1={0}
                            x2={offset.anchor === "end" ? offset.dx + 3 : offset.dx - 3}
                            y2={offset.dy - 3}
                            stroke="var(--line-strong)"
                            strokeWidth={0.9}
                          />
                        )}
                        <text x={offset.dx} y={offset.dy} textAnchor={offset.anchor} className="net-label">
                          {single ? node.hostname : `${label} · ${site.length}`}
                        </text>
                      </>
                    );
                  })()}
                </g>
              );
            })}
          </svg>
        </div>

        <ul className="net-rail">
          {pops.map(({ node, label }) => (
            <li key={node.id}>
              <Link
                href={`/nodes/${node.id}`}
                className={active === node.id ? "on" : ""}
                onPointerEnter={() => setActive(node.id)}
                onFocus={() => setActive(node.id)}
              >
                <span className={`dot ${isOnline(node.last_seen_at) ? "dot-ok dot-live" : ""}`} />
                <strong>{node.hostname}</strong>
                <span className="muted">{label}</span>
                <span className="faint">
                  {t("tooltip_sessions", { up: sessionsUp(node), total: node.sessions.length })}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>

      {pops.length === 0 && <p className="muted" style={{ fontSize: 12.5 }}>{t("empty_region")}</p>}
      {globe && <p className="faint" style={{ fontSize: 11.5, textAlign: "center" }}>{t("globe_hint")}</p>}
    </section>
  );
}
