# 🏗️ Architecture

```mermaid
flowchart LR
    U[User] --> W[Panel + API<br/>web/]
    W --- DB[(PostgreSQL)]
    W <-->|HTTPS, outbound from VPS<br/>long-poll| A[Agent<br/>server/agent]
    A --> B[BIRD 2]
    B <-->|BGP| P[Provider upstream]
```

## Principles

1. **Outbound only.** The VPS never exposes a port for OpenBGP. The agent connects to the API.
2. **Declarative + revisioned.** The panel stores the desired state with a revision number. The agent asks for anything newer than the revision it has applied.
3. **The agent doesn't trust the panel blindly.** It validates locally (bogons, required fields, and later: owned prefixes, RPKI).
4. **Safe apply.** Render → `bird -p` → swap → `configure timeout` → health check → `configure confirm`. Failure at any step rolls back.
5. **Codes, not text.** The agent reports error codes; the panel translates them.

## Enrollment flow

```
1. Provider/panel creates a one-time enroll token and puts it in the VPS cloud-init
2. VPS boots; the agent package is installed but inactive without a token
3. Agent: POST /v1/enroll { token, hostname } -> { node_id, secret }
4. Agent stores the credential (0600) and deletes the token
5. Agent long-polls GET /v1/nodes/{id}/desired?rev=N
6. User configures the node in the panel; agent applies and reports status
```

## API (v1, draft)

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/enroll` | Exchange a one-time token for node credentials |
| `GET` | `/v1/nodes/{id}/desired?rev=N` | Long-poll (~30s). `200` + desired state, or `204` if unchanged |
| `POST` | `/v1/nodes/{id}/status` | Report applied/failed revision, error code, BIRD protocol state |

Desired state example:

```json
{
  "revision": 12,
  "asn": 64512,
  "router_id": "203.0.113.10",
  "prefixes": ["203.0.113.0/24"],
  "communities": ["64515,100"],
  "sessions": [
    { "name": "upstream1", "neighbor_ip": "169.254.169.254", "neighbor_asn": 64515, "multihop": 2, "password": "..." }
  ]
}
```

## Provider adoption

A provider can:
- Run the panel/API themselves, or embed only the API in their own panel.
- Ship the agent in the default image with `server/install/cloud-init.yaml` as the base.
- Generate a one-time enroll token per VPS and pass it through cloud-init.
- Plug provider-specific session parameters (neighbor, ASN, multihop, password) via a provider profile (planned).
