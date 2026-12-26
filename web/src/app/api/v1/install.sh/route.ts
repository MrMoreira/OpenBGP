import { resolveAppUrlFromHeaders } from "@/lib/app-url";
import { buildInstallScript } from "@/lib/install-templates";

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
  const origin = resolveAppUrlFromHeaders(
    (name) => request.headers.get(name),
    new URL(request.url).origin
  );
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
