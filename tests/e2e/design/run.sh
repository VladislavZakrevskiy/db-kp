#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."

SPEC=${1:?usage: bash tests/e2e/design/run.sh <spec.mjs>}
PORT=${FRONTEND_PORT:-4174}
[ -f "tests/e2e/design/$SPEC" ] || { echo "design: нет спеки tests/e2e/design/$SPEC" >&2; exit 2; }

server=
LOG=$(mktemp)
cleanup() {
  if [[ -n ${server:-} ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
  rm -f "$LOG"
}
trap cleanup EXIT

if lsof -ti tcp:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "design: порт $PORT занят" >&2
  exit 2
fi

npm --prefix frontend run build >"$LOG" 2>&1 || { cat "$LOG" >&2; exit 1; }
(cd frontend && exec ./node_modules/.bin/vite preview --host 127.0.0.1 --port "$PORT" --strictPort) >>"$LOG" 2>&1 &
server=$!
for _ in {1..80}; do
  kill -0 "$server" 2>/dev/null || { cat "$LOG" >&2; exit 1; }
  if curl -fsS "http://127.0.0.1:$PORT/" >/dev/null 2>&1; then break; fi
  sleep 0.25
done
curl -fsS "http://127.0.0.1:$PORT/" >/dev/null || { cat "$LOG" >&2; exit 1; }

BASE_URL="http://127.0.0.1:$PORT" node "tests/e2e/design/$SPEC"
