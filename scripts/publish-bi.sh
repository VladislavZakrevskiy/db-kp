#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."

db_psql() {
  if [[ -n ${PGHOST:-} ]]; then
    psql -X -v ON_ERROR_STOP=1 -U postgres -d mis "$@"
  else
    docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d mis "$@"
  fi
}

if ! out=$(db_psql -At -F '|' \
  -c "SELECT bi_publish.publish_snapshot(NULL);" \
  -c "SELECT snapshot_id, status, age FROM bi_publish.snapshot;"); then
  echo 'publish-bi: SQL publication failed' >&2
  exit 1
fi

row=$(printf '%s\n' "$out" | tail -n 1)
IFS='|' read -r snapshot_id status age <<<"$row"

if [[ -z ${snapshot_id:-} || -z ${status:-} || -z ${age:-} ]]; then
  echo 'publish-bi: bi_publish.snapshot returned no snapshot_id/status/age' >&2
  exit 1
fi

case $status in
  OK | EMPTY) rc=0 ;;
  PARTIAL | FAILED) rc=2 ;;
  *)
    echo "publish-bi: unexpected snapshot status '$status'" >&2
    rc=1
    ;;
esac

printf 'publish-bi: snapshot_id=%s status=%s age=%s\n' "$snapshot_id" "$status" "$age"
exit "$rc"
