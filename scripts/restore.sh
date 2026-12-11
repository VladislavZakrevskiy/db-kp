#!/usr/bin/env bash
set -euo pipefail
export PGUSER=postgres
work=$(mktemp -d); restored="mis_restore_${BASHPID}"
trap 'dropdb --if-exists "$restored"; rm -rf "$work"' EXIT
psql -X -v ON_ERROR_STOP=1 -d mis -c 'SELECT public.refresh_monthly_workload(true);'
if [[ -n ${DUMP_FILE:-} ]]; then
  [[ -r $DUMP_FILE ]] || { echo "restore: cannot read $DUMP_FILE" >&2; exit 2; }
  cp "$DUMP_FILE" "$work/source.dump"
else
  pg_dump -Fc -d mis -f "$work/source.dump"
fi
createdb "$restored"
pg_restore --exit-on-error -d "$restored" "$work/source.dump"
snapshot() {
  local db=$1 table
  for table in patient staff schedule appointment encounter record_version prescription referral result_version result_review audit_entry mv_monthly_workload; do
    printf '%s\n' "$table"
    psql -XAtq -v ON_ERROR_STOP=1 -d "$db" -c "SELECT to_jsonb(t)::text FROM public.$table t ORDER BY to_jsonb(t)::text COLLATE \"C\";"
  done
}
snapshot mis > "$work/before"; snapshot "$restored" > "$work/after"
cmp "$work/before" "$work/after"
printf 'Совпадают все строки 11 предметных таблиц и месячной сводки: '; sha256sum "$work/after" | cut -d' ' -f1
