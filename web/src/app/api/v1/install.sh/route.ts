import { buildInstallScript } from "@/lib/install-templates";

// Serves a POSIX shell installer pre-configured with this panel's public APP_URL.
// Safe to fetch over HTTPS: contains no secrets; callers optionally pass OPENBGP_TOKEN via env.
export async function GET(request: Request) {
  const configuredUrl = process.env.APP_URL?.trim();
  const origin = configuredUrl || new URL(request.url).origin;
  const script = buildInstallScript({
    appUrl: origin,
    releaseBaseUrl: process.env.OPENBGP_RELEASE_BASE,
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
