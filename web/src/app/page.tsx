import { getMessages, getTranslations } from "next-intl/server";
import { getCurrentSessionUser } from "@/lib/control-plane/auth";
import { getDatabase } from "@/lib/control-plane/db";
import { normalizeRegistrationMode } from "@/lib/control-plane/users";
import AuthPanel from "@/components/AuthPanel";
import PanelDashboard from "@/components/PanelDashboard";

export const dynamic = "force-dynamic";

// Server entry page: renders AuthPanel for signed-out visitors or PanelDashboard for authenticated users.
export default async function HomePage() {
  const tApp = await getTranslations("app");
  const tAuth = await getTranslations("auth");
  const tCommon = await getTranslations("common");
  const tDash = await getTranslations("dashboard");
  const tSessions = await getTranslations("sessions");
  const allMessages = (await getMessages()) as { errors?: Record<string, string> };
  const errorMap = allMessages.errors ?? {};

  let registrationMode: "open" | "invite" | "disabled" = "invite";
  try {
    const db = await getDatabase();
    const modeRow = await db.execute({
      sql: "SELECT value FROM app_settings WHERE key = 'registration_mode'",
    });
    registrationMode = normalizeRegistrationMode(modeRow.rows[0]?.value);
  } catch {
    registrationMode = "invite";
  }

  const user = await getCurrentSessionUser();
  if (!user) {
    return (
      <AuthPanel
        isBootstrap={false}
        registrationMode={registrationMode}
        errors={errorMap}
        labels={{
          loginTitle: tAuth("login_title"),
          registerTitle: tAuth("register_title"),
          bootstrapTitle: tAuth("bootstrap_title"),
          bootstrapHint: tAuth("bootstrap_hint"),
          emailLabel: tAuth("email_label"),
          passwordLabel: tAuth("password_label"),
          passwordHint: tAuth("password_hint"),
          inviteCodeLabel: tAuth("invite_code_label"),
          loginButton: tAuth("login_button"),
          registerButton: tAuth("register_button"),
          switchToRegister: tAuth("switch_to_register"),
          switchToLogin: tAuth("switch_to_login"),
          modeOpen: tAuth("mode_open"),
          modeInvite: tAuth("mode_invite"),
          modeDisabled: tAuth("mode_disabled"),
        }}
      />
    );
  }

  const db = await getDatabase();
  const rows =
    user.role === "admin"
      ? await db.execute(
          `SELECT id, owner_user_id, hostname, location, status, error_code,
                  desired_revision, applied_revision, last_seen_at, status_json
           FROM nodes ORDER BY created_at DESC LIMIT 200`
        )
      : await db.execute({
          sql: `SELECT id, owner_user_id, hostname, location, status, error_code,
                       desired_revision, applied_revision, last_seen_at, status_json
                FROM nodes WHERE owner_user_id = ? ORDER BY created_at DESC LIMIT 200`,
          args: [user.id],
        });

  const nodes = rows.rows.map((r) => {
    let sessions: Array<{ name: string; code: string }> = [];
    if (typeof r.status_json === "string") {
      try {
        const parsed = JSON.parse(r.status_json);
        if (Array.isArray(parsed)) sessions = parsed;
      } catch {
        sessions = [];
      }
    }
    return {
      id: String(r.id),
      owner_user_id: r.owner_user_id ? String(r.owner_user_id) : null,
      hostname: String(r.hostname),
      location: String(r.location ?? ""),
      status: String(r.status ?? "pending"),
      error_code: r.error_code ? String(r.error_code) : null,
      desired_revision: Number(r.desired_revision ?? 0),
      applied_revision: Number(r.applied_revision ?? 0),
      last_seen_at: r.last_seen_at ? String(r.last_seen_at) : null,
      sessions,
    };
  });

  // Load pending prefix authorization requests and user list only for administrators.
  let pendingRequests: Array<{
    node_id: string;
    hostname: string;
    prefix: string;
    requested_by_email: string | null;
    requested_at: string;
  }> = [];

  let managedUsers: Array<{
    id: string;
    email: string;
    role: "admin" | "user";
    is_active: boolean;
    created_at: string;
  }> = [];

  if (user.role === "admin") {
    const [reqRows, userRows] = await Promise.all([
      db.execute(`
        SELECT r.node_id, n.hostname, r.prefix, u.email AS requested_by_email, r.requested_at
        FROM prefix_authorization_requests r
        JOIN nodes n ON n.id = r.node_id
        LEFT JOIN users u ON u.id = r.requested_by_user_id
        WHERE r.status = 'pending'
        ORDER BY r.requested_at ASC
        LIMIT 200
      `),
      db.execute(
        "SELECT id, email, role, is_active, created_at FROM users ORDER BY created_at DESC LIMIT 200"
      ),
    ]);

    pendingRequests = reqRows.rows.map((row) => ({
      node_id: String(row.node_id),
      hostname: String(row.hostname),
      prefix: String(row.prefix),
      requested_by_email: row.requested_by_email ? String(row.requested_by_email) : null,
      requested_at: String(row.requested_at),
    }));

    managedUsers = userRows.rows.map((u) => ({
      id: String(u.id),
      email: String(u.email),
      role: u.role === "admin" ? "admin" : "user",
      is_active: Number(u.is_active) === 1,
      created_at: String(u.created_at),
    }));
  }

  return (
    <PanelDashboard
      appUrl={process.env.APP_URL ?? "http://localhost:3000"}
      user={user}
      initialNodes={nodes}
      initialPendingRequests={pendingRequests}
      initialUsers={managedUsers}
      initialRegistrationMode={registrationMode}
      errors={errorMap}
      labels={{
        tagline: tApp("tagline"),
        logout: tCommon("logout"),
        refresh: tCommon("refresh"),
        copy: tCommon("copy"),
        copied: tCommon("copied"),
        approve: tCommon("approve"),
        delete: tCommon("delete"),
        nodesHeading: tDash("nodes_heading"),
        emptyNodes: tDash("empty_nodes"),
        createTokenButton: tDash("create_token_button"),
        enrollTokenNotice: tDash("enroll_token_notice"),
        enrollCommandHint: tDash("enroll_command_hint"),
        locationLabel: tDash("location_label"),
        locationPlaceholder: tDash("location_placeholder"),
        unassignedLocation: tDash("unassigned_location"),
        locationFilterAll: tDash("location_filter_all"),
        saveLocationButton: tDash("save_location_button"),
        locationSaved: tDash("location_saved"),
        removeNodeButton: tDash("remove_node_button"),
        nodeRemoved: tDash("node_removed"),
        revisionLabel: tDash("revision_label"),
        statusPending: tDash("status_pending"),
        statusApplied: tDash("status_applied"),
        statusFailed: tDash("status_failed"),
        sessionsHeading: tDash("sessions_heading"),
        noSessions: tDash("no_sessions"),
        sessionEstablished: tDash("session_established"),
        sessionNotEstablished: tDash("session_not_established"),
        prefixAuthHeading: tDash("prefix_auth_heading"),
        prefixRequestHeading: tDash("prefix_request_heading"),
        prefixPlaceholder: tDash("prefix_placeholder"),
        authorizePrefixButton: tDash("authorize_prefix_button"),
        requestPrefixButton: tDash("request_prefix_button"),
        prefixSaved: tDash("prefix_saved"),
        revokePrefixButton: tDash("revoke_prefix_button"),
        prefixRevoked: tDash("prefix_revoked"),
        prefixRevokeConfirm: tDash("prefix_revoke_confirm"),
        prefixRequested: tDash("prefix_requested"),
        pendingRequestsHeading: tDash("pending_requests_heading"),
        noPendingRequests: tDash("no_pending_requests"),
        pushDesiredButton: tDash("push_desired_button"),
        desiredQueuedTemplate: tDash.raw("desired_queued") as string,
        routerIdLabel: tDash("router_id_label"),
        prefixesListLabel: tDash("prefixes_list_label"),
        prefixOptionalHint: tDash("prefix_optional_hint"),
        communitiesListLabel: tDash("communities_list_label"),
        addSessionButton: tDash("add_session_button"),
        removeSessionButton: tDash("remove_session_button"),
        neighborIpLabel: tDash("neighbor_ip_label"),
        neighborAsnLabel: tDash("neighbor_asn_label"),
        sessionNameLabel: tDash("session_name_label"),
        multihopLabel: tDash("multihop_label"),
        bgpPasswordLabel: tDash("bgp_password_label"),
        adminPanelHeading: tDash("admin_panel_heading"),
        registrationModeLabel: tDash("registration_mode_label"),
        modeUpdated: tDash("mode_updated"),
        createInviteButton: tDash("create_invite_button"),
        inviteCreated: tDash("invite_created"),
        createUserButton: tDash("create_user_button"),
        userCreatedTemplate: tDash.raw("user_created") as string,
        newUserEmailPlaceholder: tDash("new_user_email_placeholder"),
        newUserPasswordPlaceholder: tDash("new_user_password_placeholder"),
        usersListHeading: tDash("users_list_heading"),
        userActiveBadge: tDash("user_active_badge"),
        userDisabledBadge: tDash("user_disabled_badge"),
        disableUserButton: tDash("disable_user_button"),
        enableUserButton: tDash("enable_user_button"),
        userStatusUpdated: tDash("user_status_updated"),
        asnLabel: tSessions("form.asn_label"),
      }}
    />
  );
}
