#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
[[ -f .env ]] || { echo "seed-large: .env is missing; run make up" >&2; exit 2; }
set -a; source .env; set +a
docker compose up -d --wait db >/dev/null
docker compose exec -T -w /work db bash db/init.sh >/dev/null
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -v demo_password="$DEMO_PASSWORD" \
  -U postgres -d mis -f - < db/seeds/analytics-large.sql
echo "seed-large: done"
