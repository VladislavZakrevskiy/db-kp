#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
new_test_database core
sql -q -f checks/migration.sql
bash init.sh
sql -q -f checks/integrity.sql -f checks/privileges.sql -f checks/idempotency.sql -f checks/workload.sql -f checks/indexes.sql \
 -f checks/portal_iam.sql -f checks/portal_booking.sql -f checks/portal_analytics.sql \
 -f checks/analytics_services.sql \
 -f lab/queries.sql -f checks/analytics.sql -f checks/metrics.sql -f checks/history.sql -f checks/publication.sql || exit 1
bash checks/concurrency.sh || exit 1
bash checks/import-schedule.sh || exit 1
revision=${EVIDENCE_REVISION:-${GIT_SHA:-unknown}}
generated=$(sql -qAt -c "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
checksum=$(sql -qAt -c "SELECT coalesce(md5(string_agg(name||':'||coalesce(checksum,''),',' ORDER BY name)),'') FROM mis_schema_migration")
csv="COPY (SELECT * FROM v_monthly_workload ORDER BY month_start,doctor_id) TO STDOUT WITH CSV HEADER"
workload() { printf '# revision=%s, schema_checksum=%s, generated_at=%s\n' "$revision" "$checksum" "$generated"; sql -q -c "$csv"; }
evidence=${EVIDENCE_DIR:-}
if [[ -z $evidence ]]; then d=$(dirname "$0")/evidence; if [[ -d $d && -w $d ]]; then evidence=$d; fi; fi
if [[ -n $evidence ]]; then
 mkdir -p "$evidence"
 workload > "$evidence/workload.csv"
 echo "workload.csv: $evidence/workload.csv" >&2
elif [[ -n ${ARTIFACT_DIR:-} ]]; then
 mkdir -p "$ARTIFACT_DIR"
 workload > "$ARTIFACT_DIR/workload.csv"
 echo "workload.csv: $ARTIFACT_DIR/workload.csv" >&2
else
 workload
fi
if [[ -n $evidence ]]; then EVIDENCE_DIR=$evidence bash verify-indexes.sh || exit 1; else bash verify-indexes.sh || exit 1; fi
printf 'PASS: migration, integrity, privileges, idempotency, workload, indexes, rollback, lab queries, views/windows, canonical metrics, append-only history, curated mart, snapshot, atomicity and competing transactions\n'
