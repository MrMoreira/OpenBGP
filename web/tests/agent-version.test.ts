import test from "node:test";
import assert from "node:assert/strict";
import { isAgentOutdated, LATEST_AGENT_VERSION } from "@/lib/agent-version";

test("isAgentOutdated compares semver cleanly and treats empty/legacy as outdated", () => {
  assert.equal(LATEST_AGENT_VERSION, "0.3.0");
  assert.equal(isAgentOutdated("0.2.0", LATEST_AGENT_VERSION), true);
  assert.equal(isAgentOutdated("0.3.0", LATEST_AGENT_VERSION), false);
  assert.equal(isAgentOutdated("", "0.2.0"), true);
  assert.equal(isAgentOutdated(null, "0.2.0"), true);
  assert.equal(isAgentOutdated(undefined, "0.2.0"), true);
  assert.equal(isAgentOutdated("legacy", "0.2.0"), true);
  assert.equal(isAgentOutdated("0.1.9", "0.2.0"), true);
  assert.equal(isAgentOutdated("v0.1.0", "0.2.0"), true);
  assert.equal(isAgentOutdated("0.2.0", "0.2.0"), false);
  assert.equal(isAgentOutdated("v0.2.0", "v0.2.0"), false);
  assert.equal(isAgentOutdated("0.2.1", "0.2.0"), false);
  assert.equal(isAgentOutdated("1.0.0", "0.2.0"), false);
});
