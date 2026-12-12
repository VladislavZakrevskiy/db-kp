#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "${CHECK_BUNDLE_SKIP_BUILD:-0}" != "1" ]; then
  build_log=$(mktemp)
  if ! npm --prefix frontend run build >"$build_log" 2>&1; then
    cat "$build_log" >&2
    rm -f "$build_log"
    exit 1
  fi
  rm -f "$build_log"
fi

node - <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const { gzipSync } = require("node:zlib");
const dist = "frontend/dist";
const manifest = JSON.parse(fs.readFileSync(path.join(dist, ".vite/manifest.json"), "utf8"));
const entries = Object.keys(manifest).filter(key => manifest[key].isEntry);
const routes = Object.keys(manifest).filter(key => manifest[key].isDynamicEntry);
if (!entries.length || !routes.length) throw new Error("Missing SPA entry or lazy routes");

const sizes = new Map();
for (const name of fs.readdirSync(path.join(dist, "assets"), {recursive: true})) {
  if (!/\.(css|js)$/.test(name)) continue;
  const key = `assets/${name}`;
  sizes.set(key, gzipSync(fs.readFileSync(path.join(dist, key)), {level: 9}).length);
}

// Each page starts cold: shared chunks, including their styles, count once.
function dependencies(roots) {
  const files = new Set();
  function visit(key) {
    const chunk = manifest[key];
    if (files.has(chunk.file)) return;
    files.add(chunk.file);
    for (const style of chunk.css ?? []) files.add(style);
    for (const imported of chunk.imports ?? []) visit(imported);
  }
  roots.forEach(visit);
  return files;
}

function budget(label, files, jsLimit, cssLimit) {
  const totals = {js: 0, css: 0};
  for (const file of files) {
    if (!sizes.has(file)) throw new Error(`Missing bundle asset: ${file}`);
    totals[path.extname(file).slice(1)] += sizes.get(file);
  }
  const fail = totals.js > jsLimit * 1024 || totals.css > cssLimit * 1024;
  const row = Object.entries(totals).map(([type, size]) =>
    `${type} ${(size / 1024).toFixed(2)}/${type === "js" ? jsLimit : cssLimit} KB`);
  console.log(`bundle: ${fail ? "FAIL" : "ok"} ${label} (${row.join(", ")} gzip)`);
  if (fail) process.exitCode = 1;
}
budget("entry", dependencies(entries), 145, 42);
for (const route of routes) {
  budget(route, dependencies([...entries, route]), 285, 42);
}
budget("total", sizes.keys(), 330, 45);
NODE
