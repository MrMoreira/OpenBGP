# ▲ Vercel

Zero-ops hosting. Serverless has no persistent disk, so the database is a remote libSQL (Turso, free tier available).

## Steps

1. **Create the database** (Turso CLI):
   ```bash
   turso db create openbgp
   turso db show openbgp --url            # -> DATABASE_URL (libsql://...)
   turso db tokens create openbgp         # -> DATABASE_AUTH_TOKEN
   ```
2. In Vercel: **Add New → Project** and import your OpenBGP repo.
3. Set **Root Directory** to `web`. Framework preset: **Next.js** (auto-detected).
4. Add **Environment Variables**:
   - `APP_URL` = *(optional)* your Vercel/custom domain with `https://` — auto-detected from forwarded headers / `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL` when unset
   - `DATABASE_URL` and `DATABASE_AUTH_TOKEN` from step 1
   - `LONGPOLL_SECONDS` = `0`
   - `CONTROL_PLANE_TOKEN` = a unique output from `openssl rand -hex 32`
   - `DATA_ENCRYPTION_KEY` = a unique output from `openssl rand -base64 32`
5. **Deploy.**

## ⏱️ Polling and function time

Vercel Functions (Fluid compute) default to 300 s on every plan, so even a long-poll would fit. We still recommend `LONGPOLL_SECONDS=0`: with serverless you pay for each request and for time spent waiting, so it is cheaper to answer immediately and let the **agent** sleep between polls.

On the VPS, set a longer interval in `/etc/openbgp/agent.env`:

```
OPENBGP_POLL_INTERVAL=20
```

If you do enable long-polling, raise the limit in the route handler:

```ts
// web/src/app/api/v1/nodes/[id]/desired/route.ts
export const maxDuration = 30;
```

The API creates the initial schema on first connection. Keep the encryption key backed up alongside the database; losing it prevents the control plane from reading stored desired states.
