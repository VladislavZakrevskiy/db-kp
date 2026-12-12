#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
: "${BI_READER_PASSWORD:?}" "${BI_BRIDGE_PASSWORD:?}" "${BI_APP_PASSWORD:?}"
export BI_READER_PASSWORD BI_BRIDGE_PASSWORD BI_APP_PASSWORD
mis=$(sql -Atqc 'SELECT current_database()')
port=$(sql -Atqc 'SHOW port')

sql -q -f - <<'SQL'
\getenv reader_pw BI_READER_PASSWORD
\getenv bridge_pw BI_BRIDGE_PASSWORD
\getenv app_pw BI_APP_PASSWORD
SELECT current_database() AS mis, current_setting('port') AS port \gset
-- Database ACLs have no DENY: remove ambient CONNECT/TEMP even on maintenance DBs.
-- This is a dedicated cluster, not a provisioning script for a shared Postgres service.
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC',datname) FROM pg_database WHERE datallowconn \gexec
GRANT CONNECT ON DATABASE :"mis" TO mis_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO mis_app;
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L',r,p) FROM (VALUES
 ('bi_reader', :'reader_pw'),('bi_bridge', :'bridge_pw'),('metabase_app', :'app_pw')) AS roles(r,p)
WHERE NOT EXISTS(SELECT FROM pg_roles WHERE rolname=r) \gexec
SELECT format('ALTER ROLE %I PASSWORD %L',r,p) FROM (VALUES
 ('bi_reader', :'reader_pw'),('bi_bridge', :'bridge_pw'),('metabase_app', :'app_pw')) AS roles(r,p) \gexec
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('bi_reader','bi_bridge','metabase_app') AND
 (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls OR NOT rolcanlogin)) OR EXISTS
 (SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname IN ('bi_reader','bi_bridge','metabase_app'))
 THEN RAISE EXCEPTION 'Unsafe existing BI role'; END IF;
END $$;
SELECT format('CREATE DATABASE %I OWNER %I TEMPLATE template0 ALLOW_CONNECTIONS false',d,o) FROM
 (VALUES ('clinic_bi',current_user::text), ('metabase_app','metabase_app')) dbs(d,o)
 WHERE NOT EXISTS(SELECT FROM pg_database WHERE datname=d) \gexec
REVOKE ALL ON DATABASE clinic_bi, metabase_app FROM PUBLIC;
GRANT CONNECT ON DATABASE clinic_bi TO bi_reader;
GRANT CONNECT ON DATABASE :"mis" TO bi_bridge;
GRANT USAGE ON SCHEMA bi_publish TO bi_bridge;
REVOKE ALL ON bi_publish.capacity_monthly, bi_publish.booking_monthly FROM bi_bridge;
REVOKE ALL ON bi_publish.booking_daily_snapshot, bi_publish.patient_flow_monthly_snapshot,
 bi_publish.service_performance_monthly_snapshot, bi_publish.course_progress_monthly_snapshot,
 bi_publish.result_queue_daily_snapshot, bi_publish.result_turnaround_monthly_snapshot FROM bi_bridge;
GRANT SELECT ON bi_publish.clinic_monthly, bi_publish.snapshot, bi_publish.snapshot_run,
 bi_publish.service_performance_monthly, bi_publish.course_progress_monthly,
 bi_publish.snapshot_status, bi_publish.doctor_monthly, bi_publish.booking_daily,
 bi_publish.patient_flow_monthly, bi_publish.result_queue_daily,
 bi_publish.result_turnaround_monthly TO bi_bridge;
ALTER DATABASE clinic_bi ALLOW_CONNECTIONS true;
ALTER DATABASE metabase_app ALLOW_CONNECTIONS true;
\connect clinic_bi
BEGIN;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS postgres_fdw;
CREATE SCHEMA IF NOT EXISTS analytics;
CREATE SERVER IF NOT EXISTS mis_publication FOREIGN DATA WRAPPER postgres_fdw OPTIONS (host 'db', port :'port', dbname :'mis', updatable 'false');
ALTER SERVER mis_publication OPTIONS (SET host 'db');
CREATE USER MAPPING IF NOT EXISTS FOR bi_reader SERVER mis_publication OPTIONS (user 'bi_bridge', password :'bridge_pw');
ALTER USER MAPPING FOR bi_reader SERVER mis_publication OPTIONS (SET password :'bridge_pw');
DROP FOREIGN TABLE IF EXISTS analytics.capacity_monthly;
DROP FOREIGN TABLE IF EXISTS analytics.booking_monthly;
DROP FOREIGN TABLE IF EXISTS analytics.clinic_monthly;
DROP FOREIGN TABLE IF EXISTS analytics.snapshot;
CREATE FOREIGN TABLE analytics.clinic_monthly (
 month_start date, specialty text, current_specialty text, working_minutes numeric, completed_minutes numeric,
 completed_count numeric, bookings numeric, booked numeric, in_progress numeric, completed numeric, cancelled numeric,
 is_complete boolean, refreshed_at timestamptz
) SERVER mis_publication OPTIONS (schema_name 'bi_publish',table_name 'clinic_monthly');
CREATE FOREIGN TABLE analytics.snapshot (
 snapshot_id bigint, refreshed_at timestamptz, age interval, stale boolean, current_status text, status text,
 schema_version integer, capacity_rows bigint, booking_rows bigint, clinic_rows bigint
) SERVER mis_publication OPTIONS (schema_name 'bi_publish',table_name 'snapshot');
DROP FOREIGN TABLE IF EXISTS analytics.doctor_monthly;
DROP FOREIGN TABLE IF EXISTS analytics.booking_daily;
DROP FOREIGN TABLE IF EXISTS analytics.patient_flow_monthly;
DROP FOREIGN TABLE IF EXISTS analytics.result_queue_daily;
DROP FOREIGN TABLE IF EXISTS analytics.result_turnaround_monthly;
DROP FOREIGN TABLE IF EXISTS analytics.service_performance_monthly;
DROP FOREIGN TABLE IF EXISTS analytics.course_progress_monthly;
CREATE FOREIGN TABLE analytics.service_performance_monthly (
 month_start date, patients bigint, performances bigint
) SERVER mis_publication OPTIONS (schema_name 'bi_publish',table_name 'service_performance_monthly');
CREATE FOREIGN TABLE analytics.course_progress_monthly (
 month_start date, performed boolean, cancelled boolean, patients bigint, courses bigint, steps bigint
) SERVER mis_publication OPTIONS (schema_name 'bi_publish',table_name 'course_progress_monthly');
CREATE FOREIGN TABLE analytics.doctor_monthly (
 doctor_id uuid, doctor_name text, current_specialty text, month_start date,
 working_minutes numeric, completed_minutes numeric, completed_count bigint, bookings bigint,
 booked bigint, in_progress bigint, completed bigint, cancelled bigint, utilization numeric,
 delta numeric, is_complete boolean, refreshed_at timestamptz
) SERVER mis_publication OPTIONS (schema_name 'bi_publish',table_name 'doctor_monthly');
CREATE FOREIGN TABLE analytics.booking_daily (
 snapshot_id bigint, day date, current_specialty text, event text, event_count bigint
) SERVER mis_publication OPTIONS (schema_name 'bi_publish',table_name 'booking_daily');
CREATE FOREIGN TABLE analytics.patient_flow_monthly (
 snapshot_id bigint, month_start date, specialty text, is_complete boolean, visits bigint,
 patients bigint, first_visits bigint, repeat_visits bigint, median_gap_days numeric
) SERVER mis_publication OPTIONS (schema_name 'bi_publish',table_name 'patient_flow_monthly');
CREATE FOREIGN TABLE analytics.result_queue_daily (
 snapshot_id bigint, day date, current_specialty text, study text, pending_count bigint,
 median_age_hours numeric, p90_age_hours numeric, oldest_age_hours numeric, overdue_count bigint,
 without_result_count bigint, sla_hours integer
) SERVER mis_publication OPTIONS (schema_name 'bi_publish',table_name 'result_queue_daily');
CREATE FOREIGN TABLE analytics.result_turnaround_monthly (
 snapshot_id bigint, month_start date, current_specialty text, study text, reviewed_count bigint,
 median_minutes numeric, p90_minutes numeric, within_sla_count bigint, sla_hours integer
) SERVER mis_publication OPTIONS (schema_name 'bi_publish',table_name 'result_turnaround_monthly');
GRANT USAGE ON SCHEMA analytics TO bi_reader;
GRANT SELECT ON analytics.clinic_monthly, analytics.snapshot, analytics.doctor_monthly,
 analytics.service_performance_monthly, analytics.course_progress_monthly,
 analytics.booking_daily, analytics.patient_flow_monthly, analytics.result_queue_daily,
 analytics.result_turnaround_monthly TO bi_reader;
COMMIT;
SQL

login() { local role=$1 password=$2 db=$3; shift 3; PGPASSWORD="$password" psql -X -w -h db -p "$port" -U "$role" -d "$db" -v ON_ERROR_STOP=1 "$@"; }
check_login() {
 local role=$1 pw=$2 db=$3
 login "$role" "$pw" "$db" -q -f - <<'SQL'
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_database WHERE datallowconn AND datname<>current_database() AND has_database_privilege(oid,'CONNECT'))
 THEN RAISE EXCEPTION 'Unexpected database access: %',current_user; END IF;
 IF current_user='metabase_app' THEN
  IF NOT EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND datdba=current_user::regrole)
  THEN RAISE EXCEPTION 'Wrong Metabase application database owner'; END IF;
  RETURN;
 END IF;
 IF has_database_privilege(current_database(),'CREATE,TEMP') OR EXISTS (SELECT FROM pg_namespace WHERE has_schema_privilege(oid,'CREATE'))
 OR EXISTS(SELECT FROM pg_foreign_server WHERE has_server_privilege(oid,'USAGE'))
 OR EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')
  AND c.relkind IN ('r','p','f','v','m') AND (has_table_privilege(c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES,MAINTAIN')
  OR has_any_column_privilege(c.oid,'INSERT,UPDATE,REFERENCES') OR (has_any_column_privilege(c.oid,'SELECT') AND NOT
  (n.nspname=CASE current_user WHEN 'bi_reader' THEN 'analytics' ELSE 'bi_publish' END
   AND c.relname::text = ANY(CASE current_user
    WHEN 'bi_reader' THEN ARRAY['clinic_monthly','snapshot','doctor_monthly','booking_daily',
     'service_performance_monthly','course_progress_monthly',
     'patient_flow_monthly','result_queue_daily','result_turnaround_monthly']
    ELSE ARRAY['clinic_monthly','snapshot','snapshot_run','snapshot_status','doctor_monthly',
     'booking_daily','patient_flow_monthly','result_queue_daily',
     'service_performance_monthly','course_progress_monthly',
     'result_turnaround_monthly'] END)))))
 OR EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')
  AND p.prosecdef AND has_function_privilege(p.oid,'EXECUTE'))
 THEN RAISE EXCEPTION 'Excess BI privileges: %',current_user; END IF;
END $$;
SQL
}
check_login metabase_app "$BI_APP_PASSWORD" metabase_app
check_login bi_bridge "$BI_BRIDGE_PASSWORD" "$mis"
check_login bi_reader "$BI_READER_PASSWORD" clinic_bi
login bi_reader "$BI_READER_PASSWORD" clinic_bi -qc 'SELECT * FROM analytics.service_performance_monthly LIMIT 1; SELECT * FROM analytics.course_progress_monthly LIMIT 1' >/dev/null
login bi_bridge "$BI_BRIDGE_PASSWORD" "$mis" -qc 'SELECT 1 FROM bi_publish.clinic_monthly LIMIT 1; SELECT 1 FROM bi_publish.snapshot LIMIT 1; SELECT 1 FROM bi_publish.doctor_monthly LIMIT 1; SELECT 1 FROM bi_publish.booking_daily LIMIT 1; SELECT 1 FROM bi_publish.patient_flow_monthly LIMIT 1; SELECT 1 FROM bi_publish.result_queue_daily LIMIT 1; SELECT 1 FROM bi_publish.result_turnaround_monthly LIMIT 1' >/dev/null
login bi_reader "$BI_READER_PASSWORD" clinic_bi -qc 'SELECT 1 FROM analytics.clinic_monthly LIMIT 1; SELECT 1 FROM analytics.snapshot LIMIT 1; SELECT 1 FROM analytics.doctor_monthly LIMIT 1; SELECT 1 FROM analytics.booking_daily LIMIT 1; SELECT 1 FROM analytics.patient_flow_monthly LIMIT 1; SELECT 1 FROM analytics.result_queue_daily LIMIT 1; SELECT 1 FROM analytics.result_turnaround_monthly LIMIT 1' >/dev/null
sql -q -f - <<'SQL'
BEGIN;
SELECT pg_advisory_xact_lock(8937141);
SELECT bi_publish.refresh_snapshot() WHERE NOT EXISTS(SELECT FROM bi_publish.snapshot_status);
COMMIT;
SQL
