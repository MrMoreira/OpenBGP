# 🧊 Coolify

Self-hosting with a web UI and automatic deploys from Git. Uses the same Dockerfile as the Docker guide.

## Steps

1. In Coolify, create a **new resource → Public/Private Repository** and select your OpenBGP repo.
2. Build pack: **Dockerfile**.
3. Set:
   - **Base directory:** `/web`
   - **Dockerfile location:** `/deploy/docker/Dockerfile`
   - **Port:** `3000`
4. **Environment variables** (see `web/.env.example`):
   - `APP_URL` = the domain you assign (with `https://`)
   - `AUTH_SECRET` = `openssl rand -base64 32`
   - `DATABASE_URL` = `file:/app/data/openbgp.db`
   - `LONGPOLL_SECONDS` = `25`
5. **Persistent storage:** add a volume mounted at `/app/data` (this is your SQLite database).
6. Assign a domain, enable HTTPS, and **Deploy**.

Turn on Coolify's **auto deploy on push** to redeploy when you merge to `main`.

## 💾 Backups

Use Coolify's scheduled backups for the volume, or copy `/app/data/openbgp.db` periodically.

> Menu names can change between Coolify versions. If something is not where this guide says, check the Coolify docs for "Dockerfile build pack", "base directory" and "persistent storage".
