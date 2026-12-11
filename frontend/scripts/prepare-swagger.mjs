import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const frontend = resolve(here, "..");
const repo = resolve(frontend, "..");
const dist = resolve(frontend, "node_modules", "swagger-ui-dist");
const target = resolve(frontend, "public", "swagger");

await mkdir(target, { recursive: true });
for (const file of [
  "swagger-ui.css",
  "swagger-ui-bundle.js",
  "swagger-ui-standalone-preset.js",
]) {
  await copyFile(resolve(dist, file), resolve(target, file));
}
try {
  await copyFile(resolve(repo, "openapi", "mis.json"), resolve(frontend, "public", "openapi.json"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
