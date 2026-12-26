# 🐳 Docker (any VPS)

The lightest way to self-host: one container, one volume.

```bash
cd web
cp .env.example .env          # set APP_URL, CONTROL_PLANE_TOKEN, and DATA_ENCRYPTION_KEY
docker compose -f deploy/docker/docker-compose.yml up -d --build
```

The panel listens on port **3000**. Put a reverse proxy with HTTPS in front of it (Caddy, Traefik or Nginx), e.g. with Caddy:

```
panel.example.com {
    reverse_proxy localhost:3000
}
```

Then optionally set `APP_URL=https://panel.example.com` in `.env` and restart (if omitted, the panel auto-detects the public origin from reverse-proxy `X-Forwarded-*` / `Host` headers).

## 💾 Backups

All data is in the `openbgp-data` volume (SQLite). Back it up regularly:

```bash
docker run --rm -v openbgp-data:/data -v "$PWD":/backup debian:bookworm-slim \
  tar czf /backup/openbgp-data-$(date +%F).tar.gz -C /data .
```

(Compose prefixes volume names with the project name, check with `docker volume ls`.)

## 🔄 Update

```bash
git pull
docker compose -f deploy/docker/docker-compose.yml up -d --build
```
