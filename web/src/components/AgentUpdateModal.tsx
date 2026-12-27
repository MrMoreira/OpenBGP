"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { buildInstallScriptUrl } from "@/lib/install-templates";
import type { NodeItem } from "@/lib/panel-types";
import { CopyButton } from "./ui/Bits";
import { Modal } from "./ui/Modal";

type Props = {
  open: boolean;
  onClose: () => void;
  appUrl: string;
  outdatedNodes?: NodeItem[];
};

function isLocalhostUrl(url: string): boolean {
  const trimmed = url.trim();
  return !trimmed || /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(trimmed);
}

// Compact modal showing the safe 1-line in-place agent upgrade command (keeps credential.json intact).
export default function AgentUpdateModal({ open, onClose, appUrl, outdatedNodes = [] }: Props) {
  const t = useTranslations("nodes");
  const tCommon = useTranslations("common");
  const [effectiveAppUrl, setEffectiveAppUrl] = useState(appUrl);

  useEffect(() => {
    const trimmedProp = appUrl.trim();
    const origin = window.location.origin;
    if (isLocalhostUrl(trimmedProp) && !isLocalhostUrl(origin)) {
      setEffectiveAppUrl(origin);
    } else {
      setEffectiveAppUrl(trimmedProp || origin);
    }
  }, [appUrl]);

  const updateCmd = `curl -fsSL ${buildInstallScriptUrl(effectiveAppUrl)} | sudo sh`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("agent_update_title")}
      description={t("agent_update_desc")}
      footer={
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          {tCommon("close")}
        </button>
      }
    >
      <div className="stack">
        {outdatedNodes.length > 0 && (
          <div className="stack" style={{ gap: 6 }}>
            <span className="label">
              {t("agent_update_outdated_label", { count: outdatedNodes.length })}
            </span>
            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              {outdatedNodes.map((n) => {
                const ver = n.agent_version?.trim()
                  ? `v${n.agent_version.trim().replace(/^v/i, "")}`
                  : t("agent_version_legacy");
                return (
                  <span key={n.id} className="tag" style={{ fontSize: 11.5 }}>
                    {n.hostname} · {ver}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "nowrap",
          }}
        >
          <span className="label" style={{ flex: 1, minWidth: 0 }}>
            {t("agent_update_command_label")}
          </span>
          <span style={{ flexShrink: 0 }}>
            <CopyButton text={updateCmd} />
          </span>
        </div>
        <div className="code">{updateCmd}</div>
      </div>
    </Modal>
  );
}
