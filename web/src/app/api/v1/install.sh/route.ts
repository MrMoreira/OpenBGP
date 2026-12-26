import { buildInstallScript } from "@/lib/install-templates";

// Validates an http(s) URL string and returns its normalized origin (no path/query/credentials).
function safeHttpOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

// Resolves the public panel origin safely for self-hosted and serverless (e.g. Vercel) deployments.
function resolvePublicOrigin(request: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    const origin = safeHttpOrigin(configured);
    if (origin) return origin;
  }

  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwardedHost && /^[A-Za-z0-9.-]+(?::[0-9]{1,5})?$/.test(forwardedHost)) {
    const proto = forwardedProto === "https" || forwardedProto === "http" ? forwardedProto : "https";
    const origin = safeHttpOrigin(`${proto}://${forwardedHost}`);
    if (origin) return origin;
  }

  return new URL(request.url).origin;
}

// Validates an optional OPENBGP_RELEASE_BASE URL so it cannot inject shell characters.
function safeReleaseBaseUrl(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    if (parsed.username || parsed.password) return undefined;
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return undefined;
  }
}

// Serves a POSIX shell installer pre-configured with this panel's public APP_URL.
// Safe to fetch over HTTPS: contains no secrets; callers pass OPENBGP_TOKEN via env.
export async function GET(request: Request) {
  const origin = resolvePublicOrigin(request);
  const script = buildInstallScript({
    appUrl: origin,
    releaseBaseUrl: safeReleaseBaseUrl(process.env.OPENBGP_RELEASE_BASE),
  });

  return new Response(script + "\n", {
    status: 200,
    headers: {
      "Content-Type": "text/x-shellscript; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
