import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Resolves "@/..." TypeScript path aliases, extensionless relative ".ts" imports,
// and Next.js subpath imports ("next/headers") for Node test runs.
const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcRoot = path.join(webRoot, "src");

function resolveFileCandidate(basePath) {
  for (const candidate of [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    path.join(basePath, "index.ts"),
  ]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  // Rewrite extensionless Next.js subpath imports for strict Node ESM resolution.
  if (specifier === "next/headers" || specifier === "next/navigation") {
    return nextResolve(`${specifier}.js`, context);
  }

  // Rewrite "@/..." imports into absolute file URLs under web/src/.
  if (specifier.startsWith("@/")) {
    const resolved = resolveFileCandidate(path.join(srcRoot, specifier.slice(2)));
    if (resolved) return { url: resolved, shortCircuit: true };
  }

  // Rewrite extensionless relative imports inside web/src/ or web/tests/ to their ".ts" files.
  if (
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    context.parentURL &&
    context.parentURL.startsWith("file://")
  ) {
    const parentDir = path.dirname(fileURLToPath(context.parentURL));
    const resolved = resolveFileCandidate(path.resolve(parentDir, specifier));
    if (resolved) return { url: resolved, shortCircuit: true };
  }

  return nextResolve(specifier, context);
}
