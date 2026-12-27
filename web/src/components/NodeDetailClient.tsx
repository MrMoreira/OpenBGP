"use client";

import { LocationPicker } from "./Location";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { isAgentOutdated } from "@/lib/agent-version";
import { splitCommunityLines, splitLinesOrCommas } from "@/lib/format";
import type { AuthorizedPrefix, NodeConfig, NodeItem, PrefixRequest } from "@/lib/panel-types";
import AgentUpdateModal from "./AgentUpdateModal";
import CommunityBuilder from "./CommunityBuilder";
import RouteTopologyMap, { type TopologyPeer, type TopologyPrefix } from "./RouteTopologyMap";
import { AutoRefresh, EmptyState, LiveDot, StatusPill, TimeAgo, useApi } from "./ui/Bits";
import { Icon } from "./ui/Icon";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";

type TabId = "overview" | "config" | "prefixes" | "danger";

type IpMode = "v4" | "v6" | "dual";
type SessionRole =
  | ""
  | "upstream"
  | "downstream"
  | "peering"
  | "route_server"
  | "ibgp_mesh"
  | "route_reflector";

type RawNodeConfig = NodeConfig & {
  loopback_ips?: string[];
  manage_dummy_iface?: boolean;
};

type RawConfigSession = NodeConfig["sessions"][number] & {
  role?: string;
  provider?: string;
};

const VALID_ROLES = new Set<string>([
  "upstream",
  "downstream",
  "peering",
  "route_server",
  "ibgp_mesh",
  "route_reflector",
]);

function asSessionRole(raw: unknown): SessionRole {
  return typeof raw === "string" && VALID_ROLES.has(raw) ? (raw as SessionRole) : "";
}

type SessionDraft = {
  id: string;
  name: string;
  role: SessionRole;
  provider: string;
  ip_mode: IpMode;
  neighbor_ip: string;
  neighbor_ip_v6: string;
  neighbor_asn: string;
  multihop: string;
  password: string;
  has_password: boolean;
  source_address: string;
  source_address_v6: string;
  next_hop_self: boolean;
  rr_client: boolean;
};

let nextSessionDraftId = 0;
function makeSessionDraftId(): string {
  nextSessionDraftId += 1;
  return `session-draft-${nextSessionDraftId}`;
}

function isIpv6Address(ip: string): boolean {
  return ip.trim().includes(":");
}

// Strips trailing /32 or /128 for cleaner display on Interface IP chips.
function formatHostDisplay(cidr: string): string {
  return cidr.replace(/\/(?:32|128)$/, "");
}

// Auto-appends /32 (IPv4) or /128 (IPv6) when the user enters a bare host address.
function normalizeHostInput(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned || cleaned.includes("/")) return cleaned;
  return isIpv6Address(cleaned) ? `${cleaned}/128` : `${cleaned}/32`;
}

// Collapses paired <base> (IPv4) + <base>_v6 (IPv6) sessions with matching options
// back into a single Dual-Stack card on load.
function buildInitialSessionDrafts(config: NodeConfig | null): SessionDraft[] {
  const raw = config?.sessions ?? [];
  if (raw.length === 0) {
    return [
      {
        id: makeSessionDraftId(),
        name: "upstream1",
        role: "",
        provider: "",
        ip_mode: "v4",
        neighbor_ip: "",
        neighbor_ip_v6: "",
        neighbor_asn: "",
        multihop: "2",
        password: "",
        has_password: false,
        source_address: "",
        source_address_v6: "",
        next_hop_self: false,
        rr_client: false,
      },
    ];
  }

  const byName = new Map(raw.map((s) => [s.name, s]));
  const consumed = new Set<string>();
  const drafts: SessionDraft[] = [];

  for (const s of raw) {
    if (consumed.has(s.name)) continue;
    const isV6 = isIpv6Address(s.neighbor_ip);
    const pairedV6Name = `${s.name.slice(0, 29)}_v6`;
    const paired = !isV6 ? byName.get(pairedV6Name) : undefined;

    if (
      paired &&
      !consumed.has(paired.name) &&
      isIpv6Address(paired.neighbor_ip) &&
      paired.neighbor_asn === s.neighbor_asn &&
      paired.multihop === s.multihop &&
      paired.next_hop_self === s.next_hop_self &&
      paired.rr_client === s.rr_client
    ) {
      consumed.add(s.name);
      consumed.add(paired.name);
      drafts.push({
        id: makeSessionDraftId(),
        name: s.name,
        role: asSessionRole((s as RawConfigSession).role),
        provider: typeof (s as RawConfigSession).provider === "string" ? String((s as RawConfigSession).provider) : "",
        ip_mode: "dual",
        neighbor_ip: s.neighbor_ip,
        neighbor_ip_v6: paired.neighbor_ip,
        neighbor_asn: s.neighbor_asn ? String(s.neighbor_asn) : "",
        multihop: String(s.multihop),
        password: "",
        has_password: s.has_password || paired.has_password,
        source_address: s.source_address,
        source_address_v6: paired.source_address,
        next_hop_self: s.next_hop_self,
        rr_client: s.rr_client,
      });
      continue;
    }

    consumed.add(s.name);
    drafts.push({
      id: makeSessionDraftId(),
      name: s.name,
      role: asSessionRole((s as RawConfigSession).role),
      provider: typeof (s as RawConfigSession).provider === "string" ? String((s as RawConfigSession).provider) : "",
      ip_mode: isV6 ? "v6" : "v4",
      neighbor_ip: isV6 ? "" : s.neighbor_ip,
      neighbor_ip_v6: isV6 ? s.neighbor_ip : "",
      neighbor_asn: s.neighbor_asn ? String(s.neighbor_asn) : "",
      multihop: String(s.multihop),
      password: "",
      has_password: s.has_password,
      source_address: isV6 ? "" : s.source_address,
      source_address_v6: isV6 ? s.source_address : "",
      next_hop_self: s.next_hop_self,
      rr_client: s.rr_client,
    });
  }

  return drafts;
}

type Props = {
  appUrl?: string;
  isAdmin: boolean;
  node: NodeItem;
  config: NodeConfig | null;
  authorizedPrefixes: AuthorizedPrefix[];
  prefixRequests: PrefixRequest[];
};

// Detailed node workspace with sliding tabs for sessions, BGP desired state, prefixes, and danger zone.
export default function NodeDetailClient({
  appUrl = "",
  isAdmin,
  node,
  config,
  authorizedPrefixes,
  prefixRequests,
}: Props) {
  const router = useRouter();
  const t = useTranslations("nodes");
  const tDash = useTranslations("dashboard");
  const tPref = useTranslations("prefixes");
  const tSess = useTranslations("sessions");
  const tClone = useTranslations("clone");
  const tCommon = useTranslations("common");
  const tErr = useTranslations("errors");
  const { call } = useApi();
  const toast = useToast();

  const [tab, setTab] = useState<TabId>("overview");
  const tabsRef = useRef<HTMLDivElement>(null);
  const hostnameInputRef = useRef<HTMLInputElement>(null);
  const pendingHostnameFocusRef = useRef(false);
  const [indicator, setIndicator] = useState({ x: 0, w: 0 });

  // Node identity (display hostname + location) editor state.
  const [hostname, setHostname] = useState(node.hostname);
  const [location, setLocation] = useState(node.location);
  const [savingLoc, setSavingLoc] = useState(false);

  // Desired BGP configuration form state (prefilled from decrypted server config).
  const [asn, setAsn] = useState(config?.asn ? String(config.asn) : "64512");
  const [routerId, setRouterId] = useState(config?.router_id ?? "");
  const [prefixesText, setPrefixesText] = useState((config?.prefixes ?? []).join("\n"));
  const [communitiesText, setCommunitiesText] = useState((config?.communities ?? []).join("\n"));
  const [sessions, setSessions] = useState<SessionDraft[]>(() => buildInitialSessionDrafts(config));
  const [roleFilter, setRoleFilter] = useState<"all" | SessionRole>("all");
  const [pushing, setPushing] = useState(false);

  // Prefix form and revoke confirmation modal state.
  const [prefixInput, setPrefixInput] = useState("");
  const [prefixBusy, setPrefixBusy] = useState(false);
  const [togglingPrefix, setTogglingPrefix] = useState<string | null>(null);
  const [loopbackIps, setLoopbackIps] = useState<string[]>(() =>
    Array.isArray((config as RawNodeConfig | null)?.loopback_ips)
      ? ((config as RawNodeConfig).loopback_ips ?? [])
      : []
  );
  const [manageDummyIface, setManageDummyIface] = useState<boolean>(
    () => Boolean((config as RawNodeConfig | null)?.manage_dummy_iface)
  );
  const [loopbackInput, setLoopbackInput] = useState("");
  const [loopbackBusy, setLoopbackBusy] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);

  // Clone / duplicate BGP config modal state (Anycast / multi-node).
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneTargets, setCloneTargets] = useState<NodeItem[]>([]);
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [cloneTargetId, setCloneTargetId] = useState("");
  const [cloneKeepRouterId, setCloneKeepRouterId] = useState(false);
  const [cloneRouterId, setCloneRouterId] = useState("");
  const [cloning, setCloning] = useState(false);

  useEffect(() => setHostname(node.hostname), [node.hostname]);
  useEffect(() => setLocation(node.location), [node.location]);

  // Focuses the hostname input smoothly after jumping to the Overview tab from the heading pencil button.
  useEffect(() => {
    if (tab === "overview" && pendingHostnameFocusRef.current) {
      pendingHostnameFocusRef.current = false;
      hostnameInputRef.current?.focus();
      hostnameInputRef.current?.select();
    }
  }, [tab]);

  function startQuickRename() {
    if (tab === "overview") {
      hostnameInputRef.current?.focus();
      hostnameInputRef.current?.select();
    } else {
      pendingHostnameFocusRef.current = true;
      setTab("overview");
    }
  }

  // Measures the active tab button to slide the accent underline smoothly via transform.
  useLayoutEffect(() => {
    const container = tabsRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (!activeEl) return;
    setIndicator({ x: activeEl.offsetLeft, w: activeEl.offsetWidth });
  }, [tab]);

  async function saveNodeDetails(event: React.FormEvent) {
    event.preventDefault();
    const cleanedHostname = hostname.trim();
    if (!cleanedHostname) return;
    setSavingLoc(true);
    const res = await call(`/api/v1/admin/nodes/${node.id}`, "PATCH", {
      hostname: cleanedHostname,
      location,
    });
    setSavingLoc(false);
    if (!res.ok) {
      toast.error(res.message ?? tErr("SERVICE_UNAVAILABLE"));
      return;
    }
    toast.ok(t("node_details_saved"));
    router.refresh();
  }

  function updateSession<K extends keyof SessionDraft>(index: number, field: K, value: SessionDraft[K]) {
    setSessions((prev) =>
      prev.map((s, i) => {
        if (i !== index) return s;
        const next = { ...s, [field]: value };
        // Clear rr_client automatically if neighbor ASN no longer matches local ASN.
        if (field === "neighbor_asn" && String(value).trim() !== asn.trim()) {
          next.rr_client = false;
        }
        return next;
      })
    );
  }

  // Switches a session card between eBGP and iBGP presets.
  function setSessionMode(index: number, mode: "ebgp" | "ibgp") {
    setSessions((prev) =>
      prev.map((s, i) => {
        if (i !== index) return s;
        if (mode === "ibgp") {
          return {
            ...s,
            neighbor_asn: asn.trim() || s.neighbor_asn,
            next_hop_self: true,
          };
        }
        return {
          ...s,
          neighbor_asn: s.neighbor_asn === asn.trim() ? "" : s.neighbor_asn,
          rr_client: false,
        };
      })
    );
  }

  function addSession() {
    setSessions((prev) => [
      ...prev,
      {
        id: makeSessionDraftId(),
        name: `upstream${prev.length + 1}`,
        role: "",
        provider: "",
        ip_mode: "v4",
        neighbor_ip: "",
        neighbor_ip_v6: "",
        neighbor_asn: "",
        multihop: "2",
        password: "",
        has_password: false,
        source_address: "",
        source_address_v6: "",
        next_hop_self: false,
        rr_client: false,
      },
    ]);
  }

  function removeSession(index: number) {
    setSessions((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  }

  async function pushConfig(event: React.FormEvent) {
    event.preventDefault();
    setPushing(true);
    const serializedSessions = sessions.flatMap((s) => {
      const isIbgp = Number(s.neighbor_asn) === Number(asn) && Number(asn) > 0;
      const baseName = s.name.trim();
      const shared = {
        neighbor_asn: Number(s.neighbor_asn),
        multihop: Number(s.multihop || 0),
        password: s.password,
        ...(s.role ? { role: s.role } : {}),
        ...(s.provider.trim() ? { provider: s.provider.trim() } : {}),
        ...(s.next_hop_self ? { next_hop_self: true } : {}),
        ...(isIbgp && s.rr_client ? { rr_client: true } : {}),
      };
      if (s.ip_mode === "v6") {
        return [
          {
            name: baseName,
            neighbor_ip: s.neighbor_ip_v6.trim(),
            ...(s.source_address_v6.trim() ? { source_address: s.source_address_v6.trim() } : {}),
            ...shared,
          },
        ];
      }
      if (s.ip_mode === "dual") {
        const v6Name = `${baseName.slice(0, 29)}_v6`;
        return [
          {
            name: baseName,
            neighbor_ip: s.neighbor_ip.trim(),
            ...(s.source_address.trim() ? { source_address: s.source_address.trim() } : {}),
            ...shared,
          },
          {
            name: v6Name,
            neighbor_ip: s.neighbor_ip_v6.trim(),
            ...(s.source_address_v6.trim() ? { source_address: s.source_address_v6.trim() } : {}),
            ...shared,
          },
        ];
      }
      return [
        {
          name: baseName,
          neighbor_ip: s.neighbor_ip.trim(),
          ...(s.source_address.trim() ? { source_address: s.source_address.trim() } : {}),
          ...shared,
        },
      ];
    });

    const payload = {
      asn: Number(asn),
      router_id: routerId.trim(),
      prefixes: splitLinesOrCommas(prefixesText),
      communities: splitCommunityLines(communitiesText),
      ...(manageDummyIface ? { manage_dummy_iface: true } : {}),
      ...(loopbackIps.length > 0 ? { loopback_ips: loopbackIps } : {}),
      sessions: serializedSessions,
    };

    const res = await call(`/api/v1/admin/nodes/${node.id}/desired`, "PUT", payload);
    setPushing(false);
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    toast.ok(tDash("desired_queued", { revision: String(res.data.revision) }));
    router.refresh();
  }

  async function submitPrefix(event: React.FormEvent) {
    event.preventDefault();
    const cleaned = prefixInput.trim();
    if (!cleaned) return;
    setPrefixBusy(true);
    const endpoint = isAdmin
      ? `/api/v1/admin/nodes/${node.id}/prefix-authorizations`
      : `/api/v1/nodes/${node.id}/prefix-authorization-requests`;
    const res = await call(endpoint, "POST", { prefixes: [cleaned] });
    setPrefixBusy(false);
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    setPrefixInput("");
    toast.ok(isAdmin ? tDash("prefix_saved") : tDash("prefix_requested"));
    router.refresh();
  }

  async function togglePrefixAnnouncement(prefix: string) {
    if (!config || !config.asn || !config.router_id || config.sessions.length === 0) {
      toast.error(t("prefix_toggle_need_session"));
      return;
    }

    const current = splitLinesOrCommas(prefixesText);
    const isAnnounced = current.includes(prefix);
    const nextPrefixes = isAnnounced
      ? current.filter((item) => item !== prefix)
      : [...current, prefix];

    const payload = {
      asn: config.asn,
      router_id: config.router_id,
      prefixes: nextPrefixes,
      communities: config.communities,
      ...(manageDummyIface ? { manage_dummy_iface: true } : {}),
      ...(loopbackIps.length > 0 ? { loopback_ips: loopbackIps } : {}),
      sessions: config.sessions.map((s) => {
        const meta = s as RawConfigSession;
        const role = asSessionRole(meta.role);
        const provider = typeof meta.provider === "string" ? meta.provider.trim() : "";
        return {
          name: s.name,
          neighbor_ip: s.neighbor_ip,
          neighbor_asn: s.neighbor_asn ?? config.asn,
          multihop: s.multihop,
          password: "",
          ...(role ? { role } : {}),
          ...(provider ? { provider } : {}),
          ...(s.source_address ? { source_address: s.source_address } : {}),
          ...(s.next_hop_self ? { next_hop_self: true } : {}),
          ...(s.rr_client ? { rr_client: true } : {}),
        };
      }),
    };

    setTogglingPrefix(prefix);
    const res = await call(`/api/v1/admin/nodes/${node.id}/desired`, "PUT", payload);
    setTogglingPrefix(null);
    if (!res.ok) {
      toast.error(res.message ?? tErr("SERVICE_UNAVAILABLE"));
      return;
    }

    setPrefixesText(nextPrefixes.join("\n"));
    toast.ok(
      isAnnounced
        ? t("prefix_withdrawn_toast", { prefix, revision: String(res.data.revision) })
        : t("prefix_announced_toast", { prefix, revision: String(res.data.revision) })
    );
    router.refresh();
  }

  async function persistLoopbackIps(
    nextIps: string[],
    options?: { added?: string; nextEnabled?: boolean; toggled?: boolean }
  ) {
    if (!config || !config.asn || !config.router_id || config.sessions.length === 0) {
      toast.error(t("prefix_toggle_need_session"));
      return false;
    }

    const effectiveEnabled = options?.nextEnabled ?? manageDummyIface;

    const payload = {
      asn: config.asn,
      router_id: config.router_id,
      prefixes: splitLinesOrCommas(prefixesText),
      communities: config.communities,
      ...(effectiveEnabled ? { manage_dummy_iface: true } : {}),
      ...(nextIps.length > 0 ? { loopback_ips: nextIps } : {}),
      sessions: config.sessions.map((s) => {
        const meta = s as RawConfigSession;
        const role = asSessionRole(meta.role);
        const provider = typeof meta.provider === "string" ? meta.provider.trim() : "";
        return {
          name: s.name,
          neighbor_ip: s.neighbor_ip,
          neighbor_asn: s.neighbor_asn ?? config.asn,
          multihop: s.multihop,
          password: "",
          ...(role ? { role } : {}),
          ...(provider ? { provider } : {}),
          ...(s.source_address ? { source_address: s.source_address } : {}),
          ...(s.next_hop_self ? { next_hop_self: true } : {}),
          ...(s.rr_client ? { rr_client: true } : {}),
        };
      }),
    };

    setLoopbackBusy(true);
    const res = await call(`/api/v1/admin/nodes/${node.id}/desired`, "PUT", payload);
    setLoopbackBusy(false);
    if (!res.ok) {
      toast.error(res.message ?? tErr("SERVICE_UNAVAILABLE"));
      return false;
    }

    const saved = Array.isArray((res.data.desired as RawNodeConfig | undefined)?.loopback_ips)
      ? ((res.data.desired as RawNodeConfig).loopback_ips ?? nextIps)
      : nextIps;
    setLoopbackIps(saved);
    setManageDummyIface(effectiveEnabled);
    if (options?.toggled) {
      toast.ok(
        effectiveEnabled
          ? t("loopback_enabled_toast", { revision: String(res.data.revision) })
          : t("loopback_disabled_toast", { revision: String(res.data.revision) })
      );
    } else if (options?.added) {
      toast.ok(t("loopback_added_toast", { ip: options.added, revision: String(res.data.revision) }));
    } else {
      toast.ok(t("loopback_removed_toast", { revision: String(res.data.revision) }));
    }
    router.refresh();
    return true;
  }

  async function toggleDummyIface() {
    await persistLoopbackIps(loopbackIps, { nextEnabled: !manageDummyIface, toggled: true });
  }

  async function addLoopbackIp(event: React.FormEvent) {
    event.preventDefault();
    const cleaned = normalizeHostInput(loopbackInput);
    if (!cleaned) return;
    if (loopbackIps.includes(cleaned)) {
      setLoopbackInput("");
      return;
    }
    const ok = await persistLoopbackIps([...loopbackIps, cleaned], { added: cleaned });
    if (ok) setLoopbackInput("");
  }

  async function removeLoopbackIp(target: string) {
    await persistLoopbackIps(loopbackIps.filter((item) => item !== target));
  }

  async function confirmRevoke() {
    if (!revokeTarget) return;
    const target = revokeTarget;
    setRevokeTarget(null);
    const res = await call(`/api/v1/admin/nodes/${node.id}/prefix-authorizations`, "DELETE", {
      prefixes: [target],
    });
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    toast.ok(tDash("prefix_revoked"));
    router.refresh();
  }

  async function confirmDeleteNode() {
    setDeleting(true);
    const res = await call(`/api/v1/admin/nodes/${node.id}`, "DELETE");
    setDeleting(false);
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    toast.ok(tDash("node_removed"));
    router.push("/nodes");
    router.refresh();
  }

  async function openCloneModal() {
    setCloneOpen(true);
    setCloneKeepRouterId(false);
    setCloneRouterId("");
    setLoadingTargets(true);
    const res = await call("/api/v1/admin/nodes", "GET");
    setLoadingTargets(false);
    if (!res.ok) {
      toast.error(res.message ?? tErr("SERVICE_UNAVAILABLE"));
      return;
    }
    const list = Array.isArray(res.data.nodes) ? (res.data.nodes as NodeItem[]) : [];
    const others = list.filter((item) => item.id !== node.id);
    setCloneTargets(others);
    setCloneTargetId(others[0]?.id ?? "");
  }

  async function submitClone(event: React.FormEvent) {
    event.preventDefault();
    if (!cloneTargetId) return;
    setCloning(true);
    const payload: Record<string, unknown> = {
      target_node_id: cloneTargetId,
      keepRouterId: cloneKeepRouterId,
    };
    if (!cloneKeepRouterId && cloneRouterId.trim()) {
      payload.router_id = cloneRouterId.trim();
    }
    const res = await call(`/api/v1/nodes/${node.id}/clone`, "POST", payload);
    setCloning(false);
    if (!res.ok) {
      toast.error(res.message ?? tErr("SERVICE_UNAVAILABLE"));
      return;
    }
    setCloneOpen(false);
    const rev = String(res.data.revision ?? 1);
    const skipped = Array.isArray(res.data.skipped_prefixes) ? res.data.skipped_prefixes.length : 0;
    if (res.data.needs_router_id) {
      toast.ok(tClone("success_needs_router_id", { revision: rev }));
    } else if (skipped > 0) {
      toast.ok(tClone("success_skipped", { revision: rev, skipped }));
    } else {
      toast.ok(tClone("success", { revision: rev }));
    }
    router.refresh();
  }

  const tabItems: Array<{ id: TabId; label: string }> = [
    { id: "overview", label: t("tab_overview") },
    { id: "config", label: t("tab_config") },
    { id: "prefixes", label: `${t("tab_prefixes")} (${authorizedPrefixes.length})` },
    { id: "danger", label: t("tab_danger") },
  ];

  // Build per-node topology view combining configured BGP state and live session health.
  const topologyPrefixes: TopologyPrefix[] = Array.from(
    new Set([...(config?.prefixes ?? []), ...authorizedPrefixes.map((p) => p.prefix)])
  ).map((prefix) => ({ prefix, nodeIds: [node.id] }));

  const liveSessionMap = new Map(node.sessions.map((s) => [s.name, s.code]));
  const topologyPeers: TopologyPeer[] = config?.sessions.length
    ? config.sessions.map((s) => {
        const code = liveSessionMap.get(s.name);
        const state: TopologyPeer["state"] =
          code === "SESSION_ESTABLISHED" ? "established" : code ? "down" : "pending";
        const subtitleParts: string[] = [];
        if (s.neighbor_asn) subtitleParts.push(`AS${s.neighbor_asn}`);
        if (s.neighbor_ip) subtitleParts.push(s.neighbor_ip);
        const family: "v4" | "v6" | undefined = s.neighbor_ip.includes(":")
          ? "v6"
          : s.neighbor_ip
            ? "v4"
            : undefined;
        const role = asSessionRole((s as RawConfigSession).role);
        const provider =
          typeof (s as RawConfigSession).provider === "string"
            ? String((s as RawConfigSession).provider).trim()
            : "";
        return {
          key: `${node.id}:${s.name}`,
          name: s.name,
          subtitle: subtitleParts.join(" · ") || undefined,
          nodeId: node.id,
          state,
          family,
          roleLabel: role ? t(`session_role_${role}`) : undefined,
          provider: provider || undefined,
        };
      })
    : node.sessions.map((s) => ({
        key: `${node.id}:${s.name}`,
        name: s.name,
        nodeId: node.id,
        state: s.code === "SESSION_ESTABLISHED" ? "established" : "down",
      }));

  return (
    <>
      <AutoRefresh seconds={15} />

      <Link href="/nodes" className="back-link">
        <Icon name="arrowLeft" size={15} />
        {tCommon("back_to_nodes")}
      </Link>

      <div className="page-head">
        <div className="stack" style={{ gap: 6 }}>
          <div className="row" style={{ gap: 10 }}>
            <LiveDot lastSeen={node.last_seen_at} />
            <h1>{node.hostname}</h1>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              aria-label={t("rename_node_aria")}
              title={t("rename_node_aria")}
              onClick={startQuickRename}
            >
              <svg
                width={15}
                height={15}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
            </button>
            <StatusPill status={node.status} />
          </div>
          <div className="row muted" style={{ fontSize: 13 }}>
            {node.location && (
              <span className="row" style={{ gap: 5 }}>
                <Icon name="pin" size={14} />
                {node.location}
              </span>
            )}
            <span className="num">
              {tDash("revision_label")} {node.applied_revision}/{node.desired_revision}
            </span>
            <span>
              {t("last_seen")}: <TimeAgo iso={node.last_seen_at} fallback={tCommon("never")} />
            </span>
            <span className="row" style={{ gap: 6 }}>
              <span className="mono faint">
                {node.agent_version?.trim()
                  ? `v${node.agent_version.trim().replace(/^v/i, "")}`
                  : t("agent_version_legacy")}
              </span>
              {isAgentOutdated(node.agent_version) && (
                <button
                  type="button"
                  className="chip"
                  style={{ fontSize: 11, padding: "1px 8px", minHeight: 0 }}
                  onClick={() => setUpdateOpen(true)}
                >
                  {t("agent_update_chip")}
                </button>
              )}
            </span>
          </div>
        </div>

        <div className="row" style={{ gap: 8 }}>
          {isAdmin && config && (
            <button type="button" className="btn btn-secondary" onClick={openCloneModal}>
              <Icon name="copy" size={15} />
              {tClone("button")}
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => router.refresh()}>
            <Icon name="refresh" size={15} />
            {tCommon("refresh")}
          </button>
        </div>
      </div>

      {node.error_code && (
        <div className="notice notice-bad" style={{ marginBottom: 18 }} role="alert">
          <Icon name="alert" size={16} />
          <span>{tErr.has(node.error_code) ? tErr(node.error_code) : node.error_code}</span>
        </div>
      )}

      <div className="tabs" role="tablist" ref={tabsRef}>
        {tabItems.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            className="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
        <span
          className="tab-ind"
          aria-hidden="true"
          style={{ ["--x" as string]: `${indicator.x}px`, ["--w" as string]: indicator.w }}
        />
      </div>

      {tab === "overview" && (
        <div className="stack-lg rise">
          <section className="card">
            <dl className="kv">
              <div>
                <dt>{tDash("revision_label")}</dt>
                <dd className="num">
                  {node.applied_revision} / {node.desired_revision}
                </dd>
              </div>
              <div>
                <dt>{t("last_seen")}</dt>
                <dd>
                  <TimeAgo iso={node.last_seen_at} fallback={tCommon("never")} />
                </dd>
              </div>
              <div>
                <dt>{tDash("location_label")}</dt>
                <dd>{node.location || tDash("unassigned_location")}</dd>
              </div>
              <div>
                <dt>ID</dt>
                <dd className="mono" style={{ fontSize: 12 }}>
                  {node.id.slice(0, 8)}
                </dd>
              </div>
            </dl>
          </section>

          <RouteTopologyMap
            nodes={[node]}
            prefixes={topologyPrefixes}
            peers={topologyPeers}
            communities={config?.communities ?? []}
            nodeAsns={{ [node.id]: config?.asn ?? null }}
          />

          <section className="card card-flush">
            <div className="list-item">
              <h2>{tDash("sessions_heading")}</h2>
              <span className="pill">{node.sessions.length}</span>
            </div>
            {node.sessions.length === 0 ? (
              <EmptyState icon="activity" title={tDash("no_sessions")} />
            ) : (
              <div className="list">
                {node.sessions.map((s) => {
                  const up = s.code === "SESSION_ESTABLISHED";
                  return (
                    <div key={s.name} className="list-item">
                      <span className="row" style={{ gap: 8 }}>
                        <span className={`dot ${up ? "dot-ok dot-live" : "dot-bad"}`} />
                        <strong className="mono">{s.name}</strong>
                      </span>
                      <span className={`pill ${up ? "pill-ok" : "pill-bad"}`}>
                        {up ? tDash("session_established") : tDash("session_not_established")}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <h2>{t("node_details_heading")}</h2>
            </div>
            <form onSubmit={saveNodeDetails} className="stack" style={{ gap: 12 }}>
              <div className="form-grid">
                <label className="field">
                  <span>{t("hostname_label")}</span>
                  <input
                    ref={hostnameInputRef}
                    className="input input-mono"
                    required
                    maxLength={253}
                    placeholder={t("hostname_placeholder")}
                    value={hostname}
                    onChange={(e) => setHostname(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>{tDash("location_label")}</span>
                  <input
                    className="input"
                    placeholder={tDash("location_placeholder")}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                  />
                </label>
              </div>
              <LocationPicker value={location} onChange={setLocation} />
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button type="submit" className="btn btn-secondary" disabled={savingLoc}>
                  {savingLoc && <span className="spinner" aria-hidden="true" />}
                  {t("save_node_button")}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {tab === "config" && (
        <form onSubmit={pushConfig} className="card stack-lg rise">
          {!config && (
            <div className="notice">
              <Icon name="terminal" size={16} />
              <span>{t("no_config_yet")}</span>
            </div>
          )}

          <div className="form-grid">
            <label className="field">
              <span>{tSess("form.asn_label")}</span>
              <input
                className="input input-mono"
                required
                value={asn}
                onChange={(e) => setAsn(e.target.value)}
              />
            </label>
            <label className="field">
              <span>{tDash("router_id_label")}</span>
              <input
                className="input input-mono"
                required
                placeholder="198.51.100.10"
                value={routerId}
                onChange={(e) => setRouterId(e.target.value)}
              />
              <span className="hint">{t("router_id_v4_hint")}</span>
            </label>
          </div>

          <div className="grid-2">
            <label className="field">
              <span>{tDash("prefixes_list_label")}</span>
              <textarea
                className="textarea"
                placeholder={"198.51.100.0/24\n2001:470:1::/48"}
                value={prefixesText}
                onChange={(e) => setPrefixesText(e.target.value)}
              />
              <span className="hint">{t("dual_stack_prefixes_hint")}</span>
            </label>
            <CommunityBuilder value={communitiesText} onChange={setCommunitiesText} />
          </div>

          <div className="stack">
            <div className="row-between">
              <h2>{tSess("title")}</h2>
              <button type="button" className="btn btn-secondary btn-sm" onClick={addSession}>
                <Icon name="plus" size={14} />
                {tDash("add_session_button")}
              </button>
            </div>

            {sessions.length > 1 && (
              <div className="chips">
                <button
                  type="button"
                  className="chip"
                  aria-pressed={roleFilter === "all"}
                  onClick={() => setRoleFilter("all")}
                >
                  {t("session_filter_all")} <small>{sessions.length}</small>
                </button>
                {(
                  [
                    "upstream",
                    "downstream",
                    "peering",
                    "route_server",
                    "ibgp_mesh",
                    "route_reflector",
                  ] as const
                )
                  .filter((r) => sessions.some((s) => s.role === r))
                  .map((r) => (
                    <button
                      key={r}
                      type="button"
                      className="chip"
                      aria-pressed={roleFilter === r}
                      onClick={() => setRoleFilter(roleFilter === r ? "all" : r)}
                    >
                      {t(`session_role_${r}`)}{" "}
                      <small>{sessions.filter((s) => s.role === r).length}</small>
                    </button>
                  ))}
              </div>
            )}

            {sessions.map((session, idx) => {
              if (roleFilter !== "all" && session.role !== roleFilter) return null;
              const isIbgp = asn.trim() !== "" && session.neighbor_asn.trim() === asn.trim();
              return (
                <div key={session.id} className="session-card">
                  <div className="row-between" style={{ gap: 10, flexWrap: "wrap" }}>
                    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                      <span className="pill pill-accent">#{idx + 1}</span>
                      <div className="seg" role="group">
                        <button
                          type="button"
                          aria-pressed={!isIbgp}
                          onClick={() => setSessionMode(idx, "ebgp")}
                        >
                          {t("session_type_ebgp")}
                        </button>
                        <button
                          type="button"
                          aria-pressed={isIbgp}
                          onClick={() => setSessionMode(idx, "ibgp")}
                        >
                          {t("session_type_ibgp")}
                        </button>
                      </div>
                      <div className="seg" role="group">
                        <button
                          type="button"
                          aria-pressed={session.ip_mode === "v4"}
                          onClick={() => updateSession(idx, "ip_mode", "v4")}
                        >
                          {t("ip_mode_v4")}
                        </button>
                        <button
                          type="button"
                          aria-pressed={session.ip_mode === "v6"}
                          onClick={() => updateSession(idx, "ip_mode", "v6")}
                        >
                          {t("ip_mode_v6")}
                        </button>
                        <button
                          type="button"
                          aria-pressed={session.ip_mode === "dual"}
                          onClick={() => updateSession(idx, "ip_mode", "dual")}
                        >
                          {t("ip_mode_dual")}
                        </button>
                      </div>
                    </div>
                    {sessions.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => removeSession(idx)}
                      >
                        <Icon name="trash" size={14} />
                        {tDash("remove_session_button")}
                      </button>
                    )}
                  </div>

                  <div className="form-grid">
                    <label className="field">
                      <span>{tDash("session_name_label")}</span>
                      <input
                        className="input input-mono"
                        required
                        maxLength={session.ip_mode === "dual" ? 29 : 32}
                        value={session.name}
                        onChange={(e) => updateSession(idx, "name", e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>{tDash("neighbor_asn_label")}</span>
                      <input
                        className="input input-mono"
                        required
                        placeholder={isIbgp ? asn : "64515"}
                        value={session.neighbor_asn}
                        onChange={(e) => updateSession(idx, "neighbor_asn", e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>{tDash("multihop_label")}</span>
                      <input
                        className="input input-mono"
                        value={session.multihop}
                        onChange={(e) => updateSession(idx, "multihop", e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>{tDash("bgp_password_label")}</span>
                      <input
                        className="input"
                        type="password"
                        placeholder={session.has_password ? t("password_kept_hint") : ""}
                        value={session.password}
                        onChange={(e) => updateSession(idx, "password", e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="form-grid">
                    <label className="field">
                      <span>{t("session_role_label")}</span>
                      <select
                        className="select"
                        value={session.role}
                        onChange={(e) =>
                          updateSession(idx, "role", asSessionRole(e.target.value))
                        }
                      >
                        <option value="">{t("session_role_none")}</option>
                        <option value="upstream">{t("session_role_upstream")}</option>
                        <option value="downstream">{t("session_role_downstream")}</option>
                        <option value="peering">{t("session_role_peering")}</option>
                        <option value="route_server">{t("session_role_route_server")}</option>
                        <option value="ibgp_mesh">{t("session_role_ibgp_mesh")}</option>
                        <option value="route_reflector">{t("session_role_route_reflector")}</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>{t("session_provider_label")}</span>
                      <input
                        className="input"
                        maxLength={48}
                        placeholder={t("session_provider_placeholder")}
                        value={session.provider}
                        onChange={(e) => updateSession(idx, "provider", e.target.value)}
                      />
                    </label>
                  </div>

                  {session.ip_mode === "v4" && (
                    <div className="form-grid">
                      <label className="field">
                        <span>{t("neighbor_ipv4_label")}</span>
                        <input
                          className="input input-mono"
                          required
                          placeholder="169.254.169.254"
                          value={session.neighbor_ip}
                          onChange={(e) => updateSession(idx, "neighbor_ip", e.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span>{t("source_ipv4_label")}</span>
                        <input
                          className="input input-mono"
                          placeholder="198.51.100.1"
                          value={session.source_address}
                          onChange={(e) => updateSession(idx, "source_address", e.target.value)}
                        />
                      </label>
                    </div>
                  )}

                  {session.ip_mode === "v6" && (
                    <div className="form-grid">
                      <label className="field">
                        <span>{t("neighbor_ipv6_label")}</span>
                        <input
                          className="input input-mono"
                          required
                          placeholder="2001:470:1::1"
                          value={session.neighbor_ip_v6}
                          onChange={(e) => updateSession(idx, "neighbor_ip_v6", e.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span>{t("source_ipv6_label")}</span>
                        <input
                          className="input input-mono"
                          placeholder="2001:470:1::2"
                          value={session.source_address_v6}
                          onChange={(e) => updateSession(idx, "source_address_v6", e.target.value)}
                        />
                      </label>
                    </div>
                  )}

                  {session.ip_mode === "dual" && (
                    <div className="stack" style={{ gap: 10 }}>
                      <div className="grid-2">
                        <div className="stack" style={{ gap: 10 }}>
                          <label className="field">
                            <span>{t("neighbor_ipv4_label")}</span>
                            <input
                              className="input input-mono"
                              required
                              placeholder="169.254.169.254"
                              value={session.neighbor_ip}
                              onChange={(e) => updateSession(idx, "neighbor_ip", e.target.value)}
                            />
                          </label>
                          <label className="field">
                            <span>{t("source_ipv4_label")}</span>
                            <input
                              className="input input-mono"
                              placeholder="198.51.100.1"
                              value={session.source_address}
                              onChange={(e) => updateSession(idx, "source_address", e.target.value)}
                            />
                          </label>
                        </div>
                        <div className="stack" style={{ gap: 10 }}>
                          <label className="field">
                            <span>{t("neighbor_ipv6_label")}</span>
                            <input
                              className="input input-mono"
                              required
                              placeholder="2001:470:1::1"
                              value={session.neighbor_ip_v6}
                              onChange={(e) => updateSession(idx, "neighbor_ip_v6", e.target.value)}
                            />
                          </label>
                          <label className="field">
                            <span>{t("source_ipv6_label")}</span>
                            <input
                              className="input input-mono"
                              placeholder="2001:470:1::2"
                              value={session.source_address_v6}
                              onChange={(e) => updateSession(idx, "source_address_v6", e.target.value)}
                            />
                          </label>
                        </div>
                      </div>
                      <span className="hint">
                        {t("dual_stack_session_hint", {
                          name: (session.name.trim() || "upstream").slice(0, 29),
                        })}
                      </span>
                    </div>
                  )}

                  <div className="row" style={{ gap: 18 }}>
                    <label className="row" style={{ gap: 8, cursor: "pointer", fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={session.next_hop_self}
                        onChange={(e) => updateSession(idx, "next_hop_self", e.target.checked)}
                      />
                      <span>{t("next_hop_self_label")}</span>
                    </label>
                    {isIbgp && (
                      <label className="row" style={{ gap: 8, cursor: "pointer", fontSize: 13 }}>
                        <input
                          type="checkbox"
                          checked={session.rr_client}
                          onChange={(e) => updateSession(idx, "rr_client", e.target.checked)}
                        />
                        <span>{t("rr_client_label")}</span>
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button type="submit" className="btn btn-primary" disabled={pushing}>
              {pushing && <span className="spinner" aria-hidden="true" />}
              {tDash("push_desired_button")}
            </button>
          </div>
        </form>
      )}

      {tab === "prefixes" && (
        <div className="stack-lg rise">
          <section className="card">
            <div className="card-head">
              <h2>{isAdmin ? tDash("prefix_auth_heading") : tDash("prefix_request_heading")}</h2>
            </div>
            <form onSubmit={submitPrefix} className="row">
              <input
                className="input input-mono"
                style={{ maxWidth: 320 }}
                required
                placeholder={tDash("prefix_placeholder")}
                value={prefixInput}
                onChange={(e) => setPrefixInput(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={prefixBusy}>
                {prefixBusy && <span className="spinner" aria-hidden="true" />}
                {isAdmin ? tDash("authorize_prefix_button") : tDash("request_prefix_button")}
              </button>
            </form>
          </section>

          <section className="card card-flush">
            <div className="list-item">
              <h2>{tDash("prefix_auth_heading")}</h2>
              <span className="pill">{authorizedPrefixes.length}</span>
            </div>
            {authorizedPrefixes.length === 0 ? (
              <EmptyState icon="shield" title={tPref("empty_authorized")} />
            ) : (
              <div className="list">
                {authorizedPrefixes.map((p) => {
                  const announcedSet = new Set(splitLinesOrCommas(prefixesText));
                  const isAnnounced = announcedSet.has(p.prefix);
                  const isBusyRow = togglingPrefix === p.prefix;
                  return (
                    <div key={p.prefix} className="list-item">
                      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                        <span className="tag">{p.prefix}</span>
                        <span className={`pill ${isAnnounced ? "pill-ok" : ""}`}>
                          <span
                            className={`dot ${isAnnounced ? "dot-ok dot-live" : ""}`}
                            aria-hidden="true"
                          />
                          {isAnnounced
                            ? t("prefix_state_announced")
                            : t("prefix_state_not_announced")}
                        </span>
                      </div>
                      <div className="row" style={{ gap: 8 }}>
                        <span className="faint" style={{ fontSize: 12 }}>
                          <TimeAgo iso={p.authorized_at} />
                        </span>
                        {isAdmin && (
                          <button
                            type="button"
                            className={`btn btn-sm ${isAnnounced ? "btn-secondary" : "btn-success"}`}
                            disabled={togglingPrefix !== null}
                            onClick={() => togglePrefixAnnouncement(p.prefix)}
                          >
                            {isBusyRow && <span className="spinner" aria-hidden="true" />}
                            {isAnnounced
                              ? t("prefix_action_stop")
                              : t("prefix_action_announce")}
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setRevokeTarget(p.prefix)}
                          >
                            {tDash("revoke_prefix_button")}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="card card-flush">
            <div className="list-item" style={{ gap: 12, flexWrap: "wrap" }}>
              <div>
                <h2>{t("loopback_heading")}</h2>
                <p className="muted" style={{ marginTop: 4, fontSize: 12.5 }}>
                  {t("loopback_desc")}
                </p>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <span className={`pill ${manageDummyIface ? "pill-ok" : ""}`}>
                  <span
                    className={`dot ${manageDummyIface ? "dot-ok dot-live" : ""}`}
                    aria-hidden="true"
                  />
                  {manageDummyIface
                    ? t("loopback_state_enabled")
                    : t("loopback_state_disabled")}
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    className={`btn btn-sm ${manageDummyIface ? "btn-secondary" : "btn-success"}`}
                    disabled={loopbackBusy}
                    onClick={toggleDummyIface}
                  >
                    {loopbackBusy && <span className="spinner" aria-hidden="true" />}
                    {manageDummyIface
                      ? t("loopback_action_disable")
                      : t("loopback_action_enable")}
                  </button>
                )}
              </div>
            </div>
            <div style={{ padding: "14px 18px" }} className="stack">
              {loopbackIps.length > 0 ? (
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  {loopbackIps.map((ip) => {
                    const isV6 = ip.includes(":");
                    const displayIp = formatHostDisplay(ip);
                    return (
                      <span
                        key={ip}
                        className="tag row"
                        title={ip}
                        style={{ gap: 6, paddingRight: isAdmin ? 6 : undefined }}
                      >
                        <span
                          className="pill"
                          style={{
                            fontSize: 10,
                            padding: "1px 6px",
                            minHeight: 0,
                          }}
                        >
                          {isV6 ? "v6" : "v4"}
                        </span>
                        <span className="mono">{displayIp}</span>
                        {isAdmin && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon btn-sm"
                            aria-label={t("loopback_remove_aria", { ip: displayIp })}
                            disabled={loopbackBusy}
                            onClick={() => removeLoopbackIp(ip)}
                            style={{ padding: 2 }}
                          >
                            <Icon name="x" size={12} />
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
              ) : (
                <p className="muted" style={{ fontSize: 12.5 }}>
                  {t("loopback_empty")}
                </p>
              )}

              {isAdmin && (
                <form onSubmit={addLoopbackIp} className="row" style={{ gap: 8 }}>
                  <input
                    className="input input-mono"
                    style={{ maxWidth: 320 }}
                    required
                    placeholder={t("loopback_placeholder")}
                    value={loopbackInput}
                    onChange={(e) => setLoopbackInput(e.target.value)}
                  />
                  <button type="submit" className="btn btn-secondary" disabled={loopbackBusy}>
                    {loopbackBusy && <span className="spinner" aria-hidden="true" />}
                    <Icon name="plus" size={14} />
                    {t("loopback_add_button")}
                  </button>
                </form>
              )}

              <div className="notice" style={{ fontSize: 12.5 }}>
                <Icon name="shield" size={15} />
                <span>{t("loopback_optin_note")}</span>
              </div>
            </div>
          </section>

          {prefixRequests.length > 0 && (
            <section className="card card-flush">
              <div className="list-item">
                <h2>{tDash("pending_requests_heading")}</h2>
                <span className="pill pill-warn">{prefixRequests.length}</span>
              </div>
              <div className="list">
                {prefixRequests.map((req) => (
                  <div key={`${req.node_id}-${req.prefix}`} className="list-item">
                    <span className="tag">{req.prefix}</span>
                    <span className={`pill ${req.status === "approved" ? "pill-ok" : "pill-warn"}`}>
                      {req.status === "approved" ? tPref("status_approved") : tPref("status_pending")}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {tab === "danger" && (
        <section className="card danger-zone stack rise">
          <div>
            <h2>{t("danger_title")}</h2>
            <p className="muted prose" style={{ marginTop: 6 }}>
              {t("danger_desc")}
            </p>
          </div>
          <div>
            <button type="button" className="btn btn-danger" onClick={() => setDeleteOpen(true)}>
              <Icon name="trash" size={15} />
              {tDash("remove_node_button")}
            </button>
          </div>
        </section>
      )}

      <Modal
        open={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        title={tPref("revoke_title")}
        description={tDash("prefix_revoke_confirm")}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setRevokeTarget(null)}>
              {tCommon("cancel")}
            </button>
            <button type="button" className="btn btn-danger" onClick={confirmRevoke}>
              {tCommon("confirm")}
            </button>
          </>
        }
      >
        {revokeTarget && <span className="tag">{revokeTarget}</span>}
      </Modal>

      <Modal
        open={cloneOpen}
        onClose={() => setCloneOpen(false)}
        title={tClone("title")}
        description={tClone("desc", { hostname: node.hostname })}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setCloneOpen(false)}>
              {tCommon("cancel")}
            </button>
            <button
              type="submit"
              form="clone-config-form"
              className="btn btn-primary"
              disabled={cloning || loadingTargets || !cloneTargetId}
            >
              {cloning && <span className="spinner" aria-hidden="true" />}
              <Icon name="copy" size={15} />
              {tClone("submit")}
            </button>
          </>
        }
      >
        <form id="clone-config-form" onSubmit={submitClone} className="stack">
          {loadingTargets ? (
            <div className="row muted" style={{ gap: 8 }}>
              <span className="spinner" aria-hidden="true" />
              <span>{tClone("loading")}</span>
            </div>
          ) : cloneTargets.length === 0 ? (
            <div className="notice">
              <Icon name="server" size={16} />
              <span>{tClone("no_targets")}</span>
            </div>
          ) : (
            <>
              <label className="field">
                <span>{tClone("target_label")}</span>
                <select
                  className="select"
                  value={cloneTargetId}
                  onChange={(e) => setCloneTargetId(e.target.value)}
                  required
                >
                  {cloneTargets.map((target) => (
                    <option key={target.id} value={target.id}>
                      {target.hostname}
                      {target.location ? ` (${target.location})` : ""}
                    </option>
                  ))}
                </select>
              </label>

              <label className="row" style={{ gap: 8, cursor: "pointer", fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={cloneKeepRouterId}
                  onChange={(e) => setCloneKeepRouterId(e.target.checked)}
                />
                <span>{tClone("keep_router_id_label")}</span>
              </label>

              {!cloneKeepRouterId && (
                <label className="field">
                  <span>{tClone("router_id_label")}</span>
                  <input
                    className="input input-mono"
                    placeholder="198.51.100.20"
                    value={cloneRouterId}
                    onChange={(e) => setCloneRouterId(e.target.value)}
                  />
                  <span className="hint">{tClone("router_id_hint")}</span>
                </label>
              )}
            </>
          )}
        </form>
      </Modal>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={t("delete_title")}
        description={t("delete_body", { hostname: node.hostname })}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleteOpen(false)}>
              {tCommon("cancel")}
            </button>
            <button type="button" className="btn btn-danger" onClick={confirmDeleteNode} disabled={deleting}>
              {deleting && <span className="spinner" aria-hidden="true" />}
              {tDash("remove_node_button")}
            </button>
          </>
        }
      >
        <div className="notice notice-bad">
          <Icon name="alert" size={16} />
          <span className="mono">{node.hostname}</span>
        </div>
      </Modal>
      <AgentUpdateModal
        open={updateOpen}
        onClose={() => setUpdateOpen(false)}
        appUrl={appUrl}
        outdatedNodes={isAgentOutdated(node.agent_version) ? [node] : []}
      />
    </>
  );
}
