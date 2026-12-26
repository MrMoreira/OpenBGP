import { headers } from "next/headers";

type HeaderGetter = (name: string) => string | null | undefined;

const HOST_HEADER_RE = /^(?:\[[0-9A-Fa-f:]+\]|[A-Za-z0-9.-]+)(?::[0-9]{1,5})?$/;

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

// Resolves the public panel origin cleanly across self-hosted and Vercel deployments.
// Priority: APP_URL -> x-forwarded-proto/host -> host -> VERCEL_PROJECT_PRODUCTION_URL
// -> VERCEL_URL -> fallbackOrigin -> http://localhost:3000.
export function resolveAppUrlFromHeaders(
  headerGetter: HeaderGetter,
  fallbackOrigin?: string
): string {
  const configured = safeHttpOrigin(process.env.APP_URL);
  if (configured) return configured;

  const forwardedHost = headerGetter("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProtoRaw = headerGetter("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwardedHost) {
    const proto: "http" | "https" =
      forwardedProtoRaw === "http" || forwardedProtoRaw === "https"
        ? forwardedProtoRaw
        : isLocalHostHeader(forwardedHost)
          ? "http"
          : "https";
    const origin = safeHostOrigin(forwardedHost, proto);
    if (origin) return origin;
  }

  const host = headerGetter("host")?.split(",")[0]?.trim();
  if (host) {
    const proto: "http" | "https" = isLocalHostHeader(host) ? "http" : "https";
    const origin = safeHostOrigin(host, proto);
    if (origin) return origin;
  }

  const vercelProd = safeHostOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL, "https");
  if (vercelProd) return vercelProd;

  const vercelPreview = safeHostOrigin(process.env.VERCEL_URL, "https");
  if (vercelPreview) return vercelPreview;

  const fallback = safeHttpOrigin(fallbackOrigin);
  if (fallback) return fallback;

  return "http://localhost:3000";
}

// Async helper for Next.js Server Components.
export async function resolveServerAppUrl(): Promise<string> {
  const store = await headers();
  return resolveAppUrlFromHeaders((name) => store.get(name));
}
