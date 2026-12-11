# OpenBGP: project rules (read before every task)

## Language
- All code, comments, commit messages, docs and logs are in English.
- UI text is NEVER hardcoded: use `web/languages/*.json` (`en.json` is the source of truth).
- Every new UI string requires keys in `en.json` AND `pt-BR.json`.
- The agent never sends human-readable text to the panel, only error codes (e.g. `BIRD_SYNTAX_ERROR`). The panel translates them via `errors.<CODE>`.

## Structure
- `server/` = everything that runs on the VPS. `web/` = panel + API. Never import across them.
- Communication between them happens only through the HTTP API (`/api/v1`).

## Security
- The VPS agent only makes outbound HTTPS connections. It must never listen on a port.
- Never log secrets or tokens. Validate all input. The agent validates config locally (bogons, private prefixes, required fields).
- Config changes follow: render -> validate (`bird -p`) -> apply with `configure timeout` -> health check -> `configure confirm`. Roll back on any failure.
- Node secrets are stored only as hashes in the database. Enroll tokens are single-use and expire.

## Quality
- Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`...). Sign off commits (`git commit -s`).
- Tests for every new function. CI must pass (lint, tests, `check-languages`).
- Prefer small PRs. Update `docs/` when behavior changes.

## i18n
- Language codes follow BCP 47 (`en`, `pt-BR`, `es`...).
- Missing keys fall back to English. CI fails if a language file has missing or extra keys compared to `en.json`.
- Use ICU message format for plurals/variables and `Intl` for dates and numbers.
