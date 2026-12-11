# 🏗️ Architecture

```mermaid
flowchart LR
    U[User] --> W[Panel + API<br/>web/]
    W --- DB[(SQLite / libSQL)]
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
6. **BIRD 2 is the only routing engine in the MVP.** OpenBGP owns the panel, API, desired state, validation, and apply workflow; the agent renders and safely applies BIRD 2 configuration.

## Enrollment flow

```
1. Provider/panel creates a one-time enroll token and puts it in the VPS cloud-init
2. VPS boots; the agent package is installed but inactive without a token
3. Agent: POST /api/v1/enroll { token, hostname } -> { node_id, secret }
4. Agent stores the credential (0600) and deletes the token
5. Agent long-polls GET /api/v1/nodes/{id}/desired?rev=N
6. User requests prefix approval; an administrator verifies the allocation and approves it
7. User configures the node in the panel; agent applies and reports status
```

## API (v1, draft)

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/v1/enroll` | Exchange a one-time token for node credentials |
| `GET` | `/api/v1/nodes/{id}/desired?rev=N` | Long-poll (~30s). `200` + desired state, or `204` if unchanged |
| `POST` | `/api/v1/nodes/{id}/status` | Report applied/failed revision, error code, BIRD protocol state |
| `POST` | `/api/v1/admin/enroll-tokens` | Create a single-use enrollment token (signed-in user/admin or machine token) |
| `GET` | `/api/v1/admin/nodes` | List owned nodes, or all nodes for an admin |
| `POST` | `/api/v1/nodes/{id}/prefix-authorization-requests` | Request operator review for a prefix (owner/admin) |
| `GET` | `/api/v1/admin/prefix-authorization-requests` | List pending ownership reviews (admin) |
| `POST` | `/api/v1/admin/nodes/{id}/prefix-authorizations` | Approve a pending prefix after ownership review (admin) |
| `DELETE` | `/api/v1/admin/nodes/{id}/prefix-authorizations` | Revoke authorization after the node withdraws the prefix (admin) |
| `PUT` | `/api/v1/admin/nodes/{id}/desired` | Publish a validated, encrypted desired-state revision (owner/admin) |

Agent endpoints authenticate with the per-node secret. Panel endpoints authenticate with hashed, revocable browser sessions; provider/admin automation may use the server-side `CONTROL_PLANE_TOKEN`, which must never reach browser code. A regular account can request prefix review but cannot approve its own request. The MVP requires an administrator to verify ownership out of band before approval; automated RPKI and IRR validation remain planned. Public registration can never create an administrator account.

Enrollment tokens are single-use, expire after 15 minutes and are stored only as SHA-256 hashes. Node secrets are returned once and stored only as hashes. Desired state is encrypted with AES-GCM before it is stored; `DATA_ENCRYPTION_KEY` must remain stable for the lifetime of the database.

The API creates the initial SQLite/libSQL schema idempotently on its first database connection. Local and self-hosted installs use a persistent SQLite file; serverless deployments use a remote libSQL database.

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

The `203.0.113.0/24` prefix above is documentation-only and is rejected by the agent's local validator. Replace it with a public prefix allocated to the node; the control plane must verify ownership and apply RPKI/IRR policy before sending desired state.

## Provider adoption

A provider can:
- Run the panel/API themselves, or embed only the API in their own panel.
- Ship the agent in the default image with `server/install/cloud-init.yaml` as the base.
- Generate a one-time enroll token per VPS and pass it through cloud-init.
- Plug provider-specific session parameters (neighbor, ASN, multihop, password) via a provider profile (planned).
