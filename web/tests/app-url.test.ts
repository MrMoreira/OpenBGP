import test from "node:test";
import assert from "node:assert/strict";
import { resolveAppUrlFromHeaders } from "@/lib/app-url";

function makeHeaders(map: Record<string, string>) {
  const normalized = new Map(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]));
  return (name: string) => normalized.get(name.toLowerCase()) ?? null;
}

function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const previous: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    previous[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("resolveAppUrlFromHeaders honors priority order safely", () => {
  // 1. APP_URL takes top priority and strips trailing slashes/paths to origin.
  withEnv(
    {
      APP_URL: "https://panel.example.com/",
      VERCEL_PROJECT_PRODUCTION_URL: "open-bgp.vercel.app",
      VERCEL_URL: "open-bgp-git-main.vercel.app",
    },
    () => {
      assert.equal(
        resolveAppUrlFromHeaders(
          makeHeaders({
            "x-forwarded-proto": "https",
            "x-forwarded-host": "other.example.com",
            host: "localhost:3000",
          })
        ),
        "https://panel.example.com"
      );
    }
  );

  // 2. Forwarded headers (comma-separated) take priority when APP_URL is unset.
  withEnv(
    {
      APP_URL: undefined,
      VERCEL_PROJECT_PRODUCTION_URL: "fallback-prod.vercel.app",
      VERCEL_URL: "fallback-preview.vercel.app",
    },
    () => {
      assert.equal(
        resolveAppUrlFromHeaders(
          makeHeaders({
            "x-forwarded-proto": "https, http",
            "x-forwarded-host": "open-bgp.vercel.app, internal.local",
          })
        ),
        "https://open-bgp.vercel.app"
      );

      // Invalid forwarded host is ignored in favor of host header.
      assert.equal(
        resolveAppUrlFromHeaders(
          makeHeaders({
            "x-forwarded-proto": "https",
            "x-forwarded-host": "bad host/path",
            host: "bgp.example.org",
          })
        ),
        "https://bgp.example.org"
      );

      // 3. host header uses http for localhost/127.0.0.1 and https otherwise.
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({ host: "localhost:3000" })),
        "http://localhost:3000"
      );
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({ host: "127.0.0.1:4000" })),
        "http://127.0.0.1:4000"
      );
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({ host: "open-bgp.vercel.app" })),
        "https://open-bgp.vercel.app"
      );

      // 4. VERCEL_PROJECT_PRODUCTION_URL when no host headers exist.
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({})),
        "https://fallback-prod.vercel.app"
      );
    }
  );

  // 5. VERCEL_URL fallback.
  withEnv(
    {
      APP_URL: undefined,
      VERCEL_PROJECT_PRODUCTION_URL: undefined,
      VERCEL_URL: "open-bgp-preview.vercel.app",
    },
    () => {
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({})),
        "https://open-bgp-preview.vercel.app"
      );
    }
  );

  // 6. fallbackOrigin and final localhost default.
  withEnv(
    {
      APP_URL: undefined,
      VERCEL_PROJECT_PRODUCTION_URL: undefined,
      VERCEL_URL: undefined,
    },
    () => {
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({}), "https://custom.origin.example"),
        "https://custom.origin.example"
      );
      assert.equal(resolveAppUrlFromHeaders(makeHeaders({})), "http://localhost:3000");
    }
  );
});
