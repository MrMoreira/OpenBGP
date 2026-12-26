// Shared generators for VPS install commands, shell installer, and cloud-init templates.
// Keeps the panel UI and /api/v1/install.sh consistent with zero hardcoded domains.

// Sanitizes a URL by trimming whitespace, control characters, and trailing slashes.
export function normalizeAppUrl(appUrl: string): string {
  return appUrl.replace(/[\r\n\t\0]/g, "").trim().replace(/\/+$/, "");
}

// Strips control characters and newlines from single-line config values (e.g. location).
function sanitizeSingleLine(value: string): string {
  return value.replace(/[\r\n\t\0]/g, "").trim();
}

// POSIX single-quote escaping: wraps in single quotes and escapes embedded single quotes.
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

// Escapes a value for safe interpolation inside a double-quoted shell string.
function escapeDoubleQuoted(value: string): string {
  return value.replace(/[\\"$`]/g, "\\$&");
}

// Resolves the base URL where openbgp-agent binaries are hosted.
function resolveReleaseBase(appUrl: string, releaseBaseUrl?: string): string {
  const custom = releaseBaseUrl ? normalizeAppUrl(releaseBaseUrl) : "";
  if (custom) return custom;
  return `${normalizeAppUrl(appUrl)}/downloads`;
}

// Builds the clean, secret-free shareable URL for the POSIX installer script.
export function buildInstallScriptUrl(appUrl: string): string {
  return `${normalizeAppUrl(appUrl)}/api/v1/install.sh`;
}

// Builds a one-line shell command that downloads and runs the panel's installer script.
// Tokens are passed via environment variables so they never appear in HTTP access logs.
export function buildInstallCommand(options: {
  appUrl: string;
  token?: string;
  location?: string;
}): string {
  const scriptUrl = buildInstallScriptUrl(options.appUrl);
  const envParts: string[] = [];
  const token = options.token ? sanitizeSingleLine(options.token) : "";
  const location = options.location ? sanitizeSingleLine(options.location) : "";

  if (token) envParts.push(`OPENBGP_TOKEN=${shellQuote(token)}`);
  if (location) envParts.push(`OPENBGP_LOCATION=${shellQuote(location)}`);

  const envPrefix = envParts.length ? `${envParts.join(" ")} ` : "";
  return `curl -fsSL ${scriptUrl} | sudo ${envPrefix}sh`;
}

// Builds a cloud-init YAML file.
// When `token` is omitted, generates a reusable provider/image template where the
// agent stays installed and inactive until `/etc/openbgp/enroll.token` is provided.
export function buildCloudInitYaml(options: {
  appUrl: string;
  token?: string;
  location?: string;
  releaseBaseUrl?: string;
}): string {
  const base = normalizeAppUrl(options.appUrl);
  const token = options.token ? sanitizeSingleLine(options.token) : "";
  const location = options.location ? sanitizeSingleLine(options.location) : "";
  const releaseBase = resolveReleaseBase(base, options.releaseBaseUrl);

  const envLines = [`      OPENBGP_API=${base}`];
  if (location) envLines.push(`      OPENBGP_LOCATION=${location}`);

  const tokenBlock = token
    ? [
        `  - path: /etc/openbgp/enroll.token`,
        `    permissions: "0600"`,
        `    owner: root:root`,
        `    content: ${JSON.stringify(token)}`,
      ]
    : [
        `  # Optional: uncomment and replace __ENROLL_TOKEN__ at provisioning time,`,
        `  # or write /etc/openbgp/enroll.token later (service stays inactive until then).`,
        `  # - path: /etc/openbgp/enroll.token`,
        `  #   permissions: "0600"`,
        `  #   owner: root:root`,
        `  #   content: "__ENROLL_TOKEN__"`,
      ];

  return [
    `#cloud-config`,
    `# OpenBGP agent cloud-init (${token ? "ready with single-use token" : "reusable default template"})`,
    `# Outbound HTTPS only: zero open inbound ports required on this VM.`,
    `# Without /etc/openbgp/enroll.token or /etc/openbgp/credential.json, the agent stays inactive.`,
    ``,
    `package_update: true`,
    `packages:`,
    `  - bird2`,
    `  - curl`,
    `  - ca-certificates`,
    ``,
    `write_files:`,
    ...tokenBlock,
    `  - path: /etc/openbgp/agent.env`,
    `    permissions: "0644"`,
    `    content: |`,
    ...envLines,
    `  - path: /etc/systemd/system/openbgp-agent.service`,
    `    permissions: "0644"`,
    `    content: |`,
    `      [Unit]`,
    `      Description=OpenBGP Agent`,
    `      After=network-online.target bird.service`,
    `      Wants=network-online.target`,
    `      ConditionPathExists=|/etc/openbgp/enroll.token`,
    `      ConditionPathExists=|/etc/openbgp/credential.json`,
    ``,
    `      [Service]`,
    `      EnvironmentFile=/etc/openbgp/agent.env`,
    `      ExecStart=/usr/local/bin/openbgp-agent`,
    `      Restart=always`,
    `      RestartSec=5`,
    `      NoNewPrivileges=true`,
    `      ProtectSystem=full`,
    `      ReadWritePaths=/etc/openbgp /etc/bird`,
    `      ProtectHome=true`,
    `      PrivateTmp=true`,
    ``,
    `      [Install]`,
    `      WantedBy=multi-user.target`,
    ``,
    `runcmd:`,
    `  - mkdir -p /etc/openbgp && chmod 0700 /etc/openbgp`,
    `  - |`,
    `    set -eu`,
    `    ARCH="$(uname -m)"`,
    `    case "$ARCH" in`,
    `      x86_64|amd64) BIN="openbgp-agent-linux-amd64" ;;`,
    `      aarch64|arm64) BIN="openbgp-agent-linux-arm64" ;;`,
    `      *) echo "Unsupported architecture: $ARCH" >&2; exit 1 ;;`,
    `    esac`,
    `    TMP_BIN="$(mktemp /usr/local/bin/.openbgp-agent.XXXXXX)"`,
    `    trap 'rm -f "$TMP_BIN"' EXIT`,
    `    curl -fsSL --retry 3 --retry-delay 2 -o "$TMP_BIN" "${escapeDoubleQuoted(releaseBase)}/$BIN"`,
    `    test -s "$TMP_BIN"`,
    `    chmod 0755 "$TMP_BIN"`,
    `    mv -f "$TMP_BIN" /usr/local/bin/openbgp-agent`,
    `    trap - EXIT`,
    `  - systemctl daemon-reload`,
    `  - systemctl enable --now bird >/dev/null 2>&1 || systemctl enable --now bird2 >/dev/null 2>&1 || true`,
    `  - systemctl enable --now openbgp-agent`,
  ].join("\n");
}

// Builds the POSIX shell installer served at GET /api/v1/install.sh.
export function buildInstallScript(options: {
  appUrl: string;
  releaseBaseUrl?: string;
}): string {
  const base = normalizeAppUrl(options.appUrl);
  const releaseBase = resolveReleaseBase(base, options.releaseBaseUrl);

  return [
    `#!/bin/sh`,
    `# OpenBGP VPS agent installer (generated by ${base})`,
    `# Outbound HTTPS only: zero open inbound ports required on this VM.`,
    `# Usage: curl -fsSL ${base}/api/v1/install.sh | sudo OPENBGP_TOKEN='...' OPENBGP_LOCATION='gru-1' sh`,
    `set -eu`,
    ``,
    `if [ "$(id -u)" -ne 0 ]; then`,
    `  echo "Please run this installer as root (e.g. with sudo)." >&2`,
    `  exit 1`,
    `fi`,
    ``,
    `if ! command -v systemctl >/dev/null 2>&1; then`,
    `  echo "systemd (systemctl) is required to run openbgp-agent as a service." >&2`,
    `  exit 1`,
    `fi`,
    ``,
    `DEFAULT_API_URL=${shellQuote(base)}`,
    `DEFAULT_RELEASE_BASE=${shellQuote(releaseBase)}`,
    `API_URL="\${OPENBGP_API:-$DEFAULT_API_URL}"`,
    `TOKEN="\${OPENBGP_TOKEN:-}"`,
    `LOCATION="$(printf '%s' "\${OPENBGP_LOCATION:-}" | tr -d '\\r\\n')"`,
    `RELEASE_BASE="\${OPENBGP_RELEASE_BASE:-$DEFAULT_RELEASE_BASE}"`,
    ``,
    `case "$API_URL" in`,
    `  https://*) ;;`,
    `  http://*)`,
    `    echo "Warning: OPENBGP_API uses http://. The openbgp-agent binary requires HTTPS in production." >&2`,
    `    ;;`,
    `  *)`,
    `    echo "Invalid OPENBGP_API URL (expected https://...)." >&2`,
    `    exit 1`,
    `    ;;`,
    `esac`,
    ``,
    `# 1. Install BIRD 2, curl, and CA certificates using the host package manager.`,
    `if ! command -v bird >/dev/null 2>&1 || ! command -v birdc >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then`,
    `  if command -v apt-get >/dev/null 2>&1; then`,
    `    export DEBIAN_FRONTEND=noninteractive`,
    `    apt-get update -y`,
    `    apt-get install -y bird2 curl ca-certificates`,
    `  elif command -v dnf >/dev/null 2>&1; then`,
    `    dnf install -y bird curl ca-certificates`,
    `  elif command -v yum >/dev/null 2>&1; then`,
    `    yum install -y bird curl ca-certificates`,
    `  else`,
    `    echo "Could not detect apt-get, dnf, or yum. Install bird2, curl, and ca-certificates manually." >&2`,
    `    exit 1`,
    `  fi`,
    `fi`,
    ``,
    `if ! command -v bird >/dev/null 2>&1 || ! command -v birdc >/dev/null 2>&1; then`,
    `  echo "BIRD 2 (bird/birdc) is not available after package installation." >&2`,
    `  exit 1`,
    `fi`,
    ``,
    `# 2. Download the openbgp-agent binary atomically for the host CPU architecture.`,
    `ARCH="$(uname -m)"`,
    `case "$ARCH" in`,
    `  x86_64|amd64) BIN="openbgp-agent-linux-amd64" ;;`,
    `  aarch64|arm64) BIN="openbgp-agent-linux-arm64" ;;`,
    `  *) echo "Unsupported CPU architecture: $ARCH" >&2; exit 1 ;;`,
    `esac`,
    ``,
    `mkdir -p /etc/openbgp`,
    `chmod 0700 /etc/openbgp`,
    ``,
    `TMP_BIN="$(mktemp /usr/local/bin/.openbgp-agent.XXXXXX)"`,
    `cleanup() { rm -f "$TMP_BIN"; }`,
    `trap cleanup EXIT`,
    ``,
    `if ! curl -fsSL --retry 3 --retry-delay 2 -o "$TMP_BIN" "\${RELEASE_BASE%/}/$BIN" || [ ! -s "$TMP_BIN" ]; then`,
    `  echo "Failed to download $BIN from $RELEASE_BASE. Set OPENBGP_RELEASE_BASE to a valid binary mirror." >&2`,
    `  exit 1`,
    `fi`,
    `chmod 0755 "$TMP_BIN"`,
    `mv -f "$TMP_BIN" /usr/local/bin/openbgp-agent`,
    `trap - EXIT`,
    ``,
    `# 3. Write agent environment configuration (metrics opt-in via OPENBGP_METRICS_ENABLED=true).`,
    `{`,
    `  printf 'OPENBGP_API=%s\\n' "\${API_URL%/}"`,
    `  if [ -n "$LOCATION" ]; then`,
    `    printf 'OPENBGP_LOCATION=%s\\n' "$LOCATION"`,
    `  fi`,
    `  if [ "\${OPENBGP_METRICS_ENABLED:-false}" = "true" ]; then`,
    `    printf 'OPENBGP_METRICS_ENABLED=true\\n'`,
    `  fi`,
    `  if [ -n "\${OPENBGP_POLL_INTERVAL:-}" ]; then`,
    `    printf 'OPENBGP_POLL_INTERVAL=%s\\n' "$OPENBGP_POLL_INTERVAL"`,
    `  fi`,
    `} > /etc/openbgp/agent.env`,
    `chmod 0644 /etc/openbgp/agent.env`,
    ``,
    `# 4. Write the single-use enroll token securely if provided (never logged or world-readable).`,
    `WROTE_TOKEN=0`,
    `if [ -n "$TOKEN" ]; then`,
    `  if [ -f /etc/openbgp/credential.json ]; then`,
    `    echo "Note: /etc/openbgp/credential.json already exists; keeping existing node credential." >&2`,
    `  else`,
    `    (`,
    `      umask 077`,
    `      printf '%s' "$TOKEN" > /etc/openbgp/enroll.token`,
    `    )`,
    `    chmod 0600 /etc/openbgp/enroll.token`,
    `    WROTE_TOKEN=1`,
    `  fi`,
    `fi`,
    ``,
    `# 5. Install hardened systemd unit (outbound HTTPS only, inactive without token/credential).`,
    `cat <<'UNIT' > /etc/systemd/system/openbgp-agent.service`,
    `[Unit]`,
    `Description=OpenBGP Agent`,
    `After=network-online.target bird.service`,
    `Wants=network-online.target`,
    `ConditionPathExists=|/etc/openbgp/enroll.token`,
    `ConditionPathExists=|/etc/openbgp/credential.json`,
    ``,
    `[Service]`,
    `EnvironmentFile=/etc/openbgp/agent.env`,
    `ExecStart=/usr/local/bin/openbgp-agent`,
    `Restart=always`,
    `RestartSec=5`,
    `NoNewPrivileges=true`,
    `ProtectSystem=full`,
    `ReadWritePaths=/etc/openbgp /etc/bird`,
    `ProtectHome=true`,
    `PrivateTmp=true`,
    ``,
    `[Install]`,
    `WantedBy=multi-user.target`,
    `UNIT`,
    ``,
    `systemctl daemon-reload`,
    `systemctl enable --now bird >/dev/null 2>&1 || systemctl enable --now bird2 >/dev/null 2>&1 || true`,
    `systemctl enable openbgp-agent >/dev/null 2>&1 || true`,
    `if [ "$WROTE_TOKEN" -eq 1 ]; then`,
    `  systemctl restart openbgp-agent`,
    `  echo "OpenBGP agent installed and enrolling with \${API_URL%/}"`,
    `  echo "Check status with: journalctl -u openbgp-agent -n 20 --no-pager"`,
    `elif [ -f /etc/openbgp/credential.json ]; then`,
    `  systemctl restart openbgp-agent`,
    `  echo "OpenBGP agent updated and restarted for \${API_URL%/}"`,
    `else`,
    `  systemctl start openbgp-agent >/dev/null 2>&1 || true`,
    `  echo "OpenBGP agent installed (inactive). Write a token to /etc/openbgp/enroll.token and run: systemctl start openbgp-agent"`,
    `fi`,
  ].join("\n");
}
