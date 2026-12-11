// Fails when a language file has missing or extra keys compared to en.json.
// Works from any directory: node web/scripts/check-languages.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "languages");

const flat = (o, p = "") =>
  Object.entries(o).flatMap(([k, v]) =>
    k === "_meta" ? [] : v && typeof v === "object" ? flat(v, `${p}${k}.`) : [`${p}${k}`]
  );

const load = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));

if (!files.includes("en.json")) {
  console.error("❌ en.json (the default language) is missing");
  process.exit(1);
}

const base = new Set(flat(load("en.json")));
let failed = false;

for (const f of files.filter((f) => f !== "en.json")) {
  const data = load(f);
  const keys = new Set(flat(data));
  const missing = [...base].filter((k) => !keys.has(k));
  const extra = [...keys].filter((k) => !base.has(k));
  const metaOk = data._meta && typeof data._meta.name === "string";

  if (missing.length || extra.length || !metaOk) {
    failed = true;
    console.error(
      `❌ ${f}\n  missing: ${missing.join(", ") || "-"}\n  extra: ${extra.join(", ") || "-"}\n  _meta.name: ${metaOk ? "ok" : "missing"}`
    );
  } else {
    console.log(`✅ ${f}`);
  }
}

process.exit(failed ? 1 : 0);
