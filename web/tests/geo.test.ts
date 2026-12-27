import { test } from "node:test";
import assert from "node:assert/strict";
import { extractCode } from "../src/lib/geo.ts";

test("extractCode reads datacenter codes", () => {
  assert.equal(extractCode("gru-1"), "GRU");
  assert.equal(extractCode("Ashburn, US · IAD"), "IAD");
  assert.equal(extractCode("São Paulo, São Paulo, BR"), null);
});
