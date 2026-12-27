// Small formatting helpers shared by server and client components.
import type { NodeItem } from "./panel-types";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// Relative time ("5 minutes ago") that switches to an absolute date after a week,
// so old timestamps never read like "340 days ago".
export function relativeTime(iso: string | null | undefined, locale: string, now = Date.now()): string | null {
  if (!iso) return null;
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;
  const diff = then - now; // negative = past
  const abs = Math.abs(diff);
  if (abs > WEEK_MS) {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(then);
  }
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (abs < 45_000) return rtf.format(0, "second");
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), "minute");
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), "hour");
  return rtf.format(Math.round(diff / 86_400_000), "day");
}

// A node counts as online when its agent was seen within the last two minutes.
export function isOnline(iso: string | null | undefined, now = Date.now()): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return !Number.isNaN(t) && now - t < 120_000;
}

export function initials(email: string): string {
  return (email.split("@")[0] || "?").slice(0, 2);
}

export function localPart(email: string): string {
  return email.split("@")[0] || email;
}

// Splits multi-line or comma-separated prefixes into clean items.
export function splitLinesOrCommas(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

// Splits communities one per line ("64515,100") without breaking the comma inside a pair.
export function splitCommunityLines(raw: string): string[] {
  return raw
    .split(/\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function sessionsUp(node: NodeItem): number {
  return node.sessions.filter((s) => s.code === "SESSION_ESTABLISHED").length;
}

// A node needs attention when the last apply failed or any reported session is down.
export function needsAttention(node: NodeItem): boolean {
  return node.status === "failed" || node.sessions.some((s) => s.code !== "SESSION_ESTABLISHED");
}

export function groupNodesByLocation(nodes: NodeItem[]): Array<{ key: string; items: NodeItem[] }> {
  const buckets = new Map<string, NodeItem[]>();
  for (const node of nodes) {
    const key = node.location.trim();
    buckets.set(key, [...(buckets.get(key) ?? []), node]);
  }
  return Array.from(buckets.keys())
    .sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    .map((key) => ({ key, items: buckets.get(key) ?? [] }));
}

// "São Paulo, São Paulo, BR · GRU" -> "São Paulo · GRU" for tight spaces.
export function shortLocation(location: string): string {
  const [place, code] = location.split("·").map((v) => v.trim());
  return [place?.split(",")[0], code].filter(Boolean).join(" · ");
}
