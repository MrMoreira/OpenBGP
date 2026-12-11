<div align="center">

# 🌐 OpenBGP

**Visual BGP automation for your servers.**
Define what you want to announce in a panel. A tiny agent on your VPS does the rest — safely.

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Status](https://img.shields.io/badge/status-early_development-orange.svg)](#-roadmap)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![i18n](https://img.shields.io/badge/i18n-en%20%7C%20pt--BR-informational.svg)](docs/adding-a-language.md)

[English](README.md) · [Português (Brasil)](README.pt-BR.md)

</div>

---

## ✨ What is OpenBGP?

Running your own BGP session on a VPS usually means installing BIRD, hand-writing configuration, building prefix filters and hoping you don't leak a route. **OpenBGP** turns that into a visual workflow:

1. Pick a VPS (grouped by location) in the panel.
2. Request approval for the prefix you want to announce, then choose its communities after a provider admin verifies the allocation.
3. Save the BGP configuration. The agent on the VPS validates and applies it with BIRD 2 — and rolls back automatically if something goes wrong.

It is designed so that **cloud providers can adopt it**: embed the panel (or just the API), ship the agent in the default image, and let customers link their VPS with zero manual setup.

## 🧩 How it works

```mermaid
flowchart LR
    U[👤 User] --> W[🖥️ Panel / API<br/>web/]
    W <-->|HTTPS, outbound only<br/>long-poll| A[🤖 Agent on the VPS<br/>server/]
    A --> B[🐦 BIRD 2]
    B <-->|BGP session| P[☁️ Provider upstream]
```

- 🔌 **No open ports on the VPS.** The agent only makes *outbound* HTTPS connections to the panel.
- 🎟️ **One-time enroll token** delivered through `cloud-init`. Without a token or credential the agent service stays inactive.
- 📜 **Declarative.** The panel stores the *desired state* (with a revision number); the agent reports the *real state*.
- 🛡️ **Safe by default.** Render → validate (`bird -p`) → apply with `configure timeout` → health check → confirm. Anything that fails is rolled back.

## 🗂️ Repository layout

| Path | What lives there |
|---|---|
| [`server/`](server/) | Everything that runs on the VPS: the Go agent, BIRD templates, installer, `cloud-init`, systemd unit |
| [`web/`](web/) | The panel and the `/api/v1` API (Next.js + TypeScript) |
| [`web/languages/`](web/languages/) | Translation files — drop a new `.json` here and it shows up in the panel |
| [`docs/`](docs/) | Architecture, security model, contribution guides |

## 🚀 Quick start

> ⚠️ OpenBGP is in **early development**. The structure is in place; features are landing step by step.

**On the VPS** (what a provider would put in the default image):

```bash
# See server/install/cloud-init.yaml for the full, ready-to-use example
```

**Run the app locally:**

```bash
cd web
npm ci
npm run dev
```

Copy `web/.env.example` to `web/.env` and set `CONTROL_PLANE_TOKEN` and `DATA_ENCRYPTION_KEY` before using the app. The panel supports accounts, node enrollment, location grouping, prefix review, communities, and multiple BGP sessions. Automated RPKI/IRR checks, provider-specific integrations, and packaged agent releases remain on the roadmap.

**Build the agent:**

```bash
cd server/agent
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o openbgp-agent ./cmd/openbgp-agent
```

## 🌍 Languages

The panel is fully translatable. English (`en`) is the default and the fallback; Portuguese (`pt-BR`) ships out of the box.

Adding a language takes one file — see [docs/adding-a-language.md](docs/adding-a-language.md).

## 🔒 Security

BGP mistakes affect the real internet, so safety is a first-class feature:

- Bogon / private prefix rejection in the agent
- Planned: RPKI (ROV) and IRR-based filters, `max-prefix`
- Config validation, diff preview and automatic rollback
- The panel never connects to your server — the agent pulls its config

Found a vulnerability? Please read [SECURITY.md](SECURITY.md) and **do not** open a public issue.

## 🗺️ Roadmap

The API and agent implementation are in progress; roadmap items stay unchecked until the CI workflow validates them.

- [x] Project structure, license and contribution guidelines
- [ ] Agent MVP: enroll, long-poll, BIRD config rendering, validate/apply/rollback
- [ ] Control plane API: enroll, desired state, status
- [ ] Panel MVP: nodes, sessions, announcements, communities
- [ ] i18n with auto-detected language files (`en`, `pt-BR`)
- [ ] RPKI (ROV) + IRR prefix filters
- [ ] Catalog of known errors with deterministic auto-fix
- [ ] IPv6 sessions
- [ ] Provider interface (Vultr first) and white-label support
- [ ] `.deb` / `.rpm` packages for the agent

## 🤝 Contributing

Contributions of all sizes are welcome — code, docs, translations, bug reports. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## 📜 License & trademark

Code is licensed under the [Apache License 2.0](LICENSE). The **OpenBGP** name and logo are covered by [TRADEMARKS.md](TRADEMARKS.md).
