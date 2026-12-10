#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

failed=0

report() {
  printf '%s\n' "$1"
  failed=1
}

check() {
  local dir="$1" pattern="$2" message="$3"
  [ -d "$dir" ] || return 0
  if grep -RInE --include='*.ts' --include='*.tsx' "$pattern" "$dir"; then
    report "$message"
  fi
}

check frontend/src/pages 'from "\.\./(\.\./)*pages/' "pages must not import pages"
check frontend/src/features 'from "\.\./(\.\./)*(features|pages|app)/' \
  "features must not import other features, pages or app"
check frontend/src/entities 'from "\.\./(\.\./)*(features|pages|app)/' \
  "entities must not import features, pages or app"
check frontend/src/shared 'from "\.\./(\.\./)*(features|pages|entities|app)/' \
  "shared must not import entities, features, pages or app"
check frontend/src/pages 'from "\.\./(\.\./)*app/' "pages must not import app"
check frontend/src '(from|import)[[:space:]]+"(@tplatform/|tp/)|require\(["'\''](@tplatform/|tp/)' \
  "source must not import @tplatform/* or tp/* (vendor into shared/effector)"

if [ "$failed" -eq 0 ]; then
  echo "imports: ok"
fi
exit "$failed"
