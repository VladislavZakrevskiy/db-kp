#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

ENTRY_LIMIT_KB=145
JS_LIMIT_KB=285
CSS_LIMIT_KB=42

if [ "${CHECK_BUNDLE_SKIP_BUILD:-0}" != "1" ]; then
  build_log=$(mktemp)
  if ! npm --prefix frontend run build >"$build_log" 2>&1; then
    cat "$build_log" >&2
    rm -f "$build_log"
    exit 1
  fi
  rm -f "$build_log"
fi

ENTRY_LIMIT_KB="$ENTRY_LIMIT_KB" JS_LIMIT_KB="$JS_LIMIT_KB" CSS_LIMIT_KB="$CSS_LIMIT_KB" node - <<'NODE'
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const limits = {
  entry: Number(process.env.ENTRY_LIMIT_KB),
  js: Number(process.env.JS_LIMIT_KB),
  css: Number(process.env.CSS_LIMIT_KB),
};
const assets = path.join("frontend", "dist", "assets");
const gzip = (file) => zlib.gzipSync(fs.readFileSync(file), { level: 9 }).length / 1024;

let js = 0;
let css = 0;
let entry = 0;
const rows = [];
for (const name of fs.readdirSync(assets)) {
  if (!name.endsWith(".js") && !name.endsWith(".css")) {
    continue;
  }
  const size = gzip(path.join(assets, name));
  rows.push([name, size]);
  if (name.endsWith(".js")) {
    js += size;
    if (name.startsWith("index-")) {
      entry = Math.max(entry, size);
    }
  } else {
    css += size;
  }
}
rows.sort((a, b) => b[1] - a[1]);

const kb = (value) => value.toFixed(1);
const problems = [];
if (entry > limits.entry) {
  problems.push(`entry ${kb(entry)} KB > ${limits.entry} KB`);
}
if (js > limits.js) {
  problems.push(`js total ${kb(js)} KB > ${limits.js} KB`);
}
if (css > limits.css) {
  problems.push(`css total ${kb(css)} KB > ${limits.css} KB`);
}

if (problems.length > 0) {
  console.error(`bundle: FAIL (${problems.join("; ")})`);
  console.error(rows.slice(0, 5).map(([name, size]) => `  ${name} ${kb(size)} KB`).join("\n"));
  process.exit(1);
}

console.log(
  `bundle: ok (entry ${kb(entry)}/${limits.entry} KB, js ${kb(js)}/${limits.js} KB, css ${kb(css)}/${limits.css} KB gzip)`,
);
NODE
