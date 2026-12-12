#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1:?}
nonce=$(openssl rand -hex 7)
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-mis-test-$((16#$nonce))}" WEB_PORT=0
set -a
# shellcheck source=/dev/null
source .env
set +a
compose=(docker compose)
trap '"${compose[@]}" down -v --remove-orphans >&2' EXIT
"${compose[@]}" up -d --wait db
db() { "${compose[@]}" exec -T -w /work db "$@"; }
initialize() { db bash db/init.sh; }
verify_db() { db bash db/verify.sh; }
verify_api() {
  command -v jq >/dev/null 2>&1 || { echo "verify-api: jq is required" >&2; return 2; }
  local out=${GOTEST_JSON:-/tmp/db-kp-gotest.json}
  mkdir -p "$(dirname "$out")"
  : >"$out"
  local status=0
  # Fault injection revokes and restores mis_app privileges in the shared DB.
  # Isolate test packages; concurrent transactions inside each test still race.
  docker run --rm --network "${COMPOSE_PROJECT_NAME}_default" \
    -v "$PWD/backend:/src:ro" -w /src \
    -e DATABASE_URL="postgresql://mis_app:$MIS_DB_PASSWORD@db/mis" \
    -e TEST_DATABASE_URL="postgresql://postgres:$OWNER_PASSWORD@db/mis" \
    -e IAM_TEST_DATABASE_URL="postgresql://postgres:$OWNER_PASSWORD@db/mis" \
    -e DEMO_PASSWORD -e TOKEN_SECRET \
    "golang:$(awk '/^go /{print $2;exit}' backend/go.mod)" \
    sh -c "go test -p 1 -json -count=1 ./..." >"$out" 2>"$out.err" || status=$?
  cat "$out.err" >&2 || true
  [[ -s $out ]] || { echo "verify-api: no test output at $out" >&2; return 1; }
  jq -r 'select(.Action=="fail" and .Test != null) | "FAIL \(.Package) \(.Test)"' "$out" >&2 || true
  jq -s -e '[.[] | select(.Action=="skip" and .Test != null)] | length == 0' "$out" >/dev/null \
    || { echo "verify-api: a test was skipped; evidence is missing" >&2; return 1; }
  jq -s -e '[.[] | select(.Action=="fail")] | length == 0' "$out" >/dev/null \
    || { echo "verify-api: a test failed" >&2; return 1; }
  jq -s -e '[.[] | select(.Action=="pass" and .Test=="TestClinicTransactions")] | length == 1' "$out" >/dev/null \
    || { echo "verify-api: TestClinicTransactions did not run" >&2; return 1; }
  printf 'verify-api: %s passed, %s skipped (%s)\n' \
    "$(jq -s -r '[.[] | select(.Action=="pass" and .Test != null)] | length' "$out")" \
    "$(jq -s -r '[.[] | select(.Action=="skip" and .Test != null)] | length' "$out")" "$out"
  return "$status"
}
serve() {
  "${compose[@]}" up -d --build --wait backend frontend
  BASE_URL="http://$("${compose[@]}" port frontend 80)"
  export BASE_URL
  for _ in {1..60}; do
    if curl -fsS "$BASE_URL/v1/readyz"; then return; fi
    sleep 1
  done
  return 1
}
restore() { "${compose[@]}" stop backend; db bash -s < scripts/restore.sh; }
# Registration limits are scoped to a client network. Keep the two independent
# clinics on fresh volumes instead of weakening throttling for acceptance.
ui() {
  serve
  bash tests/e2e/run.sh
  env -u COMPOSE_PROJECT_NAME bash scripts/check.sh extension
}
case "$mode" in
 db) verify_db;;
 indexes) "${compose[@]}" exec -T -w /work -e PERF_DAYS="${PERF_DAYS:-30}" db bash db/verify-indexes.sh;;
 api) initialize; verify_api;; ui) initialize; ui;;
 extension) initialize; serve; bash tests/e2e/run.sh extension-suite.mjs; restore;;
 restore) initialize; restore;;
 quality) verify_db; initialize; verify_api; ui; restore;;
 perf) db bash db/seed-perf.sh; serve; bash tests/perf/run.sh;;
 *) exit 2;;
esac
