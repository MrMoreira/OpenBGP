import crypto from "node:crypto";

// Encodes raw bytes into URL-safe base64 without "=" padding so tokens and IDs stay clean.
function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

// Decodes URL-safe base64 back into a fresh ArrayBuffer-backed Uint8Array for WebCrypto.
function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const decoded = Buffer.from(padded, "base64");
  const out = new Uint8Array(new ArrayBuffer(decoded.length));
  out.set(decoded);
  return out;
}

// Generates a 256-bit (32-byte) cryptographically random secret string.
export function randomSecret(): string {
  return toBase64Url(crypto.randomBytes(32));
}

// Returns a hex SHA-256 digest of a secret so raw tokens/secrets never sit in the database.
export async function hashSecret(secret: string): Promise<string> {
  return crypto.createHash("sha256").update(secret, "utf8").digest("hex");
}

// Hashes a user password with a per-user random salt using scrypt for safe credential storage.
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

// Verifies a plain-text password against a stored "scrypt$salt$hash" string in constant time.
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// Compares two strings in constant time to prevent timing side-channel leaks.
export function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Loads and imports the 32-byte AES-256-GCM key from DATA_ENCRYPTION_KEY.
async function encryptionKey(): Promise<crypto.webcrypto.CryptoKey> {
  const value = process.env.DATA_ENCRYPTION_KEY;
  if (!value) throw new Error("DATA_ENCRYPTION_KEY_MISSING");
  const raw = fromBase64(value.trim());
  if (raw.length !== 32) throw new Error("DATA_ENCRYPTION_KEY_INVALID");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

// Encrypts a JSON-serializable value with a fresh 12-byte random IV using AES-256-GCM.
export async function encryptJson(
  value: unknown,
  associatedData: string
): Promise<{ nonce: string; ciphertext: string }> {
  const randomIv = crypto.randomBytes(12);
  const nonce = new Uint8Array(new ArrayBuffer(12));
  nonce.set(randomIv);
  const payloadBytes = new TextEncoder().encode(JSON.stringify(value));
  const payload = new Uint8Array(new ArrayBuffer(payloadBytes.length));
  payload.set(payloadBytes);

  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: new TextEncoder().encode(associatedData) },
    await encryptionKey(),
    payload
  );
  return {
    nonce: toBase64Url(nonce),
    ciphertext: toBase64Url(new Uint8Array(encrypted)),
  };
}

// Decrypts an AES-256-GCM payload and parses it back into typed JSON.
export async function decryptJson<T>(
  nonce: string,
  ciphertext: string,
  associatedData: string
): Promise<T> {
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: fromBase64(nonce),
      additionalData: new TextEncoder().encode(associatedData),
    },
    await encryptionKey(),
    fromBase64(ciphertext)
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}
