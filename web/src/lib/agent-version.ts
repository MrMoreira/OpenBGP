// Shared helpers for comparing reported VPS agent versions without extra polling.

export const LATEST_AGENT_VERSION = (process.env.LATEST_AGENT_VERSION ?? "0.3.0")
  .trim()
  .replace(/^v/i, "");

const VERSION_PART_RE = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/i;

function parseSemver(raw: string): [number, number, number] | null {
  const match = VERSION_PART_RE.exec(raw.trim());
  if (!match) return null;
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2] ?? "0", 10),
    Number.parseInt(match[3] ?? "0", 10),
  ];
}

// Returns true if the reported agent version is older than `latest`.
// Empty/unknown versions (pre-0.2.0 agents that do not report agent_version) count as outdated.
export function isAgentOutdated(
  current?: string | null,
  latest: string = LATEST_AGENT_VERSION
): boolean {
  const target = parseSemver(latest);
  if (!target) return false;
  if (!current || !current.trim()) return true;
  const actual = parseSemver(current);
  if (!actual) return true;
  for (let i = 0; i < 3; i += 1) {
    if (actual[i] < target[i]) return true;
    if (actual[i] > target[i]) return false;
  }
  return false;
}
