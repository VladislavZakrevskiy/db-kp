#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."
umask 077

if [[ ! -f .env ]]; then
  echo "seed-large: .env is missing; run make up" >&2
  exit 2
fi

docker compose up -d --wait db >/dev/null
docker compose exec -T -w /work db bash db/init.sh >/dev/null
docker compose exec -T -w /work/db/seeds db psql -X -q -v ON_ERROR_STOP=1 \
  -v showcase_login="${SEED_LOGIN:-}" \
  -U postgres -d mis -f analytics-large.sql

echo "seed-large: done"
