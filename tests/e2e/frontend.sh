#!/usr/bin/env bash
# Frontend fast lane: vite preview + перехваченный API (Playwright Test, проект fast).
# Чужой listener на порту не убивается: берём первый свободный порт из диапазона.
set -euo pipefail
cd "$(dirname "$0")/../.."
START_PORT=${FRONTEND_PORT:-4174}
ARTIFACTS="$PWD/tests/e2e/artifacts"
LOG=$(mktemp)
PREVIEW_PID=
cleanup() {
  trap - EXIT
  if [ -n "${PREVIEW_PID:-}" ]; then
    kill "$PREVIEW_PID" 2>/dev/null || true
  fi
  rm -f "$LOG"
}
trap cleanup EXIT

PORT=""
for candidate in $(seq "$START_PORT" $((START_PORT + 20))); do
  if ! lsof -ti tcp:"$candidate" -sTCP:LISTEN >/dev/null 2>&1; then
    PORT=$candidate
    break
  fi
done
[ -n "$PORT" ] || { echo "Нет свободного порта в диапазоне $START_PORT..$((START_PORT + 20))" >&2; exit 1; }

npm --prefix frontend run build >"$LOG" 2>&1 || { cat "$LOG" >&2; exit 1; }

(cd frontend && exec ./node_modules/.bin/vite preview --host 127.0.0.1 --port "$PORT" --strictPort) >>"$LOG" 2>&1 &
PREVIEW_PID=$!

ready=0
for _ in $(seq 1 120); do
  if curl -fsS "http://127.0.0.1:$PORT/" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 0.25
done
[ "$ready" = 1 ] || { cat "$LOG" >&2; exit 1; }

rm -rf "$ARTIFACTS"
mkdir -p "$ARTIFACTS"

# Браузер пинится версией @playwright/test; install идемпотентен.
(cd tests/e2e && npx playwright install chromium >/dev/null 2>&1 || true)

cd tests/e2e
BASE_URL="http://127.0.0.1:$PORT" \
E2E_ARTIFACTS="$ARTIFACTS" \
E2E_RUN_ID="run-$(date +%s)" \
npx playwright test --project=fast scenarios/session.spec.ts

test -f "$ARTIFACTS/report.json" || { echo "report.json не создан" >&2; exit 1; }
test -f "$ARTIFACTS/junit.xml" || { echo "junit.xml не создан" >&2; exit 1; }
echo "Frontend fast lane: $ARTIFACTS/report.json"
