"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ManagedUser, RegistrationMode } from "@/lib/panel-types";
import { CopyButton, TimeAgo, useApi } from "./ui/Bits";
import { Icon } from "./ui/Icon";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";

type Props = {
  currentUserId: string;
  initialMode: RegistrationMode;
  users: ManagedUser[];
};

// Admin-only user management, registration policy toggle, and one-time invite issuance.
export default function UsersClient({ currentUserId, initialMode, users }: Props) {
  const router = useRouter();
  const t = useTranslations("users");
  const tDash = useTranslations("dashboard");
  const tCommon = useTranslations("common");
  const { call } = useApi();
  const toast = useToast();

  const [mode, setMode] = useState<RegistrationMode>(initialMode);
  const [inviteModal, setInviteModal] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"user" | "admin">("user");
  const [busy, setBusy] = useState(false);

  async function changeMode(next: RegistrationMode) {
    const res = await call("/api/v1/admin/settings", "PATCH", { registration_mode: next });
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    setMode(next);
    toast.ok(tDash("mode_updated"));
    router.refresh();
  }

  async function generateInvite() {
    setBusy(true);
    const res = await call("/api/v1/admin/users", "POST", { action: "create_invite" });
    setBusy(false);
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    setInviteModal(String(res.data.invite_code ?? ""));
  }

  async function createUser(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    const res = await call("/api/v1/admin/users", "POST", {
      action: "create_user",
      email,
      password,
      role,
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    toast.ok(tDash("user_created", { email: String(res.data.user?.email ?? email) }));
    setEmail("");
    setPassword("");
    setRole("user");
    setCreateOpen(false);
    router.refresh();
  }

  async function toggleActive(account: ManagedUser) {
    const res = await call(`/api/v1/admin/users/${account.id}`, "PATCH", {
      is_active: !account.is_active,
    });
    if (!res.ok) {
      toast.error(res.message ?? "Error");
      return;
    }
    toast.ok(tDash("user_status_updated"));
    router.refresh();
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("subtitle")}</p>
        </div>
        <div className="row">
          <button type="button" className="btn btn-secondary" onClick={generateInvite} disabled={busy}>
            <Icon name="key" size={15} />
            {tDash("create_invite_button")}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size={16} />
            {tDash("create_user_button")}
          </button>
        </div>
      </div>

      <div className="stack-lg">
        <section className="card row-between rise">
          <div>
            <h2>{t("policy_heading")}</h2>
            <p className="muted" style={{ marginTop: 4, fontSize: 12.5 }}>
              {tDash("registration_mode_label")}
            </p>
          </div>
          <div className="seg" role="group" aria-label={t("policy_heading")}>
            {(
              [
                ["open", t("policy_open")],
                ["invite", t("policy_invite")],
                ["disabled", t("policy_disabled")],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => changeMode(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        <section className="card card-flush rise" style={{ ["--i" as string]: 1 }}>
          <div className="list-item">
            <h2>{tDash("users_list_heading")}</h2>
            <span className="pill">{users.length}</span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("table_email")}</th>
                  <th>{t("table_role")}</th>
                  <th>{t("table_status")}</th>
                  <th>{t("table_created")}</th>
                  <th>{t("table_actions")}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td style={{ fontWeight: 600 }}>{u.email}</td>
                    <td>
                      <span className={`pill ${u.role === "admin" ? "pill-accent" : ""}`}>
                        {u.role === "admin" ? tCommon("role_admin") : tCommon("role_user")}
                      </span>
                    </td>
                    <td>
                      <span className={`pill ${u.is_active ? "pill-ok" : "pill-bad"}`}>
                        {u.is_active ? tDash("user_active_badge") : tDash("user_disabled_badge")}
                      </span>
                    </td>
                    <td className="muted">
                      <TimeAgo iso={u.created_at} />
                    </td>
                    <td>
                      {u.id !== currentUserId && (
                        <button
                          type="button"
                          className={`btn btn-sm ${u.is_active ? "btn-danger" : "btn-success"}`}
                          onClick={() => toggleActive(u)}
                        >
                          {u.is_active ? tDash("disable_user_button") : tDash("enable_user_button")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <Modal
        open={inviteModal !== null}
        onClose={() => setInviteModal(null)}
        title={t("create_invite_title")}
        description={t("create_invite_desc")}
        footer={
          <>
            {inviteModal && <CopyButton text={inviteModal} className="btn btn-primary" />}
            <button type="button" className="btn btn-secondary" onClick={() => setInviteModal(null)}>
              {tCommon("close")}
            </button>
          </>
        }
      >
        {inviteModal && <div className="code">{inviteModal}</div>}
      </Modal>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t("create_user_title")}
        description={t("create_user_desc")}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>
              {tCommon("cancel")}
            </button>
            <button type="submit" form="create-user-form" className="btn btn-primary" disabled={busy}>
              {busy && <span className="spinner" aria-hidden="true" />}
              {tDash("create_user_button")}
            </button>
          </>
        }
      >
        <form id="create-user-form" onSubmit={createUser} className="stack">
          <label className="field">
            <span>{t("table_email")}</span>
            <input
              className="input"
              type="email"
              required
              placeholder={tDash("new_user_email_placeholder")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="field">
            <span>{tDash("new_user_password_placeholder")}</span>
            <input
              className="input"
              type="password"
              required
              minLength={10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label className="field">
            <span>{t("role_label")}</span>
            <select
              className="select"
              value={role}
              onChange={(e) => setRole(e.target.value === "admin" ? "admin" : "user")}
            >
              <option value="user">{tCommon("role_user")}</option>
              <option value="admin">{tCommon("role_admin")}</option>
            </select>
          </label>
        </form>
      </Modal>
    </>
  );
}
