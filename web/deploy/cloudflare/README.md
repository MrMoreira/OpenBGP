# ☁️ Cloudflare Workers

Edge hosting with a generous free tier. Workers have **no filesystem and no persistent disk**, which is why the panel keeps languages compiled in and uses a remote libSQL database (Turso).

> ℹ️ Cloudflare now recommends **vinext** for *new* Next.js apps and keeps the **OpenNext adapter** for maintaining existing ones. See the official guide: https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/ . The files below use the OpenNext adapter (documented and stable). If you prefer vinext, follow Cloudflare's guide and keep the same environment variables.

## Steps

1. Create the database in Turso (same as the Vercel guide) and note `DATABASE_URL` and `DATABASE_AUTH_TOKEN`.
2. Install the adapter in `web/`:
   ```bash
   npm i @opennextjs/cloudflare@latest
   npm i -D wrangler@latest
   ```
3. Copy the templates from this folder into `web/`:
   ```bash
   cp deploy/cloudflare/wrangler.jsonc.example wrangler.jsonc
   cp deploy/cloudflare/open-next.config.ts.example open-next.config.ts
   ```
   Set `compatibility_date` in `wrangler.jsonc` to today's date.
4. Add scripts to `web/package.json`:
   ```json
   {
     "scripts": {
       "preview": "opennextjs-cloudflare build && opennextjs-cloudflare preview",
       "deploy": "opennextjs-cloudflare build && opennextjs-cloudflare deploy"
     }
   }
   ```
5. Add secrets (never put them in `wrangler.jsonc`):
   ```bash
   npx wrangler secret put DATABASE_AUTH_TOKEN
   npx wrangler secret put CONTROL_PLANE_TOKEN
   npx wrangler secret put DATA_ENCRYPTION_KEY
   ```
   Non-secret values (`DATABASE_URL`, `LONGPOLL_SECONDS`) go in the `vars` block of `wrangler.jsonc`. `APP_URL` is **optional** — the panel auto-detects its public origin from request headers (`x-forwarded-proto`/`x-forwarded-host`, `cf-visitor`, `host`) and provider env vars (`CF_PAGES_URL`). Set `APP_URL` only if you want to pin a canonical custom domain.
6. Test in the Workers runtime, then deploy:
   ```bash
   npm run preview
   npm run deploy
   ```

## Troubleshooting: Error `10143` (`WORKER_SELF_REFERENCE`)

If deploying fails with:

```text
Service binding 'WORKER_SELF_REFERENCE' references Worker 'openbgp-web' which was not found. [code: 10143]
```

Cloudflare/OpenNext auto-generated the `WORKER_SELF_REFERENCE` service binding from `web/package.json` (`"name": "openbgp-web"`) while your Worker script is named `openbgp` (or another custom name).

**Fix:** ensure `wrangler.jsonc` sets both `"name"` and `services[].service` to the **exact same Worker name** that exists in your Cloudflare account:

```jsonc
{
  "name": "openbgp",
  "services": [
    { "binding": "WORKER_SELF_REFERENCE", "service": "openbgp" }
  ]
}
```

## ⏱️ Polling and request count

Use `LONGPOLL_SECONDS=0` and make agents poll less often (`OPENBGP_POLL_INTERVAL=20` or `30`). Request quotas depend on your Cloudflare plan, so do the math: a node polling every 30 s makes about 2,880 requests per day. Check the current Workers limits in the Cloudflare docs before adding many nodes on the free plan.

## ⚠️ Rules the code must respect on Workers

- No `node:fs` or other filesystem access at runtime.
- No reliance on in-memory state between requests.
- Use the edge-compatible `@libsql/client` export for remote database connections; never configure a `file:` URL on Workers.
