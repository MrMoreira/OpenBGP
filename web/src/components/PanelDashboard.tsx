"use client";

import React, { useEffect, useState } from "react";

// Represents a single BGP session status reported by the VPS agent.
type SessionState = {
  name: string;
  code: string;
};

// Represents a managed VPS node visible to the signed-in user.
type NodeItem = {
  id: string;
  owner_user_id: string | null;
  hostname: string;
  location: string;
  status: string;
  error_code: string | null;
  desired_revision: number;
  applied_revision: number;
  last_seen_at: string | null;
  sessions: SessionState[];
};

// Represents a pending prefix authorization request awaiting admin approval.
type PrefixRequestItem = {
  node_id: string;
  hostname: string;
  prefix: string;
  requested_by_email: string | null;
  requested_at: string;
};

// Represents a user account row displayed in the admin user management table.
type ManagedUserItem = {
  id: string;
  email: string;
  role: "admin" | "user";
  is_active: boolean;
  created_at: string;
};

// Editable BGP session draft inside the desired-state form.
type SessionDraft = {
  name: string;
  neighbor_ip: string;
  neighbor_asn: string;
  multihop: string;
  password: string;
};

type DashboardProps = {
  appUrl: string;
  user: { id: string; email: string; role: "admin" | "user" };
  initialNodes: NodeItem[];
  initialPendingRequests: PrefixRequestItem[];
  initialUsers: ManagedUserItem[];
  initialRegistrationMode: "open" | "invite" | "disabled";
  errors: Record<string, string>;
  labels: {
    tagline: string;
    logout: string;
    refresh: string;
    copy: string;
    copied: string;
    approve: string;
    delete: string;
    nodesHeading: string;
    emptyNodes: string;
    createTokenButton: string;
    enrollTokenNotice: string;
    enrollCommandHint: string;
    locationLabel: string;
    locationPlaceholder: string;
    unassignedLocation: string;
    locationFilterAll: string;
    saveLocationButton: string;
    locationSaved: string;
    removeNodeButton: string;
    nodeRemoved: string;
    revisionLabel: string;
    statusPending: string;
    statusApplied: string;
    statusFailed: string;
    sessionsHeading: string;
    noSessions: string;
    sessionEstablished: string;
    sessionNotEstablished: string;
    prefixAuthHeading: string;
    prefixRequestHeading: string;
    prefixPlaceholder: string;
    authorizePrefixButton: string;
    requestPrefixButton: string;
    prefixSaved: string;
    revokePrefixButton: string;
    prefixRevoked: string;
    prefixRevokeConfirm: string;
    prefixRequested: string;
    pendingRequestsHeading: string;
    noPendingRequests: string;
    pushDesiredButton: string;
    desiredQueuedTemplate: string;
    routerIdLabel: string;
    prefixesListLabel: string;
    prefixOptionalHint: string;
    communitiesListLabel: string;
    addSessionButton: string;
    removeSessionButton: string;
    neighborIpLabel: string;
    neighborAsnLabel: string;
    sessionNameLabel: string;
    multihopLabel: string;
    bgpPasswordLabel: string;
    adminPanelHeading: string;
    registrationModeLabel: string;
    modeUpdated: string;
    createInviteButton: string;
    inviteCreated: string;
    createUserButton: string;
    userCreatedTemplate: string;
    newUserEmailPlaceholder: string;
    newUserPasswordPlaceholder: string;
    usersListHeading: string;
    userActiveBadge: string;
    userDisabledBadge: string;
    disableUserButton: string;
    enableUserButton: string;
    userStatusUpdated: string;
    asnLabel: string;
  };
};

// Splits multi-line or comma-separated prefix/community input into clean non-empty items.
function splitLinesOrCommas(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

// Splits multi-line communities ("64515,100" per line) without splitting the comma inside a pair.
function splitCommunityLines(raw: string): string[] {
  return raw
    .split(/\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

// Groups nodes by trimmed location label (alphabetically, with unassigned nodes last).
function groupNodesByLocation(
  nodes: NodeItem[],
  unassignedLabel: string
): Array<{ key: string; label: string; items: NodeItem[] }> {
  const buckets = new Map<string, NodeItem[]>();
  for (const node of nodes) {
    const key = node.location.trim();
    const list = buckets.get(key) ?? [];
    list.push(node);
    buckets.set(key, list);
  }
  const keys = Array.from(buckets.keys()).sort((a, b) => {
    if (a === "" && b !== "") return 1;
    if (b === "" && a !== "") return -1;
    return a.localeCompare(b);
  });
  return keys.map((key) => ({
    key,
    label: key === "" ? unassignedLabel : key,
    items: buckets.get(key) ?? [],
  }));
}

// Main workspace for managing VPS nodes, BGP desired state, prefix approvals, and admin settings.
export default function PanelDashboard({
  appUrl,
  user,
  initialNodes,
  initialPendingRequests,
  initialUsers,
  initialRegistrationMode,
  errors,
  labels,
}: DashboardProps) {
  const [nodes, setNodes] = useState<NodeItem[]>(initialNodes);
  const [pendingRequests, setPendingRequests] =
    useState<PrefixRequestItem[]>(initialPendingRequests);
  const [managedUsers, setManagedUsers] = useState<ManagedUserItem[]>(initialUsers);
  const [selectedNodeId, setSelectedNodeId] = useState<string>(initialNodes[0]?.id ?? "");
  const [locationFilter, setLocationFilter] = useState<string>("__all__");
  const [refreshing, setRefreshing] = useState(false);

  // Enrollment token state and copy indicator.
  const [enrollToken, setEnrollToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  // Selected node location editor state.
  const [locationInput, setLocationInput] = useState<string>(initialNodes[0]?.location ?? "");

  // Prefix authorization / multi-prefix + multi-session BGP desired-state form fields.
  const [prefixInput, setPrefixInput] = useState("");
  const [asn, setAsn] = useState("64512");
  const [routerId, setRouterId] = useState("198.51.100.10");
  const [announcePrefixes, setAnnouncePrefixes] = useState("198.51.100.0/24");
  const [communitiesInput, setCommunitiesInput] = useState("64515,100");
  const [sessionDrafts, setSessionDrafts] = useState<SessionDraft[]>([
    {
      name: "upstream1",
      neighbor_ip: "169.254.169.254",
      neighbor_asn: "64515",
      multihop: "2",
      password: "",
    },
  ]);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Admin-only state for controlling registration policy, invites, and direct user creation.
  const [regMode, setRegMode] = useState<"open" | "invite" | "disabled">(initialRegistrationMode);
  const [generatedInvite, setGeneratedInvite] = useState<string | null>(null);
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;

  // Keeps the location input synchronized whenever the user selects a different node.
  useEffect(() => {
    setLocationInput(selectedNode?.location ?? "");
  }, [selectedNode?.id, selectedNode?.location]);

  // Translates any backend or agent error code using the active locale dictionary.
  function translateError(code: unknown): string {
    if (typeof code === "string" && errors[code]) return errors[code];
    return typeof code === "string" ? code : errors.SERVICE_UNAVAILABLE ?? "SERVICE_UNAVAILABLE";
  }

  // Maps raw node status strings to localized badge labels and CSS classes.
  function nodeStatusMeta(status: string): { label: string; className: string } {
    if (status === "applied") return { label: labels.statusApplied, className: "badge badge-ok" };
    if (status === "failed") return { label: labels.statusFailed, className: "badge badge-error" };
    return { label: labels.statusPending, className: "badge badge-pending" };
  }

  // Reloads nodes, pending prefix requests, and admin user list from the API.
  async function handleRefresh() {
    setRefreshing(true);
    try {
      const nodesRes = await fetch("/api/v1/admin/nodes", { cache: "no-store" });
      if (nodesRes.ok) {
        const data = await nodesRes.json();
        const nextNodes: NodeItem[] = Array.isArray(data.nodes) ? data.nodes : [];
        setNodes(nextNodes);
        if (nextNodes.length === 0) {
          setSelectedNodeId("");
        } else if (!nextNodes.some((n) => n.id === selectedNodeId)) {
          setSelectedNodeId(nextNodes[0].id);
        }
      }
      if (user.role === "admin") {
        const [reqRes, settingsRes] = await Promise.all([
          fetch("/api/v1/admin/prefix-authorization-requests", { cache: "no-store" }),
          fetch("/api/v1/admin/settings", { cache: "no-store" }),
        ]);
        if (reqRes.ok) {
          const reqData = await reqRes.json();
          setPendingRequests(Array.isArray(reqData.requests) ? reqData.requests : []);
        }
        if (settingsRes.ok) {
          const settingsData = await settingsRes.json();
          if (Array.isArray(settingsData.users)) setManagedUsers(settingsData.users);
        }
      }
    } finally {
      setRefreshing(false);
    }
  }

  // Logs out the current session and reloads into the authentication screen.
  async function handleLogout() {
    await fetch("/api/v1/auth/logout", { method: "POST" });
    window.location.reload();
  }

  // Generates a single-use enrollment token bound to the signed-in user.
  async function handleCreateEnrollToken() {
    setFeedback(null);
    setCopiedToken(false);
    const res = await fetch("/api/v1/admin/enroll-tokens", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ kind: "error", text: translateError(data.code) });
      return;
    }
    setEnrollToken(data.token);
  }

  // Copies the generated enroll token to the clipboard.
  async function handleCopyToken(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 1800);
    } catch {
      // Clipboard API may be unavailable in non-HTTPS contexts.
    }
  }

  // Saves the updated location label (e.g. "gru-1", "us-east") on the selected node.
  async function handleSaveLocation(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedNodeId) return;
    setFeedback(null);
    const res = await fetch(`/api/v1/admin/nodes/${selectedNodeId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ location: locationInput }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ kind: "error", text: translateError(data.code) });
      return;
    }
    setFeedback({ kind: "ok", text: labels.locationSaved });
    await handleRefresh();
  }

  // Deletes the selected node and all its stored BGP revisions/prefix rules.
  async function handleDeleteNode() {
    if (!selectedNodeId) return;
    setFeedback(null);
    const res = await fetch(`/api/v1/admin/nodes/${selectedNodeId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFeedback({ kind: "error", text: translateError(data.code) });
      return;
    }
    setFeedback({ kind: "ok", text: labels.nodeRemoved });
    await handleRefresh();
  }

  // Authorizes a prefix directly (admin) or submits a prefix request (regular user).
  async function handlePrefixSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedNodeId) return;
    setFeedback(null);

    const endpoint =
      user.role === "admin"
        ? `/api/v1/admin/nodes/${selectedNodeId}/prefix-authorizations`
        : `/api/v1/nodes/${selectedNodeId}/prefix-authorization-requests`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: [prefixInput.trim()] }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ kind: "error", text: translateError(data.code) });
      return;
    }
    setPrefixInput("");
    setFeedback({
      kind: "ok",
      text: user.role === "admin" ? labels.prefixSaved : labels.prefixRequested,
    });
    await handleRefresh();
  }

  // Approves a pending prefix authorization request as an admin.
  async function handleApproveRequest(nodeId: string, prefix: string) {
    setFeedback(null);
    const res = await fetch(`/api/v1/admin/nodes/${nodeId}/prefix-authorizations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: [prefix] }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ kind: "error", text: translateError(data.code) });
      return;
    }
    setFeedback({ kind: "ok", text: labels.prefixSaved });
    await handleRefresh();
  }

  // Revokes an admin-approved prefix after the node confirms it has withdrawn it.
  async function handleRevokePrefix(prefix: string) {
    if (!selectedNodeId || !prefix || !window.confirm(labels.prefixRevokeConfirm)) return;
    setFeedback(null);
    const res = await fetch(`/api/v1/admin/nodes/${selectedNodeId}/prefix-authorizations`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: [prefix] }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ kind: "error", text: translateError(data.code) });
      return;
    }
    setPrefixInput("");
    setFeedback({ kind: "ok", text: labels.prefixRevoked });
  }

  // Updates one field of a BGP session draft row by index.
  function updateSessionDraft(index: number, field: keyof SessionDraft, value: string) {
    setSessionDrafts((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    );
  }

  // Appends a new BGP session block to the desired-state form.
  function addSessionDraft() {
    setSessionDrafts((prev) => [
      ...prev,
      {
        name: `upstream${prev.length + 1}`,
        neighbor_ip: "",
        neighbor_asn: "",
        multihop: "2",
        password: "",
      },
    ]);
  }

  // Removes a BGP session block when more than one session exists.
  function removeSessionDraft(index: number) {
    setSessionDrafts((prev) => (prev.length > 1 ? prev.filter((_, idx) => idx !== index) : prev));
  }

  // Pushes a new desired BGP state revision (with multiple prefixes/sessions) to the selected node.
  async function handlePushDesired(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedNodeId) return;
    setFeedback(null);

    const payload = {
      asn: Number(asn),
      router_id: routerId.trim(),
      prefixes: splitLinesOrCommas(announcePrefixes),
      communities: splitCommunityLines(communitiesInput),
      sessions: sessionDrafts.map((s) => ({
        name: s.name.trim(),
        neighbor_ip: s.neighbor_ip.trim(),
        neighbor_asn: Number(s.neighbor_asn),
        multihop: Number(s.multihop || 0),
        password: s.password,
      })),
    };

    const res = await fetch(`/api/v1/admin/nodes/${selectedNodeId}/desired`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ kind: "error", text: translateError(data.code) });
      return;
    }
    setFeedback({
      kind: "ok",
      text: labels.desiredQueuedTemplate.replace("{revision}", String(data.revision)),
    });
    await handleRefresh();
  }

  // Updates whether signups are open, invite-only, or disabled.
  async function handleChangeRegistrationMode(nextMode: "open" | "invite" | "disabled") {
    setFeedback(null);
    const res = await fetch("/api/v1/admin/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registration_mode: nextMode }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setRegMode(nextMode);
      setFeedback({ kind: "ok", text: labels.modeUpdated });
    } else {
      setFeedback({ kind: "error", text: translateError(data.code) });
    }
  }

  // Generates a single-use invite code for invite-only registration.
  async function handleCreateInvite() {
    setFeedback(null);
    const res = await fetch("/api/v1/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create_invite" }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setGeneratedInvite(data.invite_code);
    } else {
      setFeedback({ kind: "error", text: translateError(data.code) });
    }
  }

  // Creates an individual user account directly from the admin panel.
  async function handleCreateUser(event: React.FormEvent) {
    event.preventDefault();
    setFeedback(null);
    const res = await fetch("/api/v1/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create_user",
        email: newUserEmail,
        password: newUserPassword,
        role: "user",
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setNewUserEmail("");
      setNewUserPassword("");
      setFeedback({
        kind: "ok",
        text: labels.userCreatedTemplate.replace("{email}", String(data.user.email)),
      });
      await handleRefresh();
    } else {
      setFeedback({ kind: "error", text: translateError(data.code) });
    }
  }

  // Activates or deactivates an existing user account from the admin user table.
  async function handleToggleUserActive(targetUser: ManagedUserItem) {
    setFeedback(null);
    const res = await fetch(`/api/v1/admin/users/${targetUser.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: !targetUser.is_active }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ kind: "error", text: translateError(data.code) });
      return;
    }
    setFeedback({ kind: "ok", text: labels.userStatusUpdated });
    await handleRefresh();
  }

  // Builds a ready-to-paste shell snippet for enrolling a VPS with the generated token.
  const enrollSnippet = enrollToken
    ? `OPENBGP_API="${appUrl}"\nprintf '%s' '${enrollToken}' > /etc/openbgp/enroll.token\nchmod 600 /etc/openbgp/enroll.token`
    : "";

  return (
    <main style={{ display: "grid", gap: 20 }}>
      {/* Top workspace bar with user identity and primary actions */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 13 }}>{labels.tagline}</p>
          <p style={{ margin: "4px 0 0", fontSize: 13 }}>
            {user.email} <span className="badge badge-pending">{user.role}</span>
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleRefresh}
            disabled={refreshing}
          >
            {labels.refresh}
          </button>
          <button type="button" className="btn btn-primary" onClick={handleCreateEnrollToken}>
            {labels.createTokenButton}
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleLogout}>
            {labels.logout}
          </button>
        </div>
      </div>

      {/* Generated enroll token and quick copyable VPS setup snippet */}
      {enrollToken && (
        <section
          className="card"
          style={{
            borderColor: "rgba(56, 189, 248, 0.35)",
            backgroundColor: "rgba(56, 189, 248, 0.08)",
            display: "grid",
            gap: 8,
            fontSize: 13,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <strong>{labels.enrollTokenNotice}</strong>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => handleCopyToken(enrollToken)}
            >
              {copiedToken ? labels.copied : labels.copy}
            </button>
          </div>
          <code style={{ wordBreak: "break-all" }}>{enrollToken}</code>
          <span style={{ color: "var(--text-muted)", fontSize: 12 }}>{labels.enrollCommandHint}</span>
          <pre
            style={{
              margin: 0,
              padding: 10,
              borderRadius: 8,
              backgroundColor: "var(--bg-inset)",
              overflowX: "auto",
              fontSize: 12,
            }}
          >
            {enrollSnippet}
          </pre>
        </section>
      )}

      {/* Action feedback banner */}
      {feedback && (
        <div
          role="status"
          style={{
            padding: "10px 12px",
            borderRadius: 8,
            fontSize: 13,
            backgroundColor:
              feedback.kind === "error" ? "rgba(239, 68, 68, 0.14)" : "rgba(34, 197, 94, 0.14)",
            border:
              feedback.kind === "error"
                ? "1px solid rgba(239, 68, 68, 0.4)"
                : "1px solid rgba(34, 197, 94, 0.4)",
            color: feedback.kind === "error" ? "#fca5a5" : "#86efac",
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* Managed VPS node list grouped visually by location */}
      <section className="card" style={{ display: "grid", gap: 14 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 18 }}>{labels.nodesHeading}</h2>
          {(() => {
            const groups = groupNodesByLocation(nodes, labels.unassignedLocation);
            if (groups.length < 2) return null;
            return (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setLocationFilter("__all__")}
                  style={{
                    padding: "5px 10px",
                    fontSize: 12,
                    borderColor: locationFilter === "__all__" ? "var(--accent)" : undefined,
                    backgroundColor:
                      locationFilter === "__all__" ? "rgba(56, 189, 248, 0.16)" : undefined,
                  }}
                >
                  {labels.locationFilterAll} ({nodes.length})
                </button>
                {groups.map((group) => (
                  <button
                    key={group.key || "__unassigned__"}
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setLocationFilter(group.key)}
                    style={{
                      padding: "5px 10px",
                      fontSize: 12,
                      borderColor: locationFilter === group.key ? "var(--accent)" : undefined,
                      backgroundColor:
                        locationFilter === group.key ? "rgba(56, 189, 248, 0.16)" : undefined,
                    }}
                  >
                    {group.label} ({group.items.length})
                  </button>
                ))}
              </div>
            );
          })()}
        </div>

        {nodes.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 14 }}>{labels.emptyNodes}</p>
        ) : (
          <div style={{ display: "grid", gap: 14 }}>
            {groupNodesByLocation(nodes, labels.unassignedLocation)
              .filter((group) => locationFilter === "__all__" || group.key === locationFilter)
              .map((group) => (
                <div key={group.key || "__unassigned__"} style={{ display: "grid", gap: 8 }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: 12,
                      fontWeight: 600,
                      color: "var(--text-muted)",
                      textTransform: "uppercase",
                      letterSpacing: "0.04em",
                    }}
                  >
                    <span>{group.label}</span>
                    <span className="tabular-nums">{group.items.length}</span>
                  </div>
                  <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
                    {group.items.map((node) => {
                      const badge = nodeStatusMeta(node.status);
                      return (
                        <li
                          key={node.id}
                          onClick={() => setSelectedNodeId(node.id)}
                          style={{
                            padding: "12px 14px",
                            borderRadius: 8,
                            cursor: "pointer",
                            border:
                              selectedNodeId === node.id
                                ? "1px solid var(--accent)"
                                : "1px solid var(--border-subtle)",
                            backgroundColor: "var(--bg-inset)",
                            display: "grid",
                            gap: 6,
                            fontSize: 13,
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: 12,
                              flexWrap: "wrap",
                            }}
                          >
                            <strong>{node.hostname}</strong>
                            <span
                              className="tabular-nums"
                              style={{ display: "flex", alignItems: "center", gap: 8 }}
                            >
                              <span className={badge.className}>{badge.label}</span>
                              <span>
                                {labels.revisionLabel} {node.applied_revision}/
                                {node.desired_revision}
                              </span>
                            </span>
                          </div>
                          {node.error_code && (
                            <div style={{ color: "#fca5a5", fontSize: 12 }}>
                              {translateError(node.error_code)}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
          </div>
        )}
      </section>

      {/* Selected node details: location, reported BGP sessions, prefix authorization, and desired config */}
      {selectedNode && (
        <div style={{ display: "grid", gap: 18 }}>
          <section className="card" style={{ display: "grid", gap: 12 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 10,
              }}
            >
              <h3 style={{ margin: 0, fontSize: 16 }}>
                {labels.sessionsHeading} — {selectedNode.hostname}
              </h3>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleDeleteNode}
                style={{ borderColor: "rgba(239, 68, 68, 0.45)", color: "#fca5a5" }}
              >
                {labels.removeNodeButton}
              </button>
            </div>

            <form
              onSubmit={handleSaveLocation}
              style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
            >
              <input
                className="input"
                style={{ flex: "1 1 200px", maxWidth: 280 }}
                placeholder={labels.locationPlaceholder}
                aria-label={labels.locationLabel}
                value={locationInput}
                onChange={(e) => setLocationInput(e.target.value)}
              />
              <button type="submit" className="btn btn-secondary">
                {labels.saveLocationButton}
              </button>
            </form>

            {selectedNode.sessions.length === 0 ? (
              <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 13 }}>
                {labels.noSessions}
              </p>
            ) : (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {selectedNode.sessions.map((session) => {
                  const up = session.code === "SESSION_ESTABLISHED";
                  return (
                    <div
                      key={session.name}
                      style={{
                        padding: "6px 10px",
                        borderRadius: 8,
                        border: "1px solid var(--border-subtle)",
                        backgroundColor: "var(--bg-inset)",
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        fontSize: 13,
                      }}
                    >
                      <span>{session.name}</span>
                      <span className={up ? "badge badge-ok" : "badge badge-error"}>
                        {up ? labels.sessionEstablished : labels.sessionNotEstablished}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
              gap: 18,
            }}
          >
            <form
              onSubmit={handlePrefixSubmit}
              className="card"
              style={{ display: "grid", gap: 10, alignContent: "start" }}
            >
              <h3 style={{ margin: 0, fontSize: 16 }}>
                {user.role === "admin" ? labels.prefixAuthHeading : labels.prefixRequestHeading}
              </h3>
              <input
                className="input"
                type="text"
                required
                placeholder={labels.prefixPlaceholder}
                value={prefixInput}
                onChange={(e) => setPrefixInput(e.target.value)}
              />
              <button type="submit" className="btn btn-primary">
                {user.role === "admin" ? labels.authorizePrefixButton : labels.requestPrefixButton}
              </button>
              {user.role === "admin" && (
                <button type="button" className="btn btn-danger" onClick={() => handleRevokePrefix(prefixInput.trim())}>
                  {labels.revokePrefixButton}
                </button>
              )}
            </form>

            <form onSubmit={handlePushDesired} className="card" style={{ display: "grid", gap: 10 }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>{labels.pushDesiredButton}</h3>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
                  <span>{labels.asnLabel}</span>
                  <input className="input tabular-nums" value={asn} onChange={(e) => setAsn(e.target.value)} />
                </label>
                <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
                  <span>{labels.routerIdLabel}</span>
                  <input
                    className="input tabular-nums"
                    value={routerId}
                    onChange={(e) => setRouterId(e.target.value)}
                  />
                </label>
              </div>
              <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
                <span>{labels.prefixesListLabel}</span>
                <textarea
                  className="input tabular-nums"
                  rows={2}
                  value={announcePrefixes}
                  onChange={(e) => setAnnouncePrefixes(e.target.value)}
                />
                <span style={{ color: "var(--text-muted)", fontSize: 11 }}>{labels.prefixOptionalHint}</span>
              </label>
              <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
                <span>{labels.communitiesListLabel}</span>
                <textarea
                  className="input tabular-nums"
                  rows={2}
                  value={communitiesInput}
                  onChange={(e) => setCommunitiesInput(e.target.value)}
                />
              </label>

              {sessionDrafts.map((session, idx) => (
                <div
                  key={idx}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    border: "1px solid var(--border-subtle)",
                    backgroundColor: "var(--bg-inset)",
                    display: "grid",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong style={{ fontSize: 12 }}>#{idx + 1}</strong>
                    {sessionDrafts.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "4px 8px", fontSize: 11 }}
                        onClick={() => removeSessionDraft(idx)}
                      >
                        {labels.removeSessionButton}
                      </button>
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
                      <span>{labels.sessionNameLabel}</span>
                      <input
                        className="input"
                        value={session.name}
                        onChange={(e) => updateSessionDraft(idx, "name", e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
                      <span>{labels.multihopLabel}</span>
                      <input
                        className="input tabular-nums"
                        value={session.multihop}
                        onChange={(e) => updateSessionDraft(idx, "multihop", e.target.value)}
                      />
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 8 }}>
                    <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
                      <span>{labels.neighborIpLabel}</span>
                      <input
                        className="input tabular-nums"
                        value={session.neighbor_ip}
                        onChange={(e) => updateSessionDraft(idx, "neighbor_ip", e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
                      <span>{labels.neighborAsnLabel}</span>
                      <input
                        className="input tabular-nums"
                        value={session.neighbor_asn}
                        onChange={(e) => updateSessionDraft(idx, "neighbor_asn", e.target.value)}
                      />
                    </label>
                  </div>
                  <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
                    <span>{labels.bgpPasswordLabel}</span>
                    <input
                      className="input"
                      type="password"
                      value={session.password}
                      onChange={(e) => updateSessionDraft(idx, "password", e.target.value)}
                    />
                  </label>
                </div>
              ))}

              <button type="button" className="btn btn-secondary" onClick={addSessionDraft}>
                {labels.addSessionButton}
              </button>

              <button type="submit" className="btn btn-primary">
                {labels.pushDesiredButton}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Admin-only controls: registration policy, invites, user management, and prefix approvals */}
      {user.role === "admin" && (
        <section className="card" style={{ display: "grid", gap: 16 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>{labels.adminPanelHeading}</h2>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 13 }}>
            <span>{labels.registrationModeLabel}:</span>
            {(["open", "invite", "disabled"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className="btn btn-secondary"
                onClick={() => handleChangeRegistrationMode(m)}
                style={{
                  borderColor: regMode === m ? "var(--accent)" : undefined,
                  backgroundColor: regMode === m ? "rgba(56, 189, 248, 0.16)" : undefined,
                }}
              >
                {m}
              </button>
            ))}
            <button type="button" className="btn btn-success" onClick={handleCreateInvite}>
              {labels.createInviteButton}
            </button>
          </div>

          {generatedInvite && (
            <div style={{ fontSize: 13 }}>
              {labels.inviteCreated}: <code style={{ wordBreak: "break-all" }}>{generatedInvite}</code>
            </div>
          )}

          <form onSubmit={handleCreateUser} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              className="input"
              style={{ flex: "1 1 200px" }}
              type="email"
              required
              placeholder={labels.newUserEmailPlaceholder}
              value={newUserEmail}
              onChange={(e) => setNewUserEmail(e.target.value)}
            />
            <input
              className="input"
              style={{ flex: "1 1 200px" }}
              type="password"
              required
              minLength={10}
              placeholder={labels.newUserPasswordPlaceholder}
              value={newUserPassword}
              onChange={(e) => setNewUserPassword(e.target.value)}
            />
            <button type="submit" className="btn btn-primary">
              {labels.createUserButton}
            </button>
          </form>

          {/* Managed user accounts table with active/disabled toggles */}
          <div style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>{labels.usersListHeading}</h3>
            <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 6 }}>
              {managedUsers.map((account) => (
                <li
                  key={account.id}
                  style={{
                    padding: "8px 12px",
                    borderRadius: 8,
                    border: "1px solid var(--border-subtle)",
                    backgroundColor: "var(--bg-inset)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    flexWrap: "wrap",
                    fontSize: 13,
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong>{account.email}</strong>
                    <span className="badge badge-pending">{account.role}</span>
                    <span className={account.is_active ? "badge badge-ok" : "badge badge-error"}>
                      {account.is_active ? labels.userActiveBadge : labels.userDisabledBadge}
                    </span>
                  </span>
                  {account.id !== user.id && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => handleToggleUserActive(account)}
                    >
                      {account.is_active ? labels.disableUserButton : labels.enableUserButton}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>

          {/* Pending prefix authorization requests submitted by regular users */}
          <div style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>{labels.pendingRequestsHeading}</h3>
            {pendingRequests.length === 0 ? (
              <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 13 }}>
                {labels.noPendingRequests}
              </p>
            ) : (
              <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
                {pendingRequests.map((req) => (
                  <li
                    key={`${req.node_id}-${req.prefix}`}
                    style={{
                      padding: "10px 12px",
                      borderRadius: 8,
                      border: "1px solid var(--border-subtle)",
                      backgroundColor: "var(--bg-inset)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      flexWrap: "wrap",
                      fontSize: 13,
                    }}
                  >
                    <span>
                      <strong>{req.prefix}</strong> — {req.hostname}{" "}
                      {req.requested_by_email ? `(${req.requested_by_email})` : ""}
                    </span>
                    <button
                      type="button"
                      className="btn btn-success"
                      onClick={() => handleApproveRequest(req.node_id, req.prefix)}
                    >
                      {labels.approve}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
