"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  buildCloudInitYaml,
  buildInstallCommand,
  buildInstallScriptUrl,
} from "@/lib/install-templates";
import { CopyButton, useApi } from "./ui/Bits";
import { Icon } from "./ui/Icon";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";

type EnrollTab = "script" | "cloudinit" | "template";

type Props = {
  open: boolean;
  onClose: () => void;
  appUrl: string;
};

function isLocalhostUrl(url: string): boolean {
  const trimmed = url.trim();
  return !trimmed || /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(trimmed);
}

// Enrollment dialog offering a shareable installer link, one-line install script,
// ready cloud-init with token, and a reusable default cloud-init template.
export default function EnrollModal({ open, onClose, appUrl }: Props) {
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
  const [effectiveAppUrl, setEffectiveAppUrl] = useState(appUrl);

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

  async function generate() {
    setBusy(true);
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

        {isInsecureHttp && (
          <div className="notice notice-warn">
            <Icon name="alert" size={16} />
            <span>{tNodes("enroll_https_warning")}</span>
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
            <div className="row-between">
              <span className="label">{tNodes("enroll_script_url_label")}</span>
              <CopyButton text={scriptUrl} />
            </div>
            <div className="code">{scriptUrl}</div>

            {token && (
              <>
                <div className="row-between" style={{ marginTop: 4 }}>
                  <span className="label">{tNodes("enroll_script_hint")}</span>
                  <CopyButton text={installCmd} />
                </div>
                <div className="code">{installCmd}</div>

                <div className="row-between" style={{ marginTop: 4 }}>
                  <span className="label">{tDash("enroll_token_notice")}</span>
                  <CopyButton text={token} />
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
            <div className="row-between">
              <span className="label">{tNodes("enroll_cloudinit_hint")}</span>
              <CopyButton text={readyCloudInit} />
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
            <div className="row-between">
              <span className="label">{tNodes("enroll_script_url_label")}</span>
              <CopyButton text={scriptUrl} />
            </div>
            <div className="code">{scriptUrl}</div>
            <div className="row-between" style={{ marginTop: 4 }}>
              <span className="label">cloud-init.yaml</span>
              <CopyButton text={defaultCloudInit} />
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
