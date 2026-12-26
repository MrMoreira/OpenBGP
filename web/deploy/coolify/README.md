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
   - `APP_URL` = *(optional)* the domain you assign with `https://` — auto-detected from reverse-proxy headers when unset
   - `DATABASE_URL` = `file:/app/data/openbgp.db`
   - `LONGPOLL_SECONDS` = `25`
   - `CONTROL_PLANE_TOKEN` = output of `openssl rand -hex 32`
   - `DATA_ENCRYPTION_KEY` = output of `openssl rand -base64 32`
5. **Persistent storage:** add a volume mounted at `/app/data` (this is your SQLite database).
6. **Health check (optional, recommended):** set path to `/api/v1/health` on port `3000`.
7. Assign a domain, enable HTTPS, and **Deploy**.

## 👤 Create the first administrator account

Public registration never grants `admin` privileges. After the first deploy, create your initial admin account once using `CONTROL_PLANE_TOKEN`:

```bash
curl -X POST https://your-domain.example/api/v1/admin/users \
  -H "Authorization: Bearer $CONTROL_PLANE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"action":"create_user","email":"admin@example.com","password":"change-me-10+chars","role":"admin"}'
```

Turn on Coolify's **auto deploy on push** to redeploy when you merge to `main`.

## 💾 Backups

Use Coolify's scheduled backups for the volume, or copy `/app/data/openbgp.db` periodically.

> Menu names can change between Coolify versions. If something is not where this guide says, check the Coolify docs for "Dockerfile build pack", "base directory" and "persistent storage".
