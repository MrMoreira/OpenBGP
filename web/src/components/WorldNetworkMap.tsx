"use client";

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

const flat = (lat: number, lon: number): Point => ({
  x: ((lon + 180) / 360) * W,
  y: ((82 - lat) / 144) * H,
  visible: true,
});

// Orthographic projection; `lift` raises a point above the sphere.
function ortho(lat: number, lon: number, rot: { lat: number; lon: number }, lift = 1): Point {
  const phi = lat * DEG;
  const lam = (lon - rot.lon) * DEG;
  const phi0 = rot.lat * DEG;
  const z = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(lam);
  const x = R * lift * Math.cos(phi) * Math.sin(lam);
  const y = R * lift * (Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(lam));
  return { x: W / 2 + x, y: H / 2 - y, visible: z >= 0 || Math.hypot(x, y) > R };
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

  useEffect(() => {
    if (mode !== "globe" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      if (!paused.current && !drag.current) setRot((r) => ({ ...r, lon: ((r.lon + 540.3) % 360) - 180 }));
    }, 50);
    return () => window.clearInterval(id);
  }, [mode]);

  const pops = useMemo(
    () =>
      nodes.flatMap((node): PoP[] => {
        const geo = resolveGeoLocation(node.location);
        return geo && (region === "all" || geo.region === region)
          ? [{ node, lat: geo.lat, lon: geo.lon, label: geo.label }]
          : [];
      }),
    [nodes, region]
  );

  const links = useMemo(
    () => pops.flatMap((a, i) => pops.slice(i + 1).filter((b) => b.label !== a.label).map((b) => [a, b])).slice(0, 18),
    [pops]
  );

  if (nodes.length === 0) return null;

  const globe = mode === "globe";
  const project = (lat: number, lon: number) => (globe ? ortho(lat, lon, rot) : flat(lat, lon));
  const dots = globe ? dotPath(WORLD_DOTS.map(([lat, lon]) => ortho(lat, lon, rot))) : FLAT_DOTS;

  return (
    <section className="card stack rise" aria-label={t("title")}>
      <div className="row-between" style={{ gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2>{t("title")}</h2>
          <p className="muted" style={{ marginTop: 4, fontSize: 12.5 }}>{t("subtitle")}</p>
        </div>
        <div className="seg" role="group" aria-label={t("mode_label")}>
          {(["flat", "globe"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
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
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={t("title")}
            style={globe ? { cursor: "grab", touchAction: "none" } : undefined}
            onPointerDown={(e) => {
              if (!globe || (e.target as Element).closest(".net-pop")) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { x: e.clientX, y: e.clientY, ...rot };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d) {
                setRot({
                  lon: d.lon - (e.clientX - d.x) * 0.35,
                  lat: Math.max(-65, Math.min(65, d.lat + (e.clientY - d.y) * 0.35)),
                });
              }
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            {globe && <circle cx={W / 2} cy={H / 2} r={R} className="net-sphere" />}
            <path d={dots} className="net-dots" />

            {links.map(([a, b], i) => {
              const d = globe ? globeArc(a, b, rot) : flatArc(a, b);
              const on = active === a.node.id || active === b.node.id;
              const live = isOnline(a.node.last_seen_at) && isOnline(b.node.last_seen_at);
              return (
                <g key={`${mode}-${a.node.id}-${b.node.id}`}>
                  <path d={d} className={`net-link ${on ? "on" : ""}`} />
                  {live && !globe && (
                    <circle r={3} className="net-packet">
                      <animateMotion dur={`${2.4 + (i % 4) * 0.5}s`} repeatCount="indefinite" path={d} />
                    </circle>
                  )}
                  {live && <path d={d} className="topo-flow-wire" stroke="var(--accent-2)" strokeWidth={1.6} />}
                </g>
              );
            })}

            {pops.map(({ node, lat, lon }) => {
              const p = project(lat, lon);
              if (!p.visible) return null;
              const online = isOnline(node.last_seen_at);
              const on = active === node.id;
              return (
                <g
                  key={node.id}
                  className="net-pop"
                  transform={`translate(${p.x} ${p.y})`}
                  style={{ color: online ? "var(--ok)" : "var(--text-3)" }}
                  onPointerEnter={() => setActive(node.id)}
                  onClick={() => router.push(`/nodes/${node.id}`)}
                >
                  {online && <circle r={6} className="net-ring" />}
                  {online && <circle r={6} className="net-ring late" />}
                  <circle r={on ? 9 : 7} className="net-halo" />
                  <circle r={4} fill="currentColor" />
                  {(on || pops.length <= 6) && (
                    <text x={13} y={4} className="net-label">{node.hostname}</text>
                  )}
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
