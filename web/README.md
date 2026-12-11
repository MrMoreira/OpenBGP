# 🖥️ web/ — panel and API

Next.js + TypeScript (App Router). Hosts the visual panel and the `/api/v1` API the agents talk to.

## Status

The panel and API MVP include account login, node enrollment, location grouping, multi-session BGP configuration, authenticated agent polling and status reports, encrypted desired state, and administrator-reviewed prefix authorization. Automated RPKI/IRR checks, provider-specific controls, and packaged agent releases remain on the roadmap in the root [README](../README.md).

Provider integrations can use one shared `CONTROL_PLANE_TOKEN` for machine/admin access. Keep it on trusted server-side integrations; do not put it in browser code. Panel accounts use hashed, revocable sessions and admin/user roles. Per-provider credentials and scoped API keys are later work.

## API v1

Agent routes return machine-readable error codes. Agents authenticate with `Authorization: Bearer <node-secret>`. Browser panel requests use HttpOnly session cookies; trusted provider integrations can authenticate admin operations with `Authorization: Bearer <control-plane-token>`.

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/enroll` | One-time token | Exchange an enrollment token for a node ID and secret |
| `GET` | `/api/v1/nodes/{id}/desired?rev=N` | Node | Long-poll for a newer desired revision; `204` means unchanged |
| `POST` | `/api/v1/nodes/{id}/status` | Node | Report revision, status code and BIRD session state codes |
| `POST` | `/api/v1/admin/enroll-tokens` | Signed-in user/admin | Create a single-use token tied to the caller's account |
| `GET` | `/api/v1/admin/nodes` | Signed-in user/admin | List owned nodes, or all nodes for an admin |
| `POST` | `/api/v1/nodes/{id}/prefix-authorization-requests` | Node owner/admin | Request operator review of a prefix |
| `GET` | `/api/v1/admin/prefix-authorization-requests` | Admin | List pending prefix ownership reviews |
| `POST` | `/api/v1/admin/nodes/{id}/prefix-authorizations` | Admin | Approve a pending prefix after ownership review |
| `DELETE` | `/api/v1/admin/nodes/{id}/prefix-authorizations` | Admin | Revoke prefixes after the node withdraws and applies the change |
| `PUT` | `/api/v1/admin/nodes/{id}/desired` | Node owner/admin | Validate and publish a new desired state revision |

Before publishing a desired state, each prefix must be approved for that node by an administrator after an out-of-band ownership review. A regular user can request approval but cannot grant it to themselves. Automated RPKI and IRR checks are still planned. BGP passwords are encrypted with AES-GCM before they are written to the database. Node secrets and enrollment tokens are stored only as SHA-256 hashes.

To withdraw routes, publish a desired state with an empty `prefixes` array and wait for the node to report that revision as applied. An administrator can then revoke the corresponding prefix authorization. The API rejects revocation while a prefix is still configured or the latest desired revision is still pending.

The database schema is created idempotently when the API first connects. `DATABASE_URL` may point to a local SQLite file or a remote libSQL database. Keep `DATA_ENCRYPTION_KEY` stable and backed up: changing it makes previously stored desired states unreadable.

Set `CONTROL_PLANE_TOKEN` and `DATA_ENCRYPTION_KEY` before using the API:

```bash
openssl rand -hex 32       # CONTROL_PLANE_TOKEN
openssl rand -base64 32    # DATA_ENCRYPTION_KEY
```

Administrator accounts are created only by an existing administrator or the server-side control-plane token; a public registration can never become an administrator. For the first account, send `POST /api/v1/admin/users` with `action: "create_user"`, an admin email, a strong password, and `role: "admin"`. Registration defaults to invite-only. Keep the control-plane token on the server or in a trusted provider integration.

## 🌍 Internationalization

- All UI text lives in [`languages/`](languages/) — **never hardcode text in components**.
- `en.json` is the source of truth and the fallback. `pt-BR.json` ships by default.
- Languages are **auto-detected from the files**: add `languages/es.json` and it appears in the switcher.
- Resolution order: `NEXT_LOCALE` cookie → browser `Accept-Language` → `en`.
- Agent errors arrive as codes (e.g. `SESSION_DOWN`) and are shown via `errors.<CODE>`.

Check translations locally:

```bash
node scripts/check-languages.mjs
```

Guide: [docs/adding-a-language.md](../docs/adding-a-language.md)

## Layout

```
web/
├── languages/              # en.json, pt-BR.json, ...
├── package-lock.json       # locked app and API dependencies
├── scripts/check-languages.mjs
├── next.config.ts
└── src/
    ├── app/api/v1/         # agent and operator API
    ├── app/                # App Router shell
    ├── lib/control-plane/  # database, auth, encryption, validation
    ├── i18n/               # config.ts (discovery, fallback), request.ts
    └── components/         # LanguageSwitcher.tsx
```

Use in a server component:

```tsx
import { getTranslations } from "next-intl/server";

const t = await getTranslations("sessions");
return <h1>{t("title")}</h1>;
```

The database uses the same SQLite/libSQL schema on every target. New tables are created idempotently on first API connection.
