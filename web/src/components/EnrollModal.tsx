"use client";

import { LocationPicker } from "./Location";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  buildCloudInitYaml,
  buildInstallCommand,
  buildInstallScriptUrl,
} from "@/lib/install-templates";
import type { NodeItem } from "@/lib/panel-types";
import { CopyButton, useApi } from "./ui/Bits";
import { Icon } from "./ui/Icon";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";

type EnrollTab = "script" | "cloudinit" | "template";
type EnrolledSummary = { id: string; hostname: string };

type Props = {
  open: boolean;
  onClose: () => void;
  appUrl: string;
};

function isLocalhostUrl(url: string): boolean {
  const trimmed = url.trim();
  return !trimmed || /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(trimmed);
}

// Inline row style keeping Copy buttons right-aligned beside long labels without wrapping.
const LABEL_ROW_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
  flexWrap: "nowrap",
};

const LABEL_TEXT_STYLE: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
};

// Enrollment dialog offering a shareable installer link, one-line install script,
// ready cloud-init with token, reusable default cloud-init template, and live enroll status.
export default function EnrollModal({ open, onClose, appUrl }: Props) {
  const router = useRouter();
  const tNodes = useTranslations("nodes");
  const tDash = useTranslations("dashboard");
  const tCommon = useTranslations("common");
  const tErr = useTranslations("errors");
  const { call } = useApi();
  const toast = useToast();

  const [tab, setTab] = useState<EnrollTab>("script");
  const [token, setToken] = useState<string | null>(null);
  const [location, setLocation] = useState("");
  const [busy, setBusy] = useState(false);
  const [enrolledNode, setEnrolledNode] = useState<EnrolledSummary | null>(null);
  const [effectiveAppUrl, setEffectiveAppUrl] = useState(appUrl);

  const baselineNodeIdsRef = useRef<Set<string> | null>(null);
  const callRef = useRef(call);
  const routerRef = useRef(router);
  useEffect(() => {
    callRef.current = call;
  }, [call]);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  // Hydration-safe fallback: prefer window.location.origin when server appUrl is empty/localhost
  // but the user is accessing the panel on a real domain.
  useEffect(() => {
    const trimmedProp = appUrl.trim();
    const origin = window.location.origin;
    if (isLocalhostUrl(trimmedProp) && !isLocalhostUrl(origin)) {
      setEffectiveAppUrl(origin);
    } else {
      setEffectiveAppUrl(trimmedProp || origin);
    }
  }, [appUrl]);

  // Live enrollment detection: while a token is active, poll for newly enrolled nodes
  // without touching input focus or Location state.
  useEffect(() => {
    if (!open || !token || enrolledNode) return;
    let cancelled = false;

    async function checkForNewNode() {
      const res = await callRef.current("/api/v1/admin/nodes", "GET");
      if (cancelled || !res.ok || !Array.isArray(res.data.nodes)) return;
      const list = res.data.nodes as NodeItem[];
      const baseline = baselineNodeIdsRef.current;
      if (!baseline) {
        baselineNodeIdsRef.current = new Set(list.map((n) => n.id));
        return;
      }
      const added = list.find((n) => !baseline.has(n.id));
      if (added) {
        setEnrolledNode({ id: added.id, hostname: added.hostname });
        routerRef.current.refresh();
      }
    }

    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void checkForNewNode();
      }
    }, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [open, token, enrolledNode]);

  async function generate() {
    setBusy(true);
    setEnrolledNode(null);
    // Snapshot current node IDs before issuing the token so we detect the new VPS immediately.
    const nodesRes = await call("/api/v1/admin/nodes", "GET");
    baselineNodeIdsRef.current =
      nodesRes.ok && Array.isArray(nodesRes.data.nodes)
        ? new Set((nodesRes.data.nodes as NodeItem[]).map((n) => n.id))
        : null;

    const res = await call("/api/v1/admin/enroll-tokens", "POST");
    setBusy(false);
    if (!res.ok) {
      toast.error(res.message ?? tErr("SERVICE_UNAVAILABLE"));
      return;
    }
    setToken(String(res.data.token ?? ""));
  }

  function handleClose() {
    setToken(null);
    setEnrolledNode(null);
    baselineNodeIdsRef.current = null;
    setLocation("");
    setTab("script");
    onClose();
  }

  const cleanLocation = location.trim();
  const scriptUrl = buildInstallScriptUrl(effectiveAppUrl);
  const isInsecureHttp =
    effectiveAppUrl.trim().toLowerCase().startsWith("http://") &&
    !isLocalhostUrl(effectiveAppUrl);
  const installCmd = buildInstallCommand({
    appUrl: effectiveAppUrl,
    token: token ?? undefined,
    location: cleanLocation || undefined,
  });
  const readyCloudInit = buildCloudInitYaml({
    appUrl: effectiveAppUrl,
    token: token ?? undefined,
    location: cleanLocation || undefined,
  });
  const defaultCloudInit = buildCloudInitYaml({
    appUrl: effectiveAppUrl,
    location: cleanLocation || undefined,
  });
  const cliToken = token ?? "<TOKEN>";
  const cliLocation = cleanLocation ? ` '${cleanLocation.replace(/'/g, "")}'` : "";
  const openbgpLinkCmd = cleanLocation
    ? `sudo openbgp link '${cliToken}' '${effectiveAppUrl}'${cliLocation}`
    : `sudo openbgp link '${cliToken}'`;

  const needsToken = tab !== "template" && !token;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={tNodes("enroll_title")}
      description={tNodes("enroll_desc")}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={handleClose}>
            {tCommon("close")}
          </button>
          {tab !== "template" && (
            <button type="button" className="btn btn-primary" onClick={generate} disabled={busy}>
              {busy && <span className="spinner" aria-hidden="true" />}
              <Icon name="key" size={15} />
              {token ? tNodes("enroll_regenerate") : tNodes("enroll_generate")}
            </button>
          )}
        </>
      }
    >
      <div className="stack">
        <div className="seg" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "script"}
            onClick={() => setTab("script")}
          >
            {tNodes("enroll_tab_script")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "cloudinit"}
            onClick={() => setTab("cloudinit")}
          >
            {tNodes("enroll_tab_cloudinit")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "template"}
            onClick={() => setTab("template")}
          >
            {tNodes("enroll_tab_template")}
          </button>
        </div>

        <label className="field">
          <span>{tDash("location_label")}</span>
          <input
            className="input"
            placeholder={tDash("location_placeholder")}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
          <span className="hint">{tNodes("enroll_location_hint")}</span>
        </label>
<LocationPicker value={location} onChange={setLocation} />

        {isInsecureHttp && (
          <div className="notice notice-warn">
            <Icon name="alert" size={16} />
            <span>{tNodes("enroll_https_warning")}</span>
          </div>
        )}

        {enrolledNode && (
          <div
            className="notice"
            role="status"
            style={{
              background: "var(--ok-soft)",
              borderColor: "var(--ok)",
              color: "var(--ok)",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <span className="row" style={{ gap: 8 }}>
              <Icon name="check" size={16} />
              <strong>{tNodes("enroll_connected", { hostname: enrolledNode.hostname })}</strong>
            </span>
            <Link
              href={`/nodes/${enrolledNode.id}`}
              className="btn btn-success btn-sm"
              onClick={handleClose}
            >
              {tNodes("enroll_open_node")}
              <Icon name="arrowRight" size={14} />
            </Link>
          </div>
        )}

        {token && !enrolledNode && tab !== "template" && (
          <div className="notice" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>{tNodes("enroll_waiting")}</span>
          </div>
        )}

        {needsToken && (
          <div className="notice">
            <Icon name="key" size={16} />
            <span>{tNodes("enroll_need_token")}</span>
          </div>
        )}

        {tab === "script" && (
          <div className="stack" role="tabpanel">
            <div style={LABEL_ROW_STYLE}>
              <span className="label" style={LABEL_TEXT_STYLE}>
                {tNodes("enroll_script_url_label")}
              </span>
              <span style={{ flexShrink: 0 }}>
                <CopyButton text={scriptUrl} />
              </span>
            </div>
            <div className="code">{scriptUrl}</div>

            {token && (
              <>
                <div style={{ ...LABEL_ROW_STYLE, marginTop: 4 }}>
                  <span className="label" style={LABEL_TEXT_STYLE}>
                    {tNodes("enroll_script_hint")}
                  </span>
                  <span style={{ flexShrink: 0 }}>
                    <CopyButton text={installCmd} />
                  </span>
                </div>
                <div className="code">{installCmd}</div>

                <div style={{ ...LABEL_ROW_STYLE, marginTop: 4 }}>
                  <span className="label" style={LABEL_TEXT_STYLE}>
                    {tDash("enroll_token_notice")}
                  </span>
                  <span style={{ flexShrink: 0 }}>
                    <CopyButton text={token} />
                  </span>
                </div>
                <div className="code">{token}</div>
                <span className="hint">{tNodes("enroll_token_expiry")}</span>
              </>
            )}

            <span className="hint">{tNodes("enroll_outbound_note")}</span>
          </div>
        )}

        {tab === "cloudinit" && token && (
          <div className="stack" role="tabpanel">
            <div style={LABEL_ROW_STYLE}>
              <span className="label" style={LABEL_TEXT_STYLE}>
                {tNodes("enroll_cloudinit_hint")}
              </span>
              <span style={{ flexShrink: 0 }}>
                <CopyButton text={readyCloudInit} />
              </span>
            </div>
            <div className="code" style={{ maxHeight: 280 }}>
              {readyCloudInit}
            </div>
            <span className="hint">{tNodes("enroll_token_expiry")}</span>
          </div>
        )}

        {tab === "template" && (
          <div className="stack" role="tabpanel">
            <p className="muted" style={{ fontSize: 12.5 }}>
              {tNodes("enroll_template_hint")}
            </p>
            <div className="notice" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Icon name="terminal" size={16} />
                <strong>{tNodes("enroll_cli_heading")}</strong>
              </div>
              <span style={{ fontSize: 12.5 }}>{tNodes("enroll_cli_desc")}</span>
              <div style={{ ...LABEL_ROW_STYLE, marginTop: 2 }}>
                <span className="label" style={LABEL_TEXT_STYLE}>
                  {tNodes("enroll_cli_label")}
                </span>
                <span style={{ flexShrink: 0 }}>
                  <CopyButton text={openbgpLinkCmd} />
                </span>
              </div>
              <div className="code">{openbgpLinkCmd}</div>
              <span className="hint">{tNodes("enroll_cli_switch_hint")}</span>
            </div>
            <div style={LABEL_ROW_STYLE}>
              <span className="label" style={LABEL_TEXT_STYLE}>
                {tNodes("enroll_script_url_label")}
              </span>
              <span style={{ flexShrink: 0 }}>
                <CopyButton text={scriptUrl} />
              </span>
            </div>
            <div className="code">{scriptUrl}</div>
            <div style={{ ...LABEL_ROW_STYLE, marginTop: 4 }}>
              <span className="label" style={LABEL_TEXT_STYLE}>
                cloud-init.yaml
              </span>
              <span style={{ flexShrink: 0 }}>
                <CopyButton text={defaultCloudInit} />
              </span>
            </div>
            <div className="code" style={{ maxHeight: 280 }}>
              {defaultCloudInit}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
