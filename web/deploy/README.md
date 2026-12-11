# 🚀 Deploying the panel

The panel is **one Next.js app** that runs the same everywhere. Each target has its own folder:

| Folder | Target | Database | Agent polling | Best for |
|---|---|---|---|---|
| [`local/`](local/) | Your machine | SQLite file | long-poll | Development, trying it out |
| [`docker/`](docker/) | Any VPS / server | SQLite on a volume | long-poll | Self-hosting, lightest option |
| [`coolify/`](coolify/) | Coolify | SQLite on a volume | long-poll | Self-hosting with a UI, auto-deploy from Git |
| [`vercel/`](vercel/) | Vercel | Turso (libSQL) | short (`LONGPOLL_SECONDS=0`) | Zero-ops hosting |
| [`cloudflare/`](cloudflare/) | Cloudflare Workers | Turso (libSQL) | short (`LONGPOLL_SECONDS=0`) | Edge hosting, free tier |

## 🪶 Why it stays light

- **One database dialect: libSQL/SQLite.** A local file for self-hosting, a remote libSQL URL (Turso) for serverless. No Postgres/Redis required.
- **No Docker image dependencies**: the Docker build is a Next.js `standalone` output (small, Node only).
- **No in-memory state between requests** (serverless instances come and go). Anything shared lives in the database.
- **No runtime filesystem access** (Cloudflare Workers has none). Languages are compiled in at build time by `scripts/generate-languages.mjs`.

## 🔌 How agents talk to each deployment

Agents always make *outbound* HTTPS requests, so they work behind NAT and need no open ports, whichever target you pick.

- **Self-hosted** (`LONGPOLL_SECONDS=25`): the API holds each poll open for up to 25 s and answers as soon as a change appears. Near-instant, very few requests.
- **Serverless** (`LONGPOLL_SECONDS=0`): the API answers immediately and the **agent** waits between polls (`OPENBGP_POLL_INTERVAL`, default 5 s; use 15–30 s on serverless to keep request counts low).

## 🧭 Which one should I pick?

- Just trying it → **local**.
- You already have a VPS → **docker** (or **coolify** if you want a UI and Git deploys).
- You don't want to manage a server → **vercel** or **cloudflare** + a Turso database.
- You are a provider embedding OpenBGP → **docker**/**coolify**, so you control the data.

> 🚧 Status: the first node/single-session panel screen and API MVP are implemented. Richer multi-session and provider workflows are still being built.

## Environment variables

See [`../.env.example`](../.env.example).

Every deployment needs `CONTROL_PLANE_TOKEN` and `DATA_ENCRYPTION_KEY`. Keep both private, and keep the encryption key unchanged across restarts, deployments and database restores.
