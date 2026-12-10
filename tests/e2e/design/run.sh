#!/usr/bin/env bash
# Дизайн-спеки на фикстурах: без Docker, без БД, без живого API.
# Собирает frontend, поднимает vite preview, запускает один spec и гасит процессы.
# Один прогон за раз: занятый порт — ошибка, а не тихая подмена сервера.
set -euo pipefail
cd "$(dirname "$0")/../../.."

SPEC=${1:?usage: bash tests/e2e/design/run.sh <spec.mjs>}
PORT=${FRONTEND_PORT:-4174}
[ -f "tests/e2e/design/$SPEC" ] || { echo "design: нет спеки tests/e2e/design/$SPEC" >&2; exit 2; }

LOG=$(mktemp)
port_pids() { lsof -ti tcp:"$PORT" -sTCP:LISTEN 2>/dev/null || true; }
cleanup() {
  trap - EXIT
  pids=$(port_pids)
  [ -z "$pids" ] || kill $pids 2>/dev/null || true
  rm -f "$LOG"
}
trap cleanup EXIT

if [ -n "$(port_pids)" ]; then
  echo "design: порт $PORT занят; дождитесь прошлого прогона или задайте FRONTEND_PORT" >&2
  exit 2
fi

npm --prefix frontend run build >"$LOG" 2>&1 || { cat "$LOG" >&2; exit 1; }
(cd frontend && exec ./node_modules/.bin/vite preview --host 127.0.0.1 --port "$PORT" --strictPort) >>"$LOG" 2>&1 &
for _ in {1..80}; do
  if curl -fsS "http://127.0.0.1:$PORT/" >/dev/null 2>&1; then break; fi
  sleep 0.25
done
curl -fsS "http://127.0.0.1:$PORT/" >/dev/null || { cat "$LOG" >&2; exit 1; }

BASE_URL="http://127.0.0.1:$PORT" node "tests/e2e/design/$SPEC"
