"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { isOnline, relativeTime } from "@/lib/format";
import { Icon, type IconName } from "./Icon";

// ----- API helper: calls the panel API and turns error codes into translated messages -----
export type ApiResult = { ok: boolean; status: number; data: Record<string, any>; message: string | null };

export function useApi() {
  const tErr = useTranslations("errors");

  const translate = useCallback(
    (code: unknown): string => {
      const key = typeof code === "string" && code ? code : "SERVICE_UNAVAILABLE";
      return tErr.has(key) ? tErr(key) : key;
    },
    [tErr]
  );

  const call = useCallback(
    async (url: string, method = "GET", body?: unknown): Promise<ApiResult> => {
      try {
        const res = await fetch(url, {
          method,
          cache: "no-store",
          headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
        return { ok: res.ok, status: res.status, data, message: res.ok ? null : translate(data.code) };
      } catch {
        return { ok: false, status: 0, data: {}, message: translate("SERVICE_UNAVAILABLE") };
      }
    },
    [translate]
  );

  return { call, translate };
}

// ----- Status pill for a node's last apply result -----
export function StatusPill({ status }: { status: string }) {
  const t = useTranslations("dashboard");
  if (status === "applied") return <span className="pill pill-ok">{t("status_applied")}</span>;
  if (status === "failed") return <span className="pill pill-bad">{t("status_failed")}</span>;
  return <span className="pill pill-warn">{t("status_pending")}</span>;
}

// ----- Relative time, switching to an absolute date after a week -----
export function TimeAgo({ iso, fallback }: { iso: string | null | undefined; fallback?: string }) {
  const locale = useLocale();
  const label = relativeTime(iso, locale);
  if (!label) return <span>{fallback ?? "—"}</span>;
  return (
    <time dateTime={iso ?? undefined} suppressHydrationWarning>
      {label}
    </time>
  );
}

// ----- "Agent online" dot (pulses only while the agent is actually reporting) -----
export function LiveDot({ lastSeen }: { lastSeen: string | null }) {
  const [online, setOnline] = useState(false);
  useEffect(() => setOnline(isOnline(lastSeen)), [lastSeen]);
  return <span className={`dot ${online ? "dot-ok dot-live" : ""}`} aria-hidden="true" />;
}

// ----- Copy to clipboard with a brief confirmation -----
export function CopyButton({ text, className = "btn btn-secondary btn-sm" }: { text: string; className?: string }) {
  const t = useTranslations("common");
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard API can be unavailable on non-HTTPS origins.
    }
  }

  return (
    <button type="button" className={className} onClick={copy}>
      <Icon name={copied ? "check" : "copy"} size={14} />
      {copied ? t("copied") : t("copy")}
    </button>
  );
}

// ----- Empty state -----
export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: IconName;
  title: string;
  body?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <span className="stat-icon">
        <Icon name={icon} size={20} />
      </span>
      <h2>{title}</h2>
      {body && <p>{body}</p>}
      {action}
    </div>
  );
}

// ----- Keeps server-rendered data fresh while the tab is visible -----
export function AutoRefresh({ seconds = 15 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}
