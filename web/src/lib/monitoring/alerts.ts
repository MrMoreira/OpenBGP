// Alert channel storage (encrypted at rest) and delivery for Webhook, Telegram,
// Email HTTP API, and SMTP (zero external npm dependencies).
// Secrets are never logged and never returned to the frontend.

import net from "node:net";
import tls from "node:tls";
import { decryptJson, encryptJson } from "@/lib/control-plane/crypto";
import { getDatabase } from "@/lib/control-plane/db";
import type { MonitorReasonCode, MonitorState } from "./decision";

export type AlertChannelType = "webhook" | "telegram" | "email_http" | "email_smtp";

export type WebhookChannelConfig = {
  url: string;
  secret?: string;
};

export type TelegramChannelConfig = {
  bot_token: string;
  chat_id: string;
};

export type EmailHttpChannelConfig = {
  endpoint_url: string;
  api_key: string;
  from: string;
  to: string;
};

export type EmailSmtpChannelConfig = {
  host: string;
  port: number;
  secure: boolean;
  username?: string;
  password?: string;
  from: string;
  to: string;
};

export type AlertChannelConfig =
  | WebhookChannelConfig
  | TelegramChannelConfig
  | EmailHttpChannelConfig
  | EmailSmtpChannelConfig;

export type MaskedAlertChannel = {
  id: string;
  type: AlertChannelType;
  name: string;
  enabled: boolean;
  summary: string;
  created_at: string;
  updated_at: string;
};

export type AlertEventPayload = {
  alertId: string;
  nodeId: string;
  hostname: string;
  location: string;
  prefix: string;
  expectedAsn: number;
  seenAsns: number[];
  previousState: MonitorState | "none";
  newState: MonitorState;
  reasons: MonitorReasonCode[];
  createdAt: string;
};

const VALID_TYPES = new Set<AlertChannelType>([
  "webhook",
  "telegram",
  "email_http",
  "email_smtp",
]);

export function isValidChannelType(value: unknown): value is AlertChannelType {
  return typeof value === "string" && VALID_TYPES.has(value as AlertChannelType);
}

// Validates a channel configuration object before encrypting and storing it.
export function validateChannelConfig(
  type: AlertChannelType,
  raw: unknown
): AlertChannelConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;

  if (type === "webhook") {
    const url = typeof r.url === "string" ? r.url.trim() : "";
    if (!/^https?:\/\/\S+$/i.test(url)) return null;
    const secret = typeof r.secret === "string" ? r.secret.trim() : "";
    return { url, ...(secret ? { secret } : {}) };
  }

  if (type === "telegram") {
    const bot_token = typeof r.bot_token === "string" ? r.bot_token.trim() : "";
    const chat_id = typeof r.chat_id === "string" ? r.chat_id.trim() : "";
    if (!bot_token || !chat_id) return null;
    return { bot_token, chat_id };
  }

  if (type === "email_http") {
    const endpoint_url = typeof r.endpoint_url === "string" ? r.endpoint_url.trim() : "";
    const api_key = typeof r.api_key === "string" ? r.api_key.trim() : "";
    const from = typeof r.from === "string" ? r.from.trim() : "";
    const to = typeof r.to === "string" ? r.to.trim() : "";
    if (!/^https?:\/\/\S+$/i.test(endpoint_url) || !api_key || !from.includes("@") || !to.includes("@")) {
      return null;
    }
    return { endpoint_url, api_key, from, to };
  }

  if (type === "email_smtp") {
    const host = typeof r.host === "string" ? r.host.trim() : "";
    const port = Number(r.port ?? 587);
    const secure = Boolean(r.secure);
    const username = typeof r.username === "string" ? r.username.trim() : "";
    const password = typeof r.password === "string" ? r.password : "";
    const from = typeof r.from === "string" ? r.from.trim() : "";
    const to = typeof r.to === "string" ? r.to.trim() : "";
    if (
      !host ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      !from.includes("@") ||
      !to.includes("@")
    ) {
      return null;
    }
    return {
      host,
      port,
      secure,
      ...(username ? { username } : {}),
      ...(password ? { password } : {}),
      from,
      to,
    };
  }

  return null;
}

// Produces a safe, secret-free summary string for display in the admin UI.
function summarizeChannel(type: AlertChannelType, cfg: AlertChannelConfig): string {
  if (type === "webhook") {
    try {
      return new URL((cfg as WebhookChannelConfig).url).host;
    } catch {
      return "webhook";
    }
  }
  if (type === "telegram") {
    return `chat ${(cfg as TelegramChannelConfig).chat_id}`;
  }
  if (type === "email_http") {
    return (cfg as EmailHttpChannelConfig).to;
  }
  const smtp = cfg as EmailSmtpChannelConfig;
  return `${smtp.to} (${smtp.host}:${smtp.port})`;
}

// Lists all configured alert channels without exposing secrets to the browser.
export async function listMaskedAlertChannels(): Promise<MaskedAlertChannel[]> {
  const db = await getDatabase();
  const res = await db.execute(
    "SELECT id, type, name, enabled, nonce, ciphertext, created_at, updated_at FROM alert_channels ORDER BY created_at DESC LIMIT 100"
  );
  const out: MaskedAlertChannel[] = [];
  for (const row of res.rows) {
    const id = String(row.id);
    const type = String(row.type) as AlertChannelType;
    let summary: string = type;
    try {
      const cfg = await decryptJson<AlertChannelConfig>(
        String(row.nonce),
        String(row.ciphertext),
        `alert_channel:${id}`
      );
      summary = summarizeChannel(type, cfg);
    } catch {
      summary = "***";
    }
    out.push({
      id,
      type,
      name: String(row.name),
      enabled: Number(row.enabled) === 1,
      summary,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    });
  }
  return out;
}

// Formats a concise plain-text alert message shared by Telegram and Email.
function formatAlertText(event: AlertEventPayload): string {
  const lines = [
    `[OpenBGP] ${event.prefix} (${event.hostname})`,
    `State: ${event.previousState} -> ${event.newState.toUpperCase()}`,
    `Expected ASN: AS${event.expectedAsn}`,
    `Seen ASNs: ${event.seenAsns.length ? event.seenAsns.map((a) => `AS${a}`).join(", ") : "none"}`,
    `Reasons: ${event.reasons.length ? event.reasons.join(", ") : "healthy"}`,
    `Time: ${event.createdAt}`,
  ];
  return lines.join("\n");
}

// Sends a basic email over SMTP (supports direct TLS on port 465 and STARTTLS on port 587).
async function sendSmtpEmail(cfg: EmailSmtpChannelConfig, subject: string, text: string): Promise<boolean> {
  return new Promise((resolve) => {
    let socket: net.Socket | tls.TLSSocket = cfg.secure
      ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host, timeout: 8000 })
      : net.connect({ host: cfg.host, port: cfg.port, timeout: 8000 });

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        socket.end();
        socket.destroy();
      } catch {
        // ignore close errors
      }
      resolve(ok);
    };

    const readResponse = (sock: net.Socket | tls.TLSSocket): Promise<string> =>
      new Promise((res, rej) => {
        let buf = "";
        const onData = (chunk: Buffer) => {
          buf += chunk.toString("utf8");
          const lines = buf.split(/\r?\n/).filter(Boolean);
          const last = lines[lines.length - 1] ?? "";
          if (/^\d{3} /.test(last)) {
            sock.off("data", onData);
            sock.off("error", onErr);
            res(buf);
          }
        };
        const onErr = (err: Error) => {
          sock.off("data", onData);
          rej(err);
        };
        sock.on("data", onData);
        sock.once("error", onErr);
      });

    const sendCmd = async (sock: net.Socket | tls.TLSSocket, cmd: string): Promise<string> => {
      sock.write(`${cmd}\r\n`);
      return readResponse(sock);
    };

    const run = async () => {
      const greeting = await readResponse(socket);
      if (!greeting.startsWith("220")) return finish(false);

      const ehlo = await sendCmd(socket, "EHLO openbgp.local");
      if (!ehlo.startsWith("250")) return finish(false);

      // Upgrade with STARTTLS when not already TLS and server advertises it.
      if (!cfg.secure && /STARTTLS/i.test(ehlo)) {
        const start = await sendCmd(socket, "STARTTLS");
        if (!start.startsWith("220")) return finish(false);
        socket = tls.connect({ socket, servername: cfg.host });
        await new Promise<void>((res, rej) => {
          socket.once("secureConnect", () => res());
          socket.once("error", rej);
        });
        const ehlo2 = await sendCmd(socket, "EHLO openbgp.local");
        if (!ehlo2.startsWith("250")) return finish(false);
      }

      if (cfg.username && cfg.password) {
        const authToken = Buffer.from(`\0${cfg.username}\0${cfg.password}`, "utf8").toString("base64");
        const authRes = await sendCmd(socket, `AUTH PLAIN ${authToken}`);
        if (!authRes.startsWith("235")) return finish(false);
      }

      const mailFrom = await sendCmd(socket, `MAIL FROM:<${cfg.from}>`);
      if (!mailFrom.startsWith("250")) return finish(false);

      const rcptTo = await sendCmd(socket, `RCPT TO:<${cfg.to}>`);
      if (!rcptTo.startsWith("250") && !rcptTo.startsWith("251")) return finish(false);

      const dataRes = await sendCmd(socket, "DATA");
      if (!dataRes.startsWith("354")) return finish(false);

      const body = [
        `From: ${cfg.from}`,
        `To: ${cfg.to}`,
        `Subject: ${subject.replace(/[\r\n]/g, " ")}`,
        `Content-Type: text/plain; charset=utf-8`,
        ``,
        text.replace(/\r?\n\./g, "\r\n.."),
        `.`,
      ].join("\r\n");

      const endData = await sendCmd(socket, body);
      if (!endData.startsWith("250")) return finish(false);

      await sendCmd(socket, "QUIT").catch(() => undefined);
      finish(true);
    };

    socket.on("timeout", () => finish(false));
    socket.on("error", () => finish(false));
    run().catch(() => finish(false));
  });
}

// Dispatches an alert event to a single decrypted channel. Returns true on success.
async function deliverToChannel(
  type: AlertChannelType,
  cfg: AlertChannelConfig,
  event: AlertEventPayload
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    if (type === "webhook") {
      const c = cfg as WebhookChannelConfig;
      const res = await fetch(c.url, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...(c.secret ? { "X-OpenBGP-Secret": c.secret } : {}),
        },
        body: JSON.stringify(event),
      });
      return res.ok;
    }

    if (type === "telegram") {
      const c = cfg as TelegramChannelConfig;
      const tgHost = "api.telegram.org";
      const res = await fetch(`https://${tgHost}/bot${encodeURIComponent(c.bot_token)}/sendMessage`, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: c.chat_id,
          text: formatAlertText(event),
        }),
      });
      return res.ok;
    }

    if (type === "email_http") {
      const c = cfg as EmailHttpChannelConfig;
      const subject = `[OpenBGP] ${event.prefix}: ${event.previousState} -> ${event.newState}`;
      const res = await fetch(c.endpoint_url, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${c.api_key}`,
        },
        body: JSON.stringify({
          from: c.from,
          to: [c.to],
          subject,
          text: formatAlertText(event),
        }),
      });
      return res.ok;
    }

    if (type === "email_smtp") {
      const c = cfg as EmailSmtpChannelConfig;
      const subject = `[OpenBGP] ${event.prefix}: ${event.previousState} -> ${event.newState}`;
      return await sendSmtpEmail(c, subject, formatAlertText(event));
    }

    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Encrypts and persists a new alert channel in libSQL.
export async function createAlertChannel(
  id: string,
  type: AlertChannelType,
  name: string,
  config: AlertChannelConfig,
  enabled = true
): Promise<void> {
  const db = await getDatabase();
  const encrypted = await encryptJson(config, `alert_channel:${id}`);
  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO alert_channels (id, type, name, enabled, nonce, ciphertext, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [id, type, name, enabled ? 1 : 0, encrypted.nonce, encrypted.ciphertext, now, now],
  });
}

// Dispatches an alert to every enabled channel and returns the names/types that succeeded.
export async function dispatchAlertToChannels(event: AlertEventPayload): Promise<string[]> {
  const db = await getDatabase();
  const res = await db.execute(
    "SELECT id, type, name, nonce, ciphertext FROM alert_channels WHERE enabled = 1 LIMIT 50"
  );
  const delivered: string[] = [];
  for (const row of res.rows) {
    const id = String(row.id);
    const type = String(row.type) as AlertChannelType;
    const name = String(row.name);
    try {
      const cfg = await decryptJson<AlertChannelConfig>(
        String(row.nonce),
        String(row.ciphertext),
        `alert_channel:${id}`
      );
      const ok = await deliverToChannel(type, cfg, event);
      if (ok) delivered.push(`${type}:${name}`);
    } catch {
      // Never log secrets or crash monitoring when one channel fails.
    }
  }
  return delivered;
}
