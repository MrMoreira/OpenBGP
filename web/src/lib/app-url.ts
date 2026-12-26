import { headers } from "next/headers";

type HeaderGetter = (name: string) => string | null | undefined;

const HOST_HEADER_RE = /^(?:\[[0-9A-Fa-f:]+\]|[A-Za-z0-9.-]+)(?::[0-9]{1,5})?$/;
const FLY_APP_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// Validates an http(s) URL string (no credentials) and returns its normalized origin.
function safeHttpOrigin(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

// Validates a bare host[:port] header value and converts it to an http(s) origin.
function safeHostOrigin(rawHost: string | undefined, proto: "http" | "https"): string | null {
  const host = rawHost?.split(",")[0]?.trim();
  if (!host || !HOST_HEADER_RE.test(host)) return null;
  return safeHttpOrigin(`${proto}://${host}`);
}

function isLocalHostHeader(rawHost: string): boolean {
  const lower = rawHost.toLowerCase();
  return (
    lower === "localhost" ||
    lower.startsWith("localhost:") ||
    lower === "127.0.0.1" ||
    lower.startsWith("127.0.0.1:") ||
    lower === "[::1]" ||
    lower.startsWith("[::1]:")
  );
}

// Extracts the scheme from Cloudflare's CF-Visitor header (e.g. {"scheme":"https"}).
function parseCfVisitorProto(raw: string | null | undefined): "http" | "https" | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { scheme?: unknown };
    if (parsed.scheme === "https" || parsed.scheme === "http") return parsed.scheme;
  } catch {
    return null;
  }
  return null;
}

// Resolves a valid https origin from an env var that may be either a bare hostname or full URL.
function safeEnvOrigin(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (trimmed.includes("://")) return safeHttpOrigin(trimmed);
  return safeHostOrigin(trimmed, "https");
}

// Resolves the public panel origin cleanly across self-hosted, Vercel, Cloudflare,
// Netlify, Render, Railway, and Fly.io deployments.
// Priority: APP_URL -> x-forwarded-proto/host -> cf-visitor/host -> provider env vars
// -> fallbackOrigin -> http://localhost:3000.
export function resolveAppUrlFromHeaders(
  headerGetter: HeaderGetter,
  fallbackOrigin?: string
): string {
  const configured = safeHttpOrigin(process.env.APP_URL);
  if (configured) return configured;

  const cfVisitorProto = parseCfVisitorProto(headerGetter("cf-visitor"));
  const forwardedProtoRaw = headerGetter("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const explicitProto: "http" | "https" | null =
    forwardedProtoRaw === "http" || forwardedProtoRaw === "https"
      ? forwardedProtoRaw
      : cfVisitorProto;

  const forwardedHost = headerGetter("x-forwarded-host")?.split(",")[0]?.trim();
  if (forwardedHost) {
    const proto: "http" | "https" =
      explicitProto ?? (isLocalHostHeader(forwardedHost) ? "http" : "https");
    const origin = safeHostOrigin(forwardedHost, proto);
    if (origin) return origin;
  }

  const host = headerGetter("host")?.split(",")[0]?.trim();
  if (host) {
    const proto: "http" | "https" =
      explicitProto ?? (isLocalHostHeader(host) ? "http" : "https");
    const origin = safeHostOrigin(host, proto);
    if (origin) return origin;
  }

  // Provider-specific deployment URL environment variables.
  const vercelProd = safeEnvOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (vercelProd) return vercelProd;

  const vercelPreview = safeEnvOrigin(process.env.VERCEL_URL);
  if (vercelPreview) return vercelPreview;

  const cfPages = safeEnvOrigin(process.env.CF_PAGES_URL);
  if (cfPages) return cfPages;

  if (process.env.NETLIFY) {
    const netlifyUrl = safeEnvOrigin(process.env.URL) ?? safeEnvOrigin(process.env.DEPLOY_PRIME_URL);
    if (netlifyUrl) return netlifyUrl;
  }

  const renderUrl = safeEnvOrigin(process.env.RENDER_EXTERNAL_URL);
  if (renderUrl) return renderUrl;

  const railwayDomain = safeEnvOrigin(process.env.RAILWAY_PUBLIC_DOMAIN);
  if (railwayDomain) return railwayDomain;

  const flyApp = process.env.FLY_APP_NAME?.trim().toLowerCase();
  if (flyApp && FLY_APP_NAME_RE.test(flyApp)) {
    const flyOrigin = safeHostOrigin(`${flyApp}.fly.dev`, "https");
    if (flyOrigin) return flyOrigin;
  }

  const fallback = safeHttpOrigin(fallbackOrigin);
  if (fallback) return fallback;

  return "http://localhost:3000";
}

// Async helper for Next.js Server Components.
export async function resolveServerAppUrl(): Promise<string> {
  const store = await headers();
  return resolveAppUrlFromHeaders((name) => store.get(name));
}
