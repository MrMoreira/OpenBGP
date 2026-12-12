"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { buildCloudInitYaml, buildInstallCommand } from "@/lib/install-templates";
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

// Enrollment dialog offering a one-line install script, ready cloud-init with token,
// and a reusable default cloud-init template pre-configured with this panel's URL.
export default function EnrollModal({ open, onClose, appUrl }: Props) {
  const tNodes = useTranslations("nodes");
  const tDash = useTranslations("dashboard");
  const tCommon = useTranslations("common");
  const { call } = useApi();
  const toast = useToast();

  const [tab, setTab] = useState<EnrollTab>("script");
  const [token, setToken] = useState<string | null>(null);
  const [location, setLocation] = useState("");
  const [busy, setBusy] = useState(false);

  async function generate() {
    setBusy(true);
    const res = await call("/api/v1/admin/enroll-tokens", "POST");
    setBusy(false);
    if (!res.ok) {
      toast.error(res.message ?? "Error");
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
  const installCmd = buildInstallCommand({
    appUrl,
    token: token ?? undefined,
    location: cleanLocation || undefined,
  });
  const readyCloudInit = buildCloudInitYaml({
    appUrl,
    token: token ?? undefined,
    location: cleanLocation || undefined,
  });
  const defaultCloudInit = buildCloudInitYaml({
    appUrl,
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

        {needsToken && (
          <div className="notice">
            <Icon name="key" size={16} />
            <span>{tNodes("enroll_need_token")}</span>
          </div>
        )}

        {tab === "script" && token && (
          <div className="stack">
            <div className="row-between">
              <span className="label">{tNodes("enroll_script_hint")}</span>
              <CopyButton text={installCmd} />
            </div>
            <div className="code">{installCmd}</div>

            <div className="row-between" style={{ marginTop: 4 }}>
              <span className="label">{tDash("enroll_token_notice")}</span>
              <CopyButton text={token} />
            </div>
            <div className="code">{token}</div>
          </div>
        )}

        {tab === "cloudinit" && token && (
          <div className="stack">
            <div className="row-between">
              <span className="label">{tNodes("enroll_cloudinit_hint")}</span>
              <CopyButton text={readyCloudInit} />
            </div>
            <div className="code" style={{ maxHeight: 280 }}>
              {readyCloudInit}
            </div>
          </div>
        )}

        {tab === "template" && (
          <div className="stack">
            <p className="muted" style={{ fontSize: 12.5 }}>
              {tNodes("enroll_template_hint")}
            </p>
            <div className="row-between">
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
