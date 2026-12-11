"use client";

import React, { useState } from "react";

// Props passed from the Server Component so every label and error message is localized.
type AuthPanelProps = {
  isBootstrap: boolean;
  registrationMode: "open" | "invite" | "disabled";
  errors: Record<string, string>;
  labels: {
    loginTitle: string;
    registerTitle: string;
    bootstrapTitle: string;
    bootstrapHint: string;
    emailLabel: string;
    passwordLabel: string;
    passwordHint: string;
    inviteCodeLabel: string;
    loginButton: string;
    registerButton: string;
    switchToRegister: string;
    switchToLogin: string;
    modeOpen: string;
    modeInvite: string;
    modeDisabled: string;
  };
};

// Interactive login and registration card supporting first-admin bootstrap, open, invite, and disabled modes.
export default function AuthPanel({ isBootstrap, registrationMode, errors, labels }: AuthPanelProps) {
  // Default to registration when initializing an empty database for the first admin.
  const [mode, setMode] = useState<"login" | "register">(isBootstrap ? "register" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Resolves an API error code into a localized human-readable message.
  function translateError(code: string): string {
    return errors[code] ?? code;
  }

  // Chooses the registration policy hint shown above the form.
  const modeHint = isBootstrap
    ? labels.bootstrapHint
    : registrationMode === "open"
      ? labels.modeOpen
      : registrationMode === "invite"
        ? labels.modeInvite
        : labels.modeDisabled;

  // Submits login or registration to the backend auth API and reloads into the dashboard on success.
  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setErrorCode(null);
    setSubmitting(true);
    try {
      const endpoint = mode === "login" ? "/api/v1/auth/login" : "/api/v1/auth/register";
      const payload =
        mode === "login"
          ? { email, password }
          : { email, password, ...(inviteCode.trim() ? { invite_code: inviteCode.trim() } : {}) };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorCode(typeof data.code === "string" ? data.code : "SERVICE_UNAVAILABLE");
        return;
      }
      window.location.reload();
    } catch {
      setErrorCode("SERVICE_UNAVAILABLE");
    } finally {
      setSubmitting(false);
    }
  }

  const heading =
    mode === "login"
      ? labels.loginTitle
      : isBootstrap
        ? labels.bootstrapTitle
        : labels.registerTitle;

  const registrationBlocked = mode === "register" && !isBootstrap && registrationMode === "disabled";

  return (
    <section
      className="card"
      style={{
        maxWidth: 420,
        margin: "36px auto",
        padding: 24,
        boxShadow: "0 16px 40px rgba(0, 0, 0, 0.35)",
      }}
    >
      <h1 style={{ margin: "0 0 8px", fontSize: 22, letterSpacing: "-0.02em" }}>{heading}</h1>
      {mode === "register" && (
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-muted)", lineHeight: 1.45 }}>
          {modeHint}
        </p>
      )}

      <form onSubmit={handleSubmit} style={{ display: "grid", gap: 12 }}>
        <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
          <span>{labels.emailLabel}</span>
          <input
            className="input"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>

        <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
          <span>{labels.passwordLabel}</span>
          <input
            className="input"
            type="password"
            required
            minLength={10}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            placeholder={mode === "register" ? labels.passwordHint : ""}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>

        {mode === "register" && !isBootstrap && registrationMode === "invite" && (
          <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
            <span>{labels.inviteCodeLabel}</span>
            <input
              className="input"
              type="text"
              required
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
            />
          </label>
        )}

        {errorCode && (
          <div
            role="alert"
            style={{
              padding: "8px 10px",
              borderRadius: 8,
              backgroundColor: "rgba(239, 68, 68, 0.14)",
              border: "1px solid rgba(239, 68, 68, 0.4)",
              color: "#fca5a5",
              fontSize: 13,
            }}
          >
            {translateError(errorCode)}
          </div>
        )}

        <button
          type="submit"
          className="btn btn-primary"
          disabled={submitting || registrationBlocked}
          style={{ marginTop: 4, padding: "10px 14px" }}
        >
          {mode === "login" ? labels.loginButton : labels.registerButton}
        </button>
      </form>

      {!isBootstrap && (
        <div style={{ marginTop: 16, fontSize: 13 }}>
          <button
            type="button"
            onClick={() => {
              setErrorCode(null);
              setMode(mode === "login" ? "register" : "login");
            }}
            style={{
              background: "none",
              border: "none",
              padding: 0,
              color: "var(--accent)",
              cursor: "pointer",
              textDecoration: "underline",
            }}
          >
            {mode === "login" ? labels.switchToRegister : labels.switchToLogin}
          </button>
        </div>
      )}
    </section>
  );
}
