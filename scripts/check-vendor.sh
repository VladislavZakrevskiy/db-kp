#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

node -e '
const { dependencies, devDependencies } = require("./frontend/package.json");
for (const name of Object.keys({ ...dependencies, ...devDependencies })) {
  if (name.startsWith("@tplatform/")) {
    console.error("vendor: forbidden dependency", name);
    process.exit(1);
  }
}
'

if grep -RInE --include='*.ts' --include='*.tsx' \
  '(from|import)[[:space:]]+"(@tplatform/|tp/)|require\(["'\''](@tplatform/|tp/)' frontend/src; then
  echo "vendor: forbidden import" >&2
  exit 1
fi
echo "vendor: ok"
