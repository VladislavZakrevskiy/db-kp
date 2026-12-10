#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

vendor_dir="frontend/src/shared/effector"
registry="$vendor_dir/REGISTRY.md"
failed=0

report() {
  printf '%s\n' "$1"
  failed=1
}

if ! node -e '
const fs = require("fs");
const pkg = JSON.parse(fs.readFileSync("frontend/package.json", "utf8"));
const all = { ...pkg.dependencies, ...pkg.devDependencies };
const leaked = Object.keys(all).filter((name) => name.startsWith("@tplatform/"));
process.exit(leaked.length === 0 ? 0 : 1);
'; then
  report "vendor: @tplatform/* dependencies are forbidden (copy into shared/effector)"
fi

if grep -RInE --include='*.ts' --include='*.tsx' \
  '(from|import)[[:space:]]+"(@tplatform/|tp/)|require\(["'\''](@tplatform/|tp/)' frontend/src; then
  report "vendor: source imports @tplatform/* or tp/*; copy the code into shared/effector"
fi

if [ -d "$vendor_dir" ]; then
  missing_header=""
  while IFS= read -r -d '' file; do
    if ! head -n 20 "$file" | grep -q 'Источник: @tplatform/'; then
      missing_header="$missing_header $file"
    fi
  done < <(find "$vendor_dir" -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.css' \) -print0)
  if [ -n "$missing_header" ]; then
    report "vendor: missing 'Источник: @tplatform/' header in:$missing_header"
  fi

  registry_has_module() {
    local module="$1"
    awk -F'|' -v module="$module" '
      NF > 1 {
        for (i = 1; i <= NF; i++) {
          cell = $i
          gsub(/^[[:space:]`]+|[[:space:]`]+$/, "", cell)
          if (cell == module || cell == module "/" || cell == "shared/effector/" module) {
            found = 1
          }
          if (index(cell, module "/") == 1 || index(cell, "shared/effector/" module "/") == 1) {
            found = 1
          }
        }
      }
      END { exit(found ? 0 : 1) }
    ' "$registry"
  }
  if [ -f "$registry" ]; then
    while IFS= read -r dir; do
      module=$(basename "$dir")
      if ! registry_has_module "$module"; then
        report "vendor: REGISTRY.md has no table cell for shared/effector/$module"
      fi
    done < <(find "$vendor_dir" -mindepth 1 -maxdepth 1 -type d)
  elif find "$vendor_dir" -type f \( -name '*.ts' -o -name '*.tsx' \) | grep -q .; then
    report "vendor: $registry is required when shared/effector contains code"
  fi
fi

if [ "$failed" -eq 0 ]; then
  echo "vendor: ok"
fi
exit "$failed"
