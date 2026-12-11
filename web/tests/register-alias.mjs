import { register } from "node:module";

// Registers the "@/*" and extensionless TypeScript resolver before running Node tests.
register("./resolve-alias.mjs", import.meta.url);
