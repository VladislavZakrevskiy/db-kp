CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

BEGIN;

SELECT pg_temp.check_that((SELECT count(*)>0 FROM public.appointment),
 'publication: the seeded fixture is present');

SELECT bi_publish.publish_snapshot(NULL) AS first \gset

SELECT pg_temp.check_that((SELECT count(*)=1 FROM bi_publish.snapshot_run WHERE id=:'first'::bigint),
 'publication: one run row per snapshot id');

SELECT pg_temp.check_that((SELECT snapshot_id FROM bi_publish.snapshot_status)=:'first'::bigint
 AND EXISTS(SELECT FROM bi_publish.snapshot_run WHERE id=:'first'::bigint),
 'publication: the pointer references the published run');

SELECT pg_temp.check_that((SELECT count(*)=(SELECT count(DISTINCT id) FROM bi_publish.snapshot_run) FROM bi_publish.snapshot_run),
 'publication: snapshot_run ids are unique');

SELECT pg_temp.check_that((SELECT snapshot_id=:'first'::bigint AND status='OK' AND current_status='OK' AND stale=false
 FROM bi_publish.snapshot),
 'publication: a fresh OK run is the current non-stale snapshot');

SELECT md5(coalesce(string_agg(r.line,';'),'')) AS first_rows
FROM (SELECT month_start::text||'|'||staff_id::text||'|'||is_doctor::text||'|'||coalesce(current_specialty,'~')||'|'||
  working_minutes::text||'|'||completed_minutes::text||'|'||completed_started_count::text||'|'||
  bookings::text||'|'||booked::text||'|'||in_progress::text||'|'||completed::text||'|'||cancelled::text||'|'||
  is_complete::text AS line
 FROM bi_publish.mart_monthly WHERE snapshot_id=:'first'::bigint
 ORDER BY month_start,staff_id) r \gset

SELECT bi_publish.publish_snapshot(NULL) AS second \gset

SELECT pg_temp.check_that(:'second'::bigint>:'first'::bigint,
 'publication: the next publication gets a new snapshot id');

SELECT pg_temp.check_that((SELECT snapshot_id=:'second'::bigint AND status='OK' AND current_status='OK' AND stale=false
 FROM bi_publish.snapshot),
 'publication: the pointer moves to the newest OK run');

SELECT md5(coalesce(string_agg(r.line,';'),'')) AS first_rows_again
FROM (SELECT month_start::text||'|'||staff_id::text||'|'||is_doctor::text||'|'||coalesce(current_specialty,'~')||'|'||
  working_minutes::text||'|'||completed_minutes::text||'|'||completed_started_count::text||'|'||
  bookings::text||'|'||booked::text||'|'||in_progress::text||'|'||completed::text||'|'||cancelled::text||'|'||
  is_complete::text AS line
 FROM bi_publish.mart_monthly WHERE snapshot_id=:'first'::bigint
 ORDER BY month_start,staff_id) r \gset

SELECT pg_temp.check_that(:'first_rows_again'=:'first_rows',
 'publication: a later publication never rewrites the previous snapshot');

SELECT md5(coalesce(string_agg(r.line,';'),'')) AS closed_first
FROM (SELECT month_start::text||'|'||staff_id::text||'|'||working_minutes::text||'|'||completed_minutes::text||'|'||
  completed_started_count::text||'|'||bookings::text||'|'||cancelled::text AS line
 FROM bi_publish.mart_monthly WHERE snapshot_id=:'first'::bigint
  AND month_start<date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date
 ORDER BY month_start,staff_id) r \gset

SELECT md5(coalesce(string_agg(r.line,';'),'')) AS closed_second
FROM (SELECT month_start::text||'|'||staff_id::text||'|'||working_minutes::text||'|'||completed_minutes::text||'|'||
  completed_started_count::text||'|'||bookings::text||'|'||cancelled::text AS line
 FROM bi_publish.mart_monthly WHERE snapshot_id=:'second'::bigint
  AND month_start<date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date
 ORDER BY month_start,staff_id) r \gset

SELECT pg_temp.check_that(:'closed_second'=:'closed_first',
 'publication: closed months are copied into the new snapshot unchanged');

SELECT bi_publish.rollback_snapshot(:'first'::bigint);

SELECT pg_temp.check_that((SELECT snapshot_id FROM bi_publish.snapshot_status)=:'first'::bigint,
 'publication: rollback returns the pointer to the target run');

SELECT pg_temp.check_that((SELECT status FROM bi_publish.snapshot_run WHERE id=:'second'::bigint)='ROLLED_BACK'
 AND (SELECT status FROM bi_publish.snapshot_run WHERE id=:'first'::bigint)='OK',
 'publication: rollback retires the replaced run and keeps the target OK');

SELECT pg_temp.check_that((SELECT snapshot_id=:'first'::bigint AND status='ROLLED_BACK' AND current_status='OK'
 AND stale=false FROM bi_publish.snapshot),
 'publication: after rollback the view reports the restored OK pointer');

SELECT pg_temp.check_that((SELECT count(*)>0 FROM bi_publish.clinic_monthly),
 'publication: the restored snapshot still serves the curated mart');

ROLLBACK;

BEGIN;

SELECT bi_publish.publish_snapshot(NULL) AS keep \gset

SELECT pg_temp.check_that((SELECT count(*)>0 FROM bi_publish.clinic_monthly),
 'publication: the EMPTY fixture starts with a non-empty mart');

TRUNCATE public.staff,public.patient,public.schedule,public.appointment CASCADE;

TRUNCATE bi_publish.mart_monthly;

SELECT bi_publish.publish_snapshot(NULL) AS empty_run \gset

SELECT pg_temp.check_that((SELECT status FROM bi_publish.snapshot_run WHERE id=:'empty_run'::bigint)='EMPTY',
 'publication: an empty source publishes an EMPTY run');

SELECT pg_temp.check_that((SELECT snapshot_id FROM bi_publish.snapshot_status)=:'empty_run'::bigint,
 'publication: EMPTY moves the pointer');

SELECT pg_temp.check_that((SELECT count(*) FROM bi_publish.mart_monthly WHERE snapshot_id=:'empty_run'::bigint)=0
 AND (SELECT count(*) FROM bi_publish.clinic_monthly)=0
 AND (SELECT clinic_rows=0 AND digest IS NOT NULL FROM bi_publish.snapshot_run WHERE id=:'empty_run'::bigint),
 'publication: EMPTY writes no mart rows and leaves the views empty');

SELECT pg_temp.check_that((SELECT status='EMPTY' AND current_status='EMPTY' AND stale=false FROM bi_publish.snapshot),
 'publication: EMPTY is the current status and is not stale');

ROLLBACK;

BEGIN;

SELECT bi_publish.publish_snapshot(NULL) AS base \gset

SELECT pg_temp.check_that((SELECT clinic_rows>0 FROM bi_publish.snapshot_run WHERE id=:'base'::bigint),
 'publication: the PARTIAL fixture has curated grains');

DELETE FROM bi_publish.mart_monthly
WHERE snapshot_id=:'base'::bigint
 AND month_start<date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date;

SELECT bi_publish.publish_snapshot(NULL) AS partial \gset

SELECT pg_temp.check_that((SELECT status FROM bi_publish.snapshot_run WHERE id=:'partial'::bigint)='PARTIAL',
 'publication: losing most curated grains publishes PARTIAL');

SELECT pg_temp.check_that((SELECT snapshot_id FROM bi_publish.snapshot_status)=:'base'::bigint,
 'publication: PARTIAL keeps the previous pointer');

SELECT pg_temp.check_that((SELECT count(*) FROM bi_publish.mart_monthly WHERE snapshot_id=:'partial'::bigint)=0,
 'publication: PARTIAL writes no mart rows');

SELECT pg_temp.check_that((SELECT status='PARTIAL' AND current_status='OK' AND stale=true FROM bi_publish.snapshot),
 'publication: PARTIAL is reported as a stale latest attempt');

ROLLBACK;
