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
      CF_PAGES_URL: undefined,
      NETLIFY: undefined,
      URL: undefined,
      DEPLOY_PRIME_URL: undefined,
      RENDER_EXTERNAL_URL: undefined,
      RAILWAY_PUBLIC_DOMAIN: undefined,
      FLY_APP_NAME: undefined,
    },
    () => {
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({})),
        "https://open-bgp-preview.vercel.app"
      );
    }
  );

  // 6. Cloudflare cf-visitor header and provider env vars.
  withEnv(
    {
      APP_URL: undefined,
      VERCEL_PROJECT_PRODUCTION_URL: undefined,
      VERCEL_URL: undefined,
      CF_PAGES_URL: undefined,
      NETLIFY: undefined,
      URL: undefined,
      DEPLOY_PRIME_URL: undefined,
      RENDER_EXTERNAL_URL: undefined,
      RAILWAY_PUBLIC_DOMAIN: undefined,
      FLY_APP_NAME: undefined,
    },
    () => {
      assert.equal(
        resolveAppUrlFromHeaders(
          makeHeaders({
            "cf-visitor": '{"scheme":"https"}',
            host: "openbgp.workers.dev",
          })
        ),
        "https://openbgp.workers.dev"
      );
      assert.equal(
        resolveAppUrlFromHeaders(
          makeHeaders({
            "cf-visitor": '{"scheme":"http"}',
            host: "dev.openbgp.local:8787",
          })
        ),
        "http://dev.openbgp.local:8787"
      );
    }
  );

  withEnv(
    {
      APP_URL: undefined,
      VERCEL_PROJECT_PRODUCTION_URL: undefined,
      VERCEL_URL: undefined,
      CF_PAGES_URL: "https://openbgp.pages.dev",
    },
    () => {
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({})),
        "https://openbgp.pages.dev"
      );
    }
  );

  withEnv(
    {
      APP_URL: undefined,
      VERCEL_PROJECT_PRODUCTION_URL: undefined,
      VERCEL_URL: undefined,
      CF_PAGES_URL: undefined,
      NETLIFY: "true",
      URL: "https://openbgp.netlify.app",
      DEPLOY_PRIME_URL: "https://deploy-preview-1--openbgp.netlify.app",
    },
    () => {
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({})),
        "https://openbgp.netlify.app"
      );
    }
  );

  withEnv(
    {
      APP_URL: undefined,
      VERCEL_PROJECT_PRODUCTION_URL: undefined,
      VERCEL_URL: undefined,
      CF_PAGES_URL: undefined,
      NETLIFY: undefined,
      RENDER_EXTERNAL_URL: "https://openbgp.onrender.com",
    },
    () => {
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({})),
        "https://openbgp.onrender.com"
      );
    }
  );

  withEnv(
    {
      APP_URL: undefined,
      VERCEL_PROJECT_PRODUCTION_URL: undefined,
      VERCEL_URL: undefined,
      CF_PAGES_URL: undefined,
      NETLIFY: undefined,
      RENDER_EXTERNAL_URL: undefined,
      RAILWAY_PUBLIC_DOMAIN: "openbgp-production.up.railway.app",
    },
    () => {
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({})),
        "https://openbgp-production.up.railway.app"
      );
    }
  );

  withEnv(
    {
      APP_URL: undefined,
      VERCEL_PROJECT_PRODUCTION_URL: undefined,
      VERCEL_URL: undefined,
      CF_PAGES_URL: undefined,
      NETLIFY: undefined,
      RENDER_EXTERNAL_URL: undefined,
      RAILWAY_PUBLIC_DOMAIN: undefined,
      FLY_APP_NAME: "openbgp-panel",
    },
    () => {
      assert.equal(
        resolveAppUrlFromHeaders(makeHeaders({})),
        "https://openbgp-panel.fly.dev"
      );
    }
  );

  // 7. fallbackOrigin and final localhost default.
  withEnv(
    {
      APP_URL: undefined,
      VERCEL_PROJECT_PRODUCTION_URL: undefined,
      VERCEL_URL: undefined,
      CF_PAGES_URL: undefined,
      NETLIFY: undefined,
      URL: undefined,
      DEPLOY_PRIME_URL: undefined,
      RENDER_EXTERNAL_URL: undefined,
      RAILWAY_PUBLIC_DOMAIN: undefined,
      FLY_APP_NAME: undefined,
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
