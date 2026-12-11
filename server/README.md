# 🤖 server/ — everything that runs on the VPS

| Path | What |
|---|---|
| `agent/` | The OpenBGP agent (Go, single static binary) |
| `templates/` | BIRD 2 configuration templates (planned; currently embedded in the agent) |
| `install/cloud-init.yaml` | Ready-to-use `cloud-init` (installs BIRD 2 + agent) |
| `install/openbgp-agent.service` | systemd unit (inactive without enroll token/credential) |

## Build

```bash
cd agent
go vet ./... && go test ./...
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o openbgp-agent ./cmd/openbgp-agent
```

## Agent behavior

1. **Enroll**: reads the one-time token from `/etc/openbgp/enroll.token`, exchanges it for a node credential (`/etc/openbgp/credential.json`, mode 0600) and deletes the token.
2. **Poll**: `GET /api/v1/nodes/{id}/desired?rev=N` — outbound HTTPS only. `OPENBGP_API` must be an HTTPS URL, redirects are refused, and the agent never listens on a port. `OPENBGP_POLL_INTERVAL` controls the delay after an unchanged response (default 5 seconds; set 15–30 seconds on serverless deployments).
3. **Apply**: render config → `bird -p` → swap → `birdc configure timeout 60` → wait for sessions `Established` → `birdc configure confirm`. Any failure rolls back.
4. **Report**: `POST /api/v1/nodes/{id}/status` with machine-readable error and session-state codes. Human-readable `birdc` output, parser details and rendered secrets are not sent or logged.

The BGP configuration contains peer passwords. The agent writes it as mode `0640`, owned by `root:bird`, so the Debian BIRD service can read it while other local users cannot. The previous configuration backup is mode `0600` and root-owned.

The local validator currently accepts IPv4 announcements and IPv4 BGP neighbors only. It rejects private, reserved, documentation, multicast, and non-canonical announcement prefixes. Prefix ownership and RPKI/IRR checks remain control-plane responsibilities.

## Error codes

`CONFIG_INVALID`, `TEMPLATE_ERROR`, `WRITE_FAILED`, `BIRD_SYNTAX_ERROR`, `BIRD_RELOAD_FAILED`, `SESSION_DOWN`, `BIRD_CONFIRM_FAILED`, `APPLY_FAILED`.

Session telemetry uses `SESSION_ESTABLISHED` and `SESSION_NOT_ESTABLISHED` state codes. These are not free-form messages.

Every code needs a matching `errors.<CODE>` key in `web/languages/en.json` and `pt-BR.json`.

## Before building

Replace `YOUR_USER` in `agent/go.mod` and in `install/cloud-init.yaml` with your GitHub user/org.
