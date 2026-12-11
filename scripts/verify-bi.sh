#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d); export BI_ENV_FILE="$work/bi.env"
export COMPOSE_PROJECT_NAME="mis-test-$((16#$(openssl rand -hex 7)))"
ports=$(python3 - <<'PY'
import socket
s=[socket.socket(),socket.socket()]
for x in s: x.bind(('127.0.0.1',0))
print(*(x.getsockname()[1] for x in s))
PY
)
read -r WEB_PORT BI_PORT <<<"$ports"; export WEB_PORT BI_PORT
c=(docker compose -f compose.yaml -f compose.bi.yaml --profile bi)
cleanup() { exec 3>&-; BI_APP_PASSWORD=unused "${c[@]}" down -v --remove-orphans >&2 || :; rm -rf "$work"; }; trap cleanup EXIT
make up
umask 077
for role in READER BRIDGE APP ADMIN ANALYST; do printf 'BI_%s_PASSWORD=A9a%s\n' "$role" "$(openssl rand -hex 32)"; done >"$BI_ENV_FILE"
set -a; source .env; source "$BI_ENV_FILE"; set +a
"${c[@]}" exec -T -w /work -e BI_READER_PASSWORD -e BI_BRIDGE_PASSWORD -e BI_APP_PASSWORD db bash db/bi-init.sh
web="http://$(docker compose port frontend 80)"
owner() { "${c[@]}" exec -T db psql -X -v ON_ERROR_STOP=1 -Atq -U postgres -d mis "$@"; }
sql() { owner -c "$1"; }
real() { local role=$1 pass=$2 database=$3; shift 3; "${c[@]}" exec -T -e PGPASSWORD="$pass" db psql -X -v ON_ERROR_STOP=1 -Atq -h db -U "$role" -d "$database" -c "$1"; }
reader() { real bi_reader "$BI_READER_PASSWORD" clinic_bi "$1"; }
deny() { if "$@" >"$work/denied" 2>&1; then echo 'Forbidden operation succeeded' >&2; exit 1; fi; grep -Eiq 'permission denied|does not exist' "$work/denied" || { cat "$work/denied" >&2; exit 1; }; }
reader 'select count(*) from analytics.clinic_monthly' >/dev/null
reader 'select count(*) from analytics.snapshot' >/dev/null
deny reader 'select * from analytics.capacity_monthly'
deny reader 'select * from analytics.booking_monthly'
real bi_bridge "$BI_BRIDGE_PASSWORD" mis 'select count(*) from bi_publish.clinic_monthly' >/dev/null
real bi_bridge "$BI_BRIDGE_PASSWORD" mis 'select count(*) from bi_publish.snapshot' >/dev/null
real bi_bridge "$BI_BRIDGE_PASSWORD" mis 'select count(*) from bi_publish.snapshot_run' >/dev/null
real bi_bridge "$BI_BRIDGE_PASSWORD" mis 'select count(*) from bi_publish.snapshot_status' >/dev/null
deny real bi_bridge "$BI_BRIDGE_PASSWORD" mis 'select * from bi_publish.capacity_monthly'
deny real bi_bridge "$BI_BRIDGE_PASSWORD" mis 'select * from bi_publish.booking_monthly'
real metabase_app "$BI_APP_PASSWORD" metabase_app 'select 1' >/dev/null
for db in mis metabase_app postgres; do deny real bi_reader "$BI_READER_PASSWORD" "$db" 'select 1'; done
for db in mis clinic_bi; do deny real metabase_app "$BI_APP_PASSWORD" "$db" 'select 1'; done
for q in 'select * from public.patient' 'select public.refresh_monthly_workload(true)' 'delete from bi_publish.snapshot_run' 'select public.lock_result_version(null::uuid)'; do deny real bi_bridge "$BI_BRIDGE_PASSWORD" mis "$q"; done
for q in 'insert into analytics.snapshot(snapshot_id) values (1)' 'create temp table forbidden(x int)' 'create schema forbidden'; do deny reader "$q"; done
[[ $(reader "select string_agg(table_name,',' order by table_name) from information_schema.tables where table_schema='analytics'") == 'clinic_monthly,snapshot' ]]
[[ $(reader "select string_agg(table_name||':'||column_name,',' order by table_name,column_name) from information_schema.columns where table_schema='analytics'") == 'clinic_monthly:booked,clinic_monthly:bookings,clinic_monthly:cancelled,clinic_monthly:completed,clinic_monthly:completed_count,clinic_monthly:completed_minutes,clinic_monthly:current_specialty,clinic_monthly:in_progress,clinic_monthly:is_complete,clinic_monthly:month_start,clinic_monthly:refreshed_at,clinic_monthly:specialty,clinic_monthly:working_minutes,snapshot:age,snapshot:booking_rows,snapshot:capacity_rows,snapshot:clinic_rows,snapshot:current_status,snapshot:refreshed_at,snapshot:schema_version,snapshot:snapshot_id,snapshot:stale,snapshot:status' ]]
login() { curl -fsS -H 'Content-Type: application/json' --data "$(jq -nc --arg l "$1" --arg p "$DEMO_PASSWORD" '{login:$l,password:$p}')" "$web/v1/sessions:login" | jq -er .token; }
rpc() { local token=$1 path=$2; shift 2; curl -sS --max-time 10 -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$web/v1/$path" "$@"; }
refresh() { rpc "$1" analytics:refresh --data '{}'; }
stamp() { jq -er '.refreshedAt // .refreshed_at'; }
admin=$(login admin)
for role in doctor registrar; do token=$(login "$role"); refresh "$token" | jq -e '.code==7' >/dev/null; rpc "$token" analytics/status | jq -e '.code==7' >/dev/null; done
prev=$(rpc "$admin" analytics/status | stamp)
owner < tests/e2e/bi-fixture.sql
count_audit() { sql "select count(*) from audit_entry where action='RefreshAnalytics' and outcome='SUCCESS' and actor_id=(select id from staff where login='admin')"; }
old=$(count_audit)
mkfifo "$work/session"; owner <"$work/session" >"$work/lock" & locker=$!; exec 3>"$work/session"
printf 'BEGIN; SELECT singleton FROM workload_refresh FOR UPDATE;\n\\echo locked\n' >&3
for _ in {1..100}; do grep -qx locked "$work/lock" && break; sleep .1; done; grep -qx locked "$work/lock"
refresh "$admin" >"$work/first" & first=$!
for _ in {1..40}; do [[ $(sql "select exists(select from pg_stat_activity where usename='mis_app' and wait_event_type='Lock')") == t ]] && break; sleep .05; done
refresh "$admin" | jq -e '.code==9' >/dev/null
printf 'COMMIT;\n\\q\n' >&3; exec 3>&-; wait "$locker"; wait "$first"
new=$(stamp <"$work/first"); [[ "$new" != "$prev" && $(count_audit) == $((old+1)) ]]
[[ $(reader "select snapshot_id from analytics.snapshot") == $(sql "select snapshot_id from bi_publish.snapshot_status") ]]
[[ $(reader "select stale from analytics.snapshot") == f ]]
month="(date_trunc('month',now() at time zone 'Europe/Moscow') - interval '1 month')::date"
pred="current_specialty='BI Alpha' and month_start=$month"
clinic=$(reader "select working_minutes::int,completed_minutes::int,completed_count,bookings,cancelled from analytics.clinic_monthly where $pred")
base=$(sql "with s as (select s.* from schedule s join staff d on d.id=s.doctor_id where specialty='BI Alpha' and date_trunc('month',s.starts_at at time zone 'Europe/Moscow')::date=$month), a as (select a.* from appointment a join staff d on d.id=a.doctor_id where d.specialty='BI Alpha' and date_trunc('month',a.starts_at at time zone 'Europe/Moscow')::date=$month) select (select sum(extract(epoch from ends_at-starts_at)/60)::int from s),(select sum(extract(epoch from ends_at-starts_at)/60)::int from a join encounter e on e.appointment_id=a.id where a.status='COMPLETED' and e.closed_at is not null),(select count(*) from a join encounter e on e.appointment_id=a.id where a.status='COMPLETED' and e.closed_at is not null),(select count(*) from a),(select count(*) filter(where status='CANCELLED') from a)")
[[ "$clinic" == '240|60|3|4|1' && "$base" == "$clinic" ]]
[[ $(reader "select (sum(cancelled)::numeric/nullif(sum(bookings),0))=0.25 from analytics.clinic_monthly where $pred") == t ]]
[[ $(reader "select exists(select from analytics.clinic_monthly where current_specialty='BI Alpha' and working_minutes=0)") == t ]]
sql "update schedule set ends_at=ends_at+interval '1 hour' where doctor_id=(select id from staff where login='bi_alpha2'); alter table audit_entry add constraint bi_fail_audit check(action<>'RefreshAnalytics') not valid"
refresh "$admin" | jq -e '.code!=null and .code!=0' >/dev/null
[[ $(rpc "$admin" analytics/status | stamp) == "$new" && $(count_audit) == $((old+1)) && $(reader "select working_minutes::int from analytics.clinic_monthly where $pred") == 240 ]]
sql 'alter table audit_entry drop constraint bi_fail_audit'; refreshed=$(refresh "$admin" | stamp)
[[ "$refreshed" != "$new" && $(reader "select working_minutes::int from analytics.clinic_monthly where $pred") == 300 && $(count_audit) == $((old+2)) ]]
sql "update schedule set ends_at=ends_at-interval '1 hour' where doctor_id=(select id from staff where login='bi_alpha2')"; refresh "$admin" | stamp >/dev/null
echo 'BI isolation, aggregate reconciliation, RBAC, contention and atomic publication passed'
make up-bi
image=$(docker build -q tests/e2e)
browser() { docker run --rm --init --shm-size=512m --network "${COMPOSE_PROJECT_NAME}_default" -e BI_ANALYST_PASSWORD -e BI_ADMIN_PASSWORD -e DEMO_PASSWORD "$image" node bi.mjs "$@"; }
browser create
make up-bi
browser persisted
"${c[@]}" stop metabase
browser schedule
echo 'BI acceptance passed'
