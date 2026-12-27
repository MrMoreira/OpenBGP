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


// Builds a concise "sudo openbgp link ..." command for VPSes where the agent and
// openbgp CLI were already installed (e.g. via the reusable default cloud-init template).
export function buildOpenBgpLinkCommand(options: {
  token?: string;
  appUrl?: string;
  location?: string;
  includeUrl?: boolean;
}): string {
  const token = options.token ? sanitizeSingleLine(options.token) : "";
  const location = options.location ? sanitizeSingleLine(options.location) : "";
  const url = options.includeUrl && options.appUrl ? normalizeAppUrl(options.appUrl) : "";
  const parts = ["sudo openbgp link", token ? shellQuote(token) : "<TOKEN>"];
  if (url) {
    parts.push(shellQuote(url));
    if (location) parts.push(shellQuote(location));
  } else if (location) {
    parts.push('""', shellQuote(location));
  }
  return parts.join(" ");
}

// Embedded POSIX sh CLI installed to /usr/local/bin/openbgp (kept in sync with server/install/openbgp).
const OPENBGP_CLI_SCRIPT = "#!/bin/sh\n# OpenBGP VPS CLI helper.\n# Never prints enrollment tokens or node secrets.\nset -eu\n\nCONF_DIR=\"/etc/openbgp\"\nENV_FILE=\"$CONF_DIR/agent.env\"\nTOKEN_FILE=\"$CONF_DIR/enroll.token\"\nCRED_FILE=\"$CONF_DIR/credential.json\"\n\nusage() {\n  cat <<'EOF'\nUsage: openbgp <command> [args]\n\nCommands:\n  link [--force] <TOKEN> [PANEL_URL] [LOCATION]\n                     Link this VPS to a panel using a single-use enroll token.\n  status             Show agent, BIRD 2, API URL, location, and enrollment state.\n  sessions           Show BGP session states (birdc show protocols).\n  routes             Show routing table summary (birdc show route).\n  logs [-f]          Show recent openbgp-agent logs (-f / --follow to stream).\n  restart            Restart the openbgp-agent systemd service.\n  doctor             Run quick health checks (BIRD, service, permissions, API).\n  help               Show this help message.\nEOF\n}\n\nrequire_root() {\n  if [ \"$(id -u)\" -ne 0 ]; then\n    echo \"Please run this command as root (e.g. with sudo).\" >&2\n    exit 1\n  fi\n}\n\nread_env_var() {\n  key=\"$1\"\n  if [ -f \"$ENV_FILE\" ]; then\n    sed -n \"s/^${key}=//p\" \"$ENV_FILE\" | head -n 1 | tr -d '\\r\\n'\n  fi\n}\n\nbird_service_state() {\n  if systemctl is-active --quiet bird 2>/dev/null; then\n    echo \"active (bird)\"\n  elif systemctl is-active --quiet bird2 2>/dev/null; then\n    echo \"active (bird2)\"\n  else\n    echo \"inactive\"\n  fi\n}\n\nvalidate_api_url() {\n  url=\"$1\"\n  case \"$url\" in\n    https://*) return 0 ;;\n    http://localhost*|http://127.0.0.1*|http://\\[::1\\]*) return 0 ;;\n    *) return 1 ;;\n  esac\n}\n\ncmd_link() {\n  require_root\n  force=0\n  if [ \"${1:-}\" = \"--force\" ]; then\n    force=1\n    shift\n  fi\n\n  token=\"$(printf '%s' \"${1:-}\" | tr -d '\\r\\n')\"\n  if [ -z \"$token\" ]; then\n    echo \"Usage: sudo openbgp link [--force] <TOKEN> [PANEL_URL] [LOCATION]\" >&2\n    exit 1\n  fi\n\n  api_url=\"$(printf '%s' \"${2:-}\" | tr -d '\\r\\n')\"\n  if [ -z \"$api_url\" ]; then\n    api_url=\"$(read_env_var OPENBGP_API)\"\n  fi\n  api_url=\"${api_url%/}\"\n\n  if [ -z \"$api_url\" ]; then\n    echo \"No panel URL configured. Pass it explicitly: sudo openbgp link <TOKEN> https://panel.example.com\" >&2\n    exit 1\n  fi\n  if ! validate_api_url \"$api_url\"; then\n    echo \"Invalid panel URL (expected https://...).\" >&2\n    exit 1\n  fi\n\n  location=\"$(printf '%s' \"${3:-}\" | tr -d '\\r\\n')\"\n  if [ -z \"$location\" ]; then\n    location=\"$(read_env_var OPENBGP_LOCATION)\"\n  fi\n\n  metrics=\"$(read_env_var OPENBGP_METRICS_ENABLED)\"\n  poll_interval=\"$(read_env_var OPENBGP_POLL_INTERVAL)\"\n\n  if [ -f \"$CRED_FILE\" ]; then\n    if [ \"$force\" -eq 1 ]; then\n      rm -f \"$CRED_FILE\"\n    else\n      echo \"This VPS is already enrolled ($CRED_FILE exists).\" >&2\n      echo \"Run with --force to replace the existing credential and re-link.\" >&2\n      exit 1\n    fi\n  fi\n\n  mkdir -p \"$CONF_DIR\"\n  chmod 0700 \"$CONF_DIR\"\n\n  {\n    printf 'OPENBGP_API=%s\\n' \"$api_url\"\n    if [ -n \"$location\" ]; then\n      printf 'OPENBGP_LOCATION=%s\\n' \"$location\"\n    fi\n    if [ -n \"$metrics\" ]; then\n      printf 'OPENBGP_METRICS_ENABLED=%s\\n' \"$metrics\"\n    fi\n    if [ -n \"$poll_interval\" ]; then\n      printf 'OPENBGP_POLL_INTERVAL=%s\\n' \"$poll_interval\"\n    fi\n  } > \"$ENV_FILE\"\n  chmod 0644 \"$ENV_FILE\"\n\n  (\n    umask 077\n    printf '%s' \"$token\" > \"$TOKEN_FILE\"\n  )\n  chmod 0600 \"$TOKEN_FILE\"\n\n  systemctl daemon-reload\n  systemctl enable openbgp-agent >/dev/null 2>&1 || true\n  systemctl restart openbgp-agent\n\n  echo \"OpenBGP node linking with $api_url\"\n  echo \"Check status with: openbgp status\"\n}\n\ncmd_status() {\n  api_url=\"$(read_env_var OPENBGP_API)\"\n  location=\"$(read_env_var OPENBGP_LOCATION)\"\n  agent_state=\"$(systemctl is-active openbgp-agent 2>/dev/null || echo \"inactive\")\"\n  bird_state=\"$(bird_service_state)\"\n\n  if [ -f \"$CRED_FILE\" ]; then\n    enroll_state=\"enrolled\"\n  elif [ -f \"$TOKEN_FILE\" ]; then\n    enroll_state=\"pending (token present)\"\n  else\n    enroll_state=\"not linked\"\n  fi\n\n  echo \"Agent:    $agent_state\"\n  echo \"BIRD:     $bird_state\"\n  echo \"Panel:    ${api_url:-<unset>}\"\n  echo \"Location: ${location:-<unset>}\"\n  echo \"Status:   $enroll_state\"\n}\n\ncmd_sessions() {\n  if ! command -v birdc >/dev/null 2>&1; then\n    echo \"birdc not found.\" >&2\n    exit 1\n  fi\n  birdc show protocols || {\n    echo \"Could not query BIRD 2. Is the bird service running?\" >&2\n    exit 1\n  }\n}\n\ncmd_routes() {\n  if ! command -v birdc >/dev/null 2>&1; then\n    echo \"birdc not found.\" >&2\n    exit 1\n  fi\n  birdc show route || {\n    echo \"Could not query BIRD 2. Is the bird service running?\" >&2\n    exit 1\n  }\n}\n\ncmd_logs() {\n  if [ \"${1:-}\" = \"-f\" ] || [ \"${1:-}\" = \"--follow\" ]; then\n    exec journalctl -u openbgp-agent -f\n  fi\n  exec journalctl -u openbgp-agent -n 40 --no-pager\n}\n\ncmd_restart() {\n  require_root\n  systemctl restart openbgp-agent\n  echo \"openbgp-agent: $(systemctl is-active openbgp-agent 2>/dev/null || echo \"inactive\")\"\n}\n\ncmd_doctor() {\n  ok=1\n  if command -v birdc >/dev/null 2>&1; then\n    echo \"[OK] birdc installed\"\n  else\n    echo \"[FAIL] birdc not found\"\n    ok=0\n  fi\n\n  bird_state=\"$(bird_service_state)\"\n  case \"$bird_state\" in\n    active*) echo \"[OK] BIRD service is $bird_state\" ;;\n    *) echo \"[FAIL] BIRD service is inactive\"; ok=0 ;;\n  esac\n\n  if systemctl is-active --quiet openbgp-agent 2>/dev/null; then\n    echo \"[OK] openbgp-agent service is active\"\n  else\n    echo \"[WARN] openbgp-agent service is inactive\"\n  fi\n\n  if [ -d \"$CONF_DIR\" ]; then\n    perms=\"$(stat -c '%a' \"$CONF_DIR\" 2>/dev/null || echo \"\")\"\n    if [ \"$perms\" = \"700\" ]; then\n      echo \"[OK] $CONF_DIR permissions are 0700\"\n    else\n      echo \"[WARN] $CONF_DIR permissions are ${perms:-unknown} (expected 700)\"\n    fi\n  else\n    echo \"[WARN] $CONF_DIR does not exist\"\n  fi\n\n  api_url=\"$(read_env_var OPENBGP_API)\"\n  if [ -n \"$api_url\" ]; then\n    if command -v curl >/dev/null 2>&1 && curl -fsS --max-time 5 \"${api_url%/}/api/v1/health\" >/dev/null 2>&1; then\n      echo \"[OK] Panel health check reachable: ${api_url%/}/api/v1/health\"\n    else\n      echo \"[FAIL] Could not reach ${api_url%/}/api/v1/health\"\n      ok=0\n    fi\n  else\n    echo \"[WARN] OPENBGP_API is not set in $ENV_FILE\"\n  fi\n\n  [ \"$ok\" -eq 1 ]\n}\n\ncmd=\"${1:-help}\"\nif [ $# -gt 0 ]; then\n  shift\nfi\n\ncase \"$cmd\" in\n  link) cmd_link \"$@\" ;;\n  status) cmd_status ;;\n  sessions) cmd_sessions ;;\n  routes) cmd_routes ;;\n  logs) cmd_logs \"$@\" ;;\n  restart) cmd_restart ;;\n  doctor) cmd_doctor ;;\n  help|-h|--help) usage ;;\n  *)\n    echo \"Unknown command: $cmd\" >&2\n    usage >&2\n    exit 1\n    ;;\nesac";

function indentLines(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text.split("\n").map((line) => (line.length ? pad + line : "")).join("\n");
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
    `  - path: /usr/local/bin/openbgp`,
    `    permissions: "0755"`,
    `    owner: root:root`,
    `    content: |`,
    indentLines(OPENBGP_CLI_SCRIPT, 6),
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
    `DEFAULT_REPO_URL='https://github.com/MrMoreira/OpenBGP.git'`,
    `GO_FALLBACK_VERSION='1.22.12'`,
    `API_URL="\${OPENBGP_API:-$DEFAULT_API_URL}"`,
    `TOKEN="\${OPENBGP_TOKEN:-}"`,
    `LOCATION="$(printf '%s' "\${OPENBGP_LOCATION:-}" | tr -d '\\r\\n')"`,
    `RELEASE_BASE="\${OPENBGP_RELEASE_BASE:-$DEFAULT_RELEASE_BASE}"`,
    `REPO_URL="\${OPENBGP_REPO_URL:-$DEFAULT_REPO_URL}"`,
    `REPO_REF="\${OPENBGP_REPO_REF:-}"`,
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
    `# 2. Download the openbgp-agent binary atomically (fall back to source build on 404/no mirror).`,
    `ARCH="$(uname -m)"`,
    `case "$ARCH" in`,
    `  x86_64|amd64)`,
    `    BIN="openbgp-agent-linux-amd64"`,
    `    GO_ARCH="amd64"`,
    `    ;;`,
    `  aarch64|arm64)`,
    `    BIN="openbgp-agent-linux-arm64"`,
    `    GO_ARCH="arm64"`,
    `    ;;`,
    `  *) echo "Unsupported CPU architecture: $ARCH" >&2; exit 1 ;;`,
    `esac`,
    ``,
    `mkdir -p /etc/openbgp`,
    `chmod 0700 /etc/openbgp`,
    ``,
    `TMP_BIN="$(mktemp /usr/local/bin/.openbgp-agent.XXXXXX)"`,
    `TMP_DIR=""`,
    `cleanup() {`,
    `  rm -f "$TMP_BIN"`,
    `  if [ -n "$TMP_DIR" ]; then rm -rf "$TMP_DIR"; fi`,
    `}`,
    `trap cleanup EXIT`,
    ``,
    `go_version_ok() {`,
    `  go_bin="$1"`,
    `  ver="$("$go_bin" version 2>/dev/null | sed -n 's/.*go\\([0-9][0-9]*\\)\\.\\([0-9][0-9]*\\).*/\\1 \\2/p')"`,
    `  [ -n "$ver" ] || return 1`,
    `  maj="$(printf '%s' "$ver" | cut -d' ' -f1)"`,
    `  min="$(printf '%s' "$ver" | cut -d' ' -f2)"`,
    `  [ "$maj" -gt 1 ] || { [ "$maj" -eq 1 ] && [ "$min" -ge 22 ]; }`,
    `}`,
    ``,
    `if ! curl -fsSL --retry 3 --retry-delay 2 -o "$TMP_BIN" "\${RELEASE_BASE%/}/$BIN" || [ ! -s "$TMP_BIN" ]; then`,
    `  echo "Prebuilt binary not available at $RELEASE_BASE/$BIN; building openbgp-agent from source..." >&2`,
    `  case "$REPO_URL" in`,
    `    https://*) ;;`,
    `    *)`,
    `      echo "Invalid OPENBGP_REPO_URL (expected https://...)." >&2`,
    `      exit 1`,
    `      ;;`,
    `  esac`,
    ``,
    `  if ! command -v git >/dev/null 2>&1 || ! command -v tar >/dev/null 2>&1; then`,
    `    if command -v apt-get >/dev/null 2>&1; then`,
    `      export DEBIAN_FRONTEND=noninteractive`,
    `      apt-get update -y`,
    `      apt-get install -y git tar`,
    `    elif command -v dnf >/dev/null 2>&1; then`,
    `      dnf install -y git tar`,
    `    elif command -v yum >/dev/null 2>&1; then`,
    `      yum install -y git tar`,
    `    else`,
    `      echo "git and tar are required to build openbgp-agent from source." >&2`,
    `      exit 1`,
    `    fi`,
    `  fi`,
    ``,
    `  TMP_DIR="$(mktemp -d)"`,
    `  GO_BIN=""`,
    `  if command -v go >/dev/null 2>&1 && go_version_ok go; then`,
    `    GO_BIN="$(command -v go)"`,
    `  else`,
    `    echo "Downloading Go $GO_FALLBACK_VERSION ($GO_ARCH) to temporary directory..." >&2`,
    `    GO_TGZ="$TMP_DIR/go.tar.gz"`,
    `    curl -fsSL --retry 3 --retry-delay 2 -o "$GO_TGZ" "https://go.dev/dl/go\${GO_FALLBACK_VERSION}.linux-\${GO_ARCH}.tar.gz"`,
    `    tar -C "$TMP_DIR" -xzf "$GO_TGZ"`,
    `    rm -f "$GO_TGZ"`,
    `    GO_BIN="$TMP_DIR/go/bin/go"`,
    `  fi`,
    ``,
    `  if [ -n "$REPO_REF" ]; then`,
    `    git clone --depth 1 --branch "$REPO_REF" "$REPO_URL" "$TMP_DIR/src"`,
    `  else`,
    `    git clone --depth 1 "$REPO_URL" "$TMP_DIR/src"`,
    `  fi`,
    ``,
    `  (`,
    `    cd "$TMP_DIR/src/server/agent"`,
    `    CGO_ENABLED=0 "$GO_BIN" build -trimpath -ldflags="-s -w" -o "$TMP_BIN" ./cmd/openbgp-agent`,
    `  )`,
    `  if [ ! -s "$TMP_BIN" ]; then`,
    `    echo "Source build produced an empty openbgp-agent binary." >&2`,
    `    exit 1`,
    `  fi`,
    `fi`,
    `chmod 0755 "$TMP_BIN"`,
    `mv -f "$TMP_BIN" /usr/local/bin/openbgp-agent`,
    `if [ -n "$TMP_DIR" ]; then rm -rf "$TMP_DIR"; TMP_DIR=""; fi`,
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
    `    printf 'OPENBGP_POLL_INTERVAL=%s\\n' "$(printf '%s' "$OPENBGP_POLL_INTERVAL" | tr -d '\\r\\n')"`,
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
    `# 6. Install openbgp CLI helper (/usr/local/bin/openbgp).`,
    `cat <<'OPENBGP_CLI' > /usr/local/bin/openbgp`,
    OPENBGP_CLI_SCRIPT,
    `OPENBGP_CLI`,
    `chmod 0755 /usr/local/bin/openbgp`,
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
