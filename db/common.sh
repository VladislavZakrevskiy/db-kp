#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
: "${DATABASE_URL:?DATABASE_URL must connect as the database owner}"

sql() {
  psql -X -v ON_ERROR_STOP=1 "$DATABASE_URL" "$@"
}
