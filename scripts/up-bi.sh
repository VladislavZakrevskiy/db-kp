#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."
umask 077

secrets=${BI_ENV_FILE:-.env.bi}
if [[ ! -e $secrets ]]; then
  tmp=$(mktemp "$secrets.XXXXXX")
  trap 'rm -f "$tmp"' EXIT

  for role in READER BRIDGE APP ADMIN ANALYST; do
    printf 'BI_%s_PASSWORD=%s\n' "$role" "A9a$(openssl rand -hex 32)"
  done >"$tmp"
  ln "$tmp" "$secrets" || test -f "$secrets"
fi

set -a
# shellcheck source=/dev/null
source "$secrets"
set +a

compose=(docker compose -f compose.yaml -f compose.bi.yaml --profile bi)
"${compose[@]}" up -d --wait db
"${compose[@]}" exec -T -w /work db bash db/init.sh
"${compose[@]}" exec -T -w /work \
  -e BI_READER_PASSWORD \
  -e BI_BRIDGE_PASSWORD \
  -e BI_APP_PASSWORD \
  db bash db/bi-init.sh
"${compose[@]}" up -d --build frontend metabase

METABASE_URL="http://$("${compose[@]}" port metabase 3000)"
export METABASE_URL

ready=0
for ((i = 0; i < 180; i++)); do
  if curl -fsS --max-time 2 "$METABASE_URL/api/health" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done

if [[ $ready -ne 1 ]]; then
  echo "up-bi: Metabase did not become healthy at $METABASE_URL within 180s" >&2
  exit 1
fi

python3 scripts/bi-bootstrap.py
