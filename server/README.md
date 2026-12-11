# 🤖 server/ — everything that runs on the VPS

| Path | What |
|---|---|
| `agent/` | The OpenBGP agent (Go, single static binary) |
| `templates/` | BIRD 2 / Pathvector templates (planned; currently embedded in the agent) |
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
2. **Long-poll**: `GET /v1/nodes/{id}/desired?rev=N` — outbound HTTPS only. The agent never listens on a port.
3. **Apply**: render config → `bird -p` → swap → `birdc configure timeout 60` → wait for sessions `Established` → `birdc configure confirm`. Any failure rolls back.
4. **Report**: `POST /v1/nodes/{id}/status` with a machine-readable **error code** (e.g. `SESSION_DOWN`). The panel translates it; the agent never sends display text.

## Error codes

`CONFIG_INVALID`, `TEMPLATE_ERROR`, `WRITE_FAILED`, `BIRD_SYNTAX_ERROR`, `BIRD_RELOAD_FAILED`, `SESSION_DOWN`, `BIRD_CONFIRM_FAILED`, `APPLY_FAILED`.

Every code needs a matching `errors.<CODE>` key in `web/languages/en.json` and `pt-BR.json`.

## Before building

Replace `YOUR_USER` in `agent/go.mod` and in `install/cloud-init.yaml` with your GitHub user/org.
