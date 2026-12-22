#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

mode=full
case ${1:-} in
  "") ;;
  --no-db) mode=nodb ;;
  *)
    echo "check-all: unknown argument ${1}" >&2
    exit 2
    ;;
esac
[[ $# -le 1 ]] || { echo "check-all: too many arguments" >&2; exit 2; }

need() {
  command -v "$1" >/dev/null 2>&1 || { echo "check: $1 is required" >&2; exit 2; }
}
need docker
need npm
need node
need go
[[ -f .env ]] || { echo "check: .env is missing; run make check" >&2; exit 2; }

docker compose config -q

make -s lint
bash scripts/check-backend-layers.sh
bash scripts/check-imports.sh

(
  cd frontend
  npm ci --no-audit --no-fund
  npm run typecheck
  npm run lint
  npm test -- --run
  npm run build
)
CHECK_BUNDLE_SKIP_BUILD=1 bash scripts/check-bundle.sh

bash scripts/check-ui.sh
node scripts/contrast.mjs
bash scripts/check-vendor.sh

bash5=0
if [[ ${BASH_VERSINFO[0]:-0} -ge 5 ]]; then bash5=1; fi
while IFS= read -r file; do
  if [[ $bash5 -eq 0 && $file == *db/checks/concurrency.sh ]]; then continue; fi
  bash -n "$file"
done < <(find scripts db tests -name '*.sh' -type f)

if command -v shellcheck >/dev/null 2>&1; then
  shellcheck -P SCRIPTDIR scripts/*.sh db/*.sh tests/e2e/*.sh tests/perf/*.sh
fi
if command -v hadolint >/dev/null 2>&1; then
  hadolint backend/Dockerfile frontend/Dockerfile tests/e2e/Dockerfile
fi

if [[ $mode == full ]]; then
  need jq
  gotest=${GOTEST_JSON:-/tmp/db-kp-gotest.json}
  export GOTEST_JSON=$gotest
  status=0
  bash scripts/check.sh api || status=$?
  [[ -s $gotest ]] || { echo "check: no test output at $gotest" >&2; exit 1; }
  jq -r 'select(.Action=="fail" and .Test != null) | "FAIL \(.Package) \(.Test)"' "$gotest" >&2 || true
  printf 'check: %s passed, %s skipped (%s)\n' \
    "$(jq -s -r '[.[] | select(.Action=="pass" and .Test != null)] | length' "$gotest")" \
    "$(jq -s -r '[.[] | select(.Action=="skip" and .Test != null)] | length' "$gotest")" \
    "$gotest"
  jq -s -e '[.[] | select(.Action=="skip" and .Test != null)] | length == 0' "$gotest" >/dev/null \
    || { echo "check: a test was skipped; the domain checks did not run" >&2; exit 1; }
  jq -s -e '[.[] | select(.Action=="fail")] | length == 0' "$gotest" >/dev/null || exit 1
  [[ $status -eq 0 ]] || exit "$status"
fi

echo "check: ok"
