# 💻 Run locally

Zero external services: the database is a SQLite file.

```bash
cd web
cp .env.example .env
# edit .env: set AUTH_SECRET (openssl rand -base64 32)

npm install
npm run dev
```

Open http://localhost:3000.

- Data lives in `web/data/openbgp.db` (git-ignored). Delete it to start fresh.
- `npm run dev` regenerates the language index first (`predev`), so a new file in `web/languages/` shows up right away.
- To let a real VPS reach your local panel, expose it with a tunnel (e.g. Cloudflare Tunnel or Tailscale Funnel) and set `APP_URL` to the public URL.

## Required `package.json` scripts

```json
{
  "scripts": {
    "predev": "node scripts/generate-languages.mjs",
    "prebuild": "node scripts/generate-languages.mjs",
    "dev": "next dev",
    "build": "next build",
    "start": "next start"
  }
}
```
