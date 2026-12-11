# Contributing to OpenBGP

Thanks for wanting to help! 🎉 Every kind of contribution is welcome: code, docs, translations, bug reports and ideas.

## 📜 Ground rules

- Be kind. Read the [Code of Conduct](CODE_OF_CONDUCT.md).
- Security issues go to [SECURITY.md](SECURITY.md), **never** to public issues.
- Read [AGENTS.md](AGENTS.md): it describes the project conventions (they apply to humans too).

## 🗂️ Where things live

| Path | What |
|---|---|
| `server/` | Agent, BIRD templates, installer, cloud-init (runs on the VPS) |
| `web/` | Panel + API |
| `web/languages/` | Translation files |
| `docs/` | Documentation |

## 🛠️ Development setup

```bash
# Panel
cd web && npm install && npm run dev

# Agent
cd server/agent && go test ./... && go build ./cmd/openbgp-agent
```

## 🔀 Workflow

1. Open an issue (or comment on an existing one) before big changes.
2. Fork and create a branch: `feat/short-description`, `fix/short-description`.
3. Make small, focused commits using [Conventional Commits](https://www.conventionalcommits.org).
4. Add or update tests and docs.
5. Make sure CI passes locally (lint, tests, `node web/scripts/check-languages.mjs`).
6. Open a pull request and fill in the template.

## ✍️ Sign your commits (DCO)

We use the [Developer Certificate of Origin](https://developercertificate.org/) instead of a CLA. Add a sign-off to every commit:

```bash
git commit -s -m "feat(agent): validate prefixes locally"
```

This adds `Signed-off-by: Your Name <you@example.com>`, certifying you have the right to submit the work under the project license (Apache-2.0).

## 🌍 Translations

All UI text lives in `web/languages/`. To add a language, see [docs/adding-a-language.md](docs/adding-a-language.md). Never hardcode user-facing text in components.

## 🔒 Security-sensitive changes

BGP mistakes affect the real internet. Changes touching filters, prefix validation, enrollment or authentication need extra care: add tests and describe the threat model impact in the PR.
