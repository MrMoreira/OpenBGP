// Supported account registration policies controlled by administrators:
// - "open": anyone can register a new account directly
// - "invite": registration requires a valid one-time invite code
// - "disabled": self-registration is off; only admins can create user accounts
export type RegistrationMode = "open" | "invite" | "disabled";

const VALID_MODES = new Set<RegistrationMode>(["open", "invite", "disabled"]);

// Normalizes a string into a valid RegistrationMode, defaulting safely to "invite".
export function normalizeRegistrationMode(value: unknown): RegistrationMode {
  if (typeof value === "string" && VALID_MODES.has(value as RegistrationMode)) {
    return value as RegistrationMode;
  }
  return "invite";
}

// Validates email format and length for user accounts.
export function isValidEmail(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim().toLowerCase();
  if (trimmed.length < 5 || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

// Validates password strength (minimum 10 characters, maximum 128).
export function isValidPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 10 && value.length <= 128;
}

// Validates optional VPS location label (e.g. "us-east", "gru-1", "fra-2").
export function isValidLocation(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length > 100) return false;
  // Letters of any alphabet and commas, so "City, State, CC" is accepted.
  return /^[\p{L}\p{M}0-9 ._,·-]*$/u.test(value);
}
