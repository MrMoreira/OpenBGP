"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { buildCloudInitYaml } from "@/lib/install-templates";
import type { AlertChannelType, MaskedAlertChannel } from "@/lib/monitoring/alerts";
import type { MonitoringSettings } from "@/lib/monitoring/worker";
import type { PanelUser } from "@/lib/panel-types";
import { CopyButton, useApi } from "./ui/Bits";
import { Icon } from "./ui/Icon";
import { Modal } from "./ui/Modal";
import { applyThemeMode, readThemeMode, type ThemeMode } from "./ui/Theme";
import { useToast } from "./ui/Toast";

type Props = {
  appUrl: string;
  user: PanelUser;
  monitoringSettings: MonitoringSettings;
  alertChannels: MaskedAlertChannel[];
  languageSwitcher: React.ReactNode;
};

function isLocalhostUrl(url: string): boolean {
  const trimmed = url.trim();
  return !trimmed || /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(trimmed);
}

// User & Admin preferences: theme, language, prefix monitoring, alert channels, optional traffic, and cloud-init.
export default function SettingsClient({
  appUrl,
  user,
  monitoringSettings,
  alertChannels,
  languageSwitcher,
}: Props) {
  const router = useRouter();
  const t = useTranslations("settings");
  const tMon = useTranslations("monitoring");
  const tCommon = useTranslations("common");
  const { call } = useApi();
  const toast = useToast();

  const [theme, setTheme] = useState<ThemeMode>("system");
  const [effectiveAppUrl, setEffectiveAppUrl] = useState(appUrl);
  useEffect(() => setTheme(readThemeMode()), []);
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

  // Admin monitoring settings form state.
  const [intervalSec, setIntervalSec] = useState(String(monitoringSettings.monitor_interval_seconds));
  const [irrSources, setIrrSources] = useState(monitoringSettings.irr_sources.join(", "));
  const [rpkiSourceUrl, setRpkiSourceUrl] = useState(monitoringSettings.rpki_source_url);
  const [trafficEnabled, setTrafficEnabled] = useState(monitoringSettings.traffic_enabled);
  const [savingSettings, setSavingSettings] = useState(false);

  // Admin alert channel modal state.
  const [channelOpen, setChannelOpen] = useState(false);
  const [channelType, setChannelType] = useState<AlertChannelType>("webhook");
  const [channelName, setChannelName] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [tgToken, setTgToken] = useState("");
  const [tgChatId, setTgChatId] = useState("");
  const [emailEndpoint, setEmailEndpoint] = useState("");
  const [emailApiKey, setEmailApiKey] = useState("");
  const [emailFrom, setEmailFrom] = useState("");
  const [emailTo, setEmailTo] = useState("");
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("587");
  const [smtpSecure, setSmtpSecure] = useState(false);
  const [smtpUser, setSmtpUser] = useState("");
  const [smtpPass, setSmtpPass] = useState("");
  const [savingChannel, setSavingChannel] = useState(false);

  function selectTheme(next: ThemeMode) {
    applyThemeMode(next);
    setTheme(next);
  }

  async function saveMonitoringSettings(event: React.FormEvent) {
    event.preventDefault();
    setSavingSettings(true);
    const res = await call("/api/v1/admin/monitoring/settings", "PATCH", {
      monitor_interval_seconds: Number(intervalSec),
      irr_sources: irrSources,
      rpki_source_url: rpkiSourceUrl.trim(),
      traffic_enabled: trafficEnabled,
    });
    setSavingSettings(false);
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    toast.ok(tMon("settings_saved"));
    router.refresh();
  }

  async function submitChannel(event: React.FormEvent) {
    event.preventDefault();
    setSavingChannel(true);
    let config: Record<string, unknown> = {};
    if (channelType === "webhook") {
      config = { url: webhookUrl.trim(), ...(webhookSecret.trim() ? { secret: webhookSecret.trim() } : {}) };
    } else if (channelType === "telegram") {
      config = { bot_token: tgToken.trim(), chat_id: tgChatId.trim() };
    } else if (channelType === "email_http") {
      config = {
        endpoint_url: emailEndpoint.trim(),
        api_key: emailApiKey.trim(),
        from: emailFrom.trim(),
        to: emailTo.trim(),
      };
    } else if (channelType === "email_smtp") {
      config = {
        host: smtpHost.trim(),
        port: Number(smtpPort || 587),
        secure: smtpSecure,
        ...(smtpUser.trim() ? { username: smtpUser.trim() } : {}),
        ...(smtpPass ? { password: smtpPass } : {}),
        from: emailFrom.trim(),
        to: emailTo.trim(),
      };
    }

    const res = await call("/api/v1/admin/alert-channels", "POST", {
      type: channelType,
      name: channelName.trim(),
      config,
      enabled: true,
    });
    setSavingChannel(false);
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    setChannelOpen(false);
    setChannelName("");
    setWebhookUrl("");
    setWebhookSecret("");
    setTgToken("");
    setTgChatId("");
    setEmailEndpoint("");
    setEmailApiKey("");
    setSmtpPass("");
    toast.ok(tMon("channel_saved"));
    router.refresh();
  }

  async function toggleChannel(ch: MaskedAlertChannel) {
    const res = await call("/api/v1/admin/alert-channels", "PATCH", {
      id: ch.id,
      enabled: !ch.enabled,
    });
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    toast.ok(tMon("channel_toggled"));
    router.refresh();
  }

  async function deleteChannel(id: string) {
    const res = await call(`/api/v1/admin/alert-channels?id=${encodeURIComponent(id)}`, "DELETE");
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    toast.ok(tMon("channel_deleted"));
    router.refresh();
  }

  function channelTypeLabel(type: AlertChannelType): string {
    return tMon(`channel_type_${type}`);
  }

  const defaultCloudInit = buildCloudInitYaml({ appUrl: effectiveAppUrl });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("subtitle")}</p>
        </div>
      </div>

      <div className="stack-lg">
        <section className="card rise">
          <div className="card-head">
            <h2>{t("account_heading")}</h2>
          </div>
          <dl className="kv">
            <div>
              <dt>Email</dt>
              <dd>{user.email}</dd>
            </div>
            <div>
              <dt>{tCommon("role_user")}</dt>
              <dd>
                <span className={`pill ${user.role === "admin" ? "pill-accent" : ""}`}>
                  {user.role === "admin" ? tCommon("role_admin") : tCommon("role_user")}
                </span>
              </dd>
            </div>
          </dl>
        </section>

        <section className="card stack rise" style={{ ["--i" as string]: 1 }}>
          <h2>{t("appearance_heading")}</h2>

          <div className="row-between">
            <span className="muted">{t("theme_label")}</span>
            <div className="seg" role="group" aria-label={t("theme_label")}>
              {(
                [
                  ["system", t("theme_system")],
                  ["light", t("theme_light")],
                  ["dark", t("theme_dark")],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={theme === mode}
                  onClick={() => selectTheme(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="row-between">
            <span className="muted">{t("language_label")}</span>
            {languageSwitcher}
          </div>
        </section>

        {user.role === "admin" && (
          <>
            <form onSubmit={saveMonitoringSettings} className="card stack rise" style={{ ["--i" as string]: 2 }}>
              <div>
                <h2>{tMon("settings_heading")}</h2>
                <p className="muted" style={{ marginTop: 4, fontSize: 12.5 }}>
                  {tMon("settings_desc")}
                </p>
              </div>

              <div className="form-grid">
                <label className="field">
                  <span>{tMon("interval_label")}</span>
                  <input
                    className="input input-mono"
                    type="number"
                    min={60}
                    max={86400}
                    required
                    value={intervalSec}
                    onChange={(e) => setIntervalSec(e.target.value)}
                  />
                </label>

                <label className="field">
                  <span>{tMon("irr_sources_label")}</span>
                  <input
                    className="input input-mono"
                    value={irrSources}
                    onChange={(e) => setIrrSources(e.target.value)}
                  />
                </label>
              </div>

              <label className="field">
                <span>{tMon("rpki_source_label")}</span>
                <input
                  className="input input-mono"
                  placeholder="http://routinator:8323/json"
                  value={rpkiSourceUrl}
                  onChange={(e) => setRpkiSourceUrl(e.target.value)}
                />
                <span className="hint">{tMon("rpki_source_hint")}</span>
              </label>

              <label className="row" style={{ gap: 10, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={trafficEnabled}
                  onChange={(e) => setTrafficEnabled(e.target.checked)}
                />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{tMon("traffic_toggle_label")}</div>
                  <div className="hint">{tMon("traffic_toggle_hint")}</div>
                </div>
              </label>

              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button type="submit" className="btn btn-primary" disabled={savingSettings}>
                  {savingSettings && <span className="spinner" aria-hidden="true" />}
                  {tCommon("save")}
                </button>
              </div>
            </form>

            <section className="card card-flush rise" style={{ ["--i" as string]: 3 }}>
              <div className="list-item">
                <div>
                  <h2>{tMon("channels_heading")}</h2>
                  <p className="muted" style={{ marginTop: 4, fontSize: 12.5 }}>
                    {tMon("channels_desc")}
                  </p>
                </div>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setChannelOpen(true)}>
                  <Icon name="plus" size={14} />
                  {tMon("channel_add")}
                </button>
              </div>

              {alertChannels.length === 0 ? (
                <div className="list-item">
                  <span className="muted">{tMon("channel_empty")}</span>
                </div>
              ) : (
                <div className="list">
                  {alertChannels.map((ch) => (
                    <div key={ch.id} className="list-item">
                      <div className="row" style={{ gap: 10 }}>
                        <strong>{ch.name}</strong>
                        <span className="pill pill-accent">{channelTypeLabel(ch.type)}</span>
                        <span className="muted mono" style={{ fontSize: 12 }}>
                          {ch.summary}
                        </span>
                      </div>
                      <div className="row">
                        <button
                          type="button"
                          className={`btn btn-sm ${ch.enabled ? "btn-success" : "btn-secondary"}`}
                          onClick={() => toggleChannel(ch)}
                        >
                          {ch.enabled ? "ON" : "OFF"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => deleteChannel(ch.id)}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        <section className="card stack rise" style={{ ["--i" as string]: 4 }}>
          <div className="row-between">
            <div>
              <h2>{t("cloudinit_heading")}</h2>
              <p className="muted" style={{ marginTop: 4, fontSize: 12.5 }}>
                {t("cloudinit_desc")}
              </p>
            </div>
            <CopyButton text={defaultCloudInit} />
          </div>
          <div className="code" style={{ maxHeight: 300 }}>
            {defaultCloudInit}
          </div>
        </section>
      </div>

      <Modal
        open={channelOpen}
        onClose={() => setChannelOpen(false)}
        title={tMon("channel_add")}
        description={tMon("channels_desc")}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setChannelOpen(false)}>
              {tCommon("cancel")}
            </button>
            <button type="submit" form="alert-channel-form" className="btn btn-primary" disabled={savingChannel}>
              {savingChannel && <span className="spinner" aria-hidden="true" />}
              {tCommon("save")}
            </button>
          </>
        }
      >
        <form id="alert-channel-form" onSubmit={submitChannel} className="stack">
          <div className="form-grid">
            <label className="field">
              <span>{tMon("channel_type")}</span>
              <select
                className="select"
                value={channelType}
                onChange={(e) => setChannelType(e.target.value as AlertChannelType)}
              >
                <option value="webhook">{tMon("channel_type_webhook")}</option>
                <option value="telegram">{tMon("channel_type_telegram")}</option>
                <option value="email_http">{tMon("channel_type_email_http")}</option>
                <option value="email_smtp">{tMon("channel_type_email_smtp")}</option>
              </select>
            </label>
            <label className="field">
              <span>{tMon("channel_name")}</span>
              <input
                className="input"
                required
                placeholder="NOC Alerts"
                value={channelName}
                onChange={(e) => setChannelName(e.target.value)}
              />
            </label>
          </div>

          {channelType === "webhook" && (
            <>
              <label className="field">
                <span>Webhook URL</span>
                <input
                  className="input input-mono"
                  type="url"
                  required
                  placeholder="http://localhost:8080/webhook"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Secret header (X-OpenBGP-Secret, optional)</span>
                <input
                  className="input"
                  type="password"
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
                />
              </label>
            </>
          )}

          {channelType === "telegram" && (
            <>
              <label className="field">
                <span>Bot Token</span>
                <input
                  className="input"
                  type="password"
                  required
                  value={tgToken}
                  onChange={(e) => setTgToken(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Chat ID</span>
                <input
                  className="input input-mono"
                  required
                  placeholder="-1001234567890"
                  value={tgChatId}
                  onChange={(e) => setTgChatId(e.target.value)}
                />
              </label>
            </>
          )}

          {channelType === "email_http" && (
            <>
              <label className="field">
                <span>HTTP API Endpoint (e.g. Resend)</span>
                <input
                  className="input input-mono"
                  type="url"
                  required
                  value={emailEndpoint}
                  onChange={(e) => setEmailEndpoint(e.target.value)}
                />
              </label>
              <label className="field">
                <span>API Key (Bearer)</span>
                <input
                  className="input"
                  type="password"
                  required
                  value={emailApiKey}
                  onChange={(e) => setEmailApiKey(e.target.value)}
                />
              </label>
              <div className="form-grid">
                <label className="field">
                  <span>From</span>
                  <input
                    className="input"
                    type="email"
                    required
                    value={emailFrom}
                    onChange={(e) => setEmailFrom(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>To</span>
                  <input
                    className="input"
                    type="email"
                    required
                    value={emailTo}
                    onChange={(e) => setEmailTo(e.target.value)}
                  />
                </label>
              </div>
            </>
          )}

          {channelType === "email_smtp" && (
            <>
              <div className="form-grid">
                <label className="field">
                  <span>SMTP Host</span>
                  <input
                    className="input input-mono"
                    required
                    placeholder="smtp.example.com"
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Port</span>
                  <input
                    className="input input-mono"
                    type="number"
                    required
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(e.target.value)}
                  />
                </label>
              </div>
              <label className="row" style={{ gap: 8, cursor: "pointer", fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={smtpSecure}
                  onChange={(e) => setSmtpSecure(e.target.checked)}
                />
                <span>Direct TLS (port 465)</span>
              </label>
              <div className="form-grid">
                <label className="field">
                  <span>Username (optional)</span>
                  <input className="input" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} />
                </label>
                <label className="field">
                  <span>Password (optional)</span>
                  <input
                    className="input"
                    type="password"
                    value={smtpPass}
                    onChange={(e) => setSmtpPass(e.target.value)}
                  />
                </label>
              </div>
              <div className="form-grid">
                <label className="field">
                  <span>From</span>
                  <input
                    className="input"
                    type="email"
                    required
                    value={emailFrom}
                    onChange={(e) => setEmailFrom(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>To</span>
                  <input
                    className="input"
                    type="email"
                    required
                    value={emailTo}
                    onChange={(e) => setEmailTo(e.target.value)}
                  />
                </label>
              </div>
            </>
          )}
        </form>
      </Modal>
    </>
  );
}
