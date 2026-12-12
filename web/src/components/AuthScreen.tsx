"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { RegistrationMode } from "@/lib/panel-types";
import { useApi } from "./ui/Bits";
import { Icon, LogoMark } from "./ui/Icon";
import { ThemeToggle } from "./ui/Theme";

type Props = {
  registrationMode: RegistrationMode;
  languageSwitcher: React.ReactNode;
};

// Split-screen authentication view with animated network topology and tactile form feedback.
export default function AuthScreen({ registrationMode, languageSwitcher }: Props) {
  const router = useRouter();
  const tApp = useTranslations("app");
  const tAuth = useTranslations("auth");
  const { call } = useApi();

  const [tab, setTab] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const modeHint =
    registrationMode === "open"
      ? tAuth("mode_open")
      : registrationMode === "invite"
        ? tAuth("mode_invite")
        : tAuth("mode_disabled");

  const blocked = tab === "register" && registrationMode === "disabled";

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    const endpoint = tab === "login" ? "/api/v1/auth/login" : "/api/v1/auth/register";
    const payload =
      tab === "login"
        ? { email, password }
        : { email, password, ...(inviteCode.trim() ? { invite_code: inviteCode.trim() } : {}) };

    const res = await call(endpoint, "POST", payload);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <div className="auth">
      <section className="auth-hero">
        <div className="brand" style={{ padding: 0 }}>
          <span className="brand-mark">
            <LogoMark />
          </span>
          <span>{tApp("name")}</span>
        </div>

        <div style={{ position: "relative", zIndex: 1 }}>
          <h1>{tAuth("hero_title")}</h1>
          <p className="lead">{tAuth("hero_lead")}</p>
        </div>

        <ul className="features" style={{ position: "relative", zIndex: 1 }}>
          <li>
            <span className="stat-icon">
              <Icon name="shield" size={16} />
            </span>
            <div>
              <strong>{tAuth("feature_1_title")}</strong>
              <span>{tAuth("feature_1_body")}</span>
            </div>
          </li>
          <li>
            <span className="stat-icon ok">
              <Icon name="zap" size={16} />
            </span>
            <div>
              <strong>{tAuth("feature_2_title")}</strong>
              <span>{tAuth("feature_2_body")}</span>
            </div>
          </li>
          <li>
            <span className="stat-icon">
              <Icon name="globe" size={16} />
            </span>
            <div>
              <strong>{tAuth("feature_3_title")}</strong>
              <span>{tAuth("feature_3_body")}</span>
            </div>
          </li>
        </ul>

        {/* Ambient BGP topology graphic */}
        <svg className="net" viewBox="0 0 420 260" fill="none" aria-hidden="true">
          <g stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2">
            <path d="M50 200 L150 120 L260 155 L360 70" />
            <path d="M150 120 L230 55 L360 70" />
            <path d="M50 200 L195 215 L260 155 L350 215" />
            <path d="M230 55 L260 155" />
          </g>
          {[
            [50, 200, 0],
            [150, 120, 0.5],
            [230, 55, 1.1],
            [260, 155, 1.6],
            [360, 70, 2.1],
            [195, 215, 0.9],
            [350, 215, 1.8],
          ].map(([cx, cy, delay]) => (
            <circle
              key={`${cx}-${cy}`}
              className="node"
              cx={cx}
              cy={cy}
              r="5"
              fill="currentColor"
              style={{ ["--d" as string]: delay }}
            />
          ))}
        </svg>
      </section>

      <main className="auth-main">
        <div className="auth-tools">
          <ThemeToggle />
          {languageSwitcher}
        </div>

        <div className="card auth-card stack rise">
          <div className="row-between">
            <div>
              <h2 style={{ fontSize: 19 }}>{tab === "login" ? tAuth("login_title") : tAuth("register_title")}</h2>
              {tab === "register" && (
                <p className="muted" style={{ marginTop: 4, fontSize: 12.5 }}>
                  {modeHint}
                </p>
              )}
            </div>
          </div>

          <div className="seg" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "login"}
              onClick={() => {
                setError(null);
                setTab("login");
              }}
            >
              {tAuth("tab_login")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "register"}
              onClick={() => {
                setError(null);
                setTab("register");
              }}
            >
              {tAuth("tab_register")}
            </button>
          </div>

          <form onSubmit={onSubmit} className="stack">
            <label className="field">
              <span>{tAuth("email_label")}</span>
              <input
                className="input"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>

            <label className="field">
              <span>{tAuth("password_label")}</span>
              <input
                className="input"
                type="password"
                required
                minLength={10}
                autoComplete={tab === "login" ? "current-password" : "new-password"}
                placeholder={tab === "register" ? tAuth("password_hint") : ""}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>

            {tab === "register" && registrationMode === "invite" && (
              <label className="field">
                <span>{tAuth("invite_code_label")}</span>
                <input
                  className="input input-mono"
                  type="text"
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                />
              </label>
            )}

            {error && (
              <div className="notice notice-bad" role="alert">
                <Icon name="alert" size={16} />
                <span>{error}</span>
              </div>
            )}

            <button type="submit" className="btn btn-primary" disabled={busy || blocked}>
              {busy && <span className="spinner" aria-hidden="true" />}
              {tab === "login" ? tAuth("login_button") : tAuth("register_button")}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
