CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

BEGIN;

SELECT bi_publish.publish_snapshot(NULL) AS snap \gset

SELECT pg_temp.check_that((SELECT snapshot_id FROM bi_publish.snapshot_status)=:'snap'::bigint,
 'freshness: a fresh publication becomes the pointer');

SELECT pg_temp.check_that((SELECT snapshot_id=:'snap'::bigint AND current_status='OK' AND status='OK' AND stale=false
 FROM bi_publish.snapshot),
 'freshness: a fresh OK snapshot is not stale');

SELECT pg_temp.check_that((SELECT age BETWEEN interval '-1 second' AND interval '1 minute' FROM bi_publish.snapshot),
 'freshness: the age of a fresh snapshot is under a minute');

SELECT pg_temp.check_that((SELECT abs(extract(epoch FROM v.age-(now()-r.finished_at)))<1
 FROM bi_publish.snapshot v JOIN bi_publish.snapshot_run r ON r.id=v.snapshot_id),
 'freshness: age is now() minus snapshot_run.finished_at of the current run');

ROLLBACK;

BEGIN;

SELECT bi_publish.publish_snapshot(NULL) AS snap \gset

UPDATE bi_publish.snapshot_run SET finished_at=now()-interval '48 hours' WHERE id=:'snap'::bigint;

UPDATE bi_publish.snapshot_status SET refreshed_at=now()-interval '48 hours';

SELECT pg_temp.check_that((SELECT snapshot_id=:'snap'::bigint AND current_status='OK' AND status='OK'
 AND age>=interval '48 hours' AND age<interval '49 hours' AND stale=true
 FROM bi_publish.snapshot),
 'freshness: a run finished 48h ago is stale with age >= 48h');

SELECT pg_temp.check_that((SELECT abs(extract(epoch FROM v.age-(now()-r.finished_at)))<1
 FROM bi_publish.snapshot v JOIN bi_publish.snapshot_run r ON r.id=v.snapshot_id),
 'freshness: the 48h age still comes from snapshot_run.finished_at');

ROLLBACK;

BEGIN;

SELECT bi_publish.publish_snapshot(NULL) AS snap \gset

SELECT snapshot_id AS base_id,refreshed_at AS base_at FROM bi_publish.snapshot_status \gset

INSERT INTO bi_publish.snapshot_run(refreshed_at,finished_at,capacity_rows,booking_rows,source,actor_id,
 schema_version,clinic_rows,digest,changed,status)
VALUES (now(),now(),0,0,'cli',NULL,
 (SELECT count(*)::integer FROM public.mis_schema_migration WHERE name ~ '^[0-9]{3}_.*\.sql$'),
 0,decode('','hex'),true,'PARTIAL')
RETURNING id AS attempt \gset

SELECT pg_temp.check_that((SELECT id=:'attempt'::bigint FROM bi_publish.snapshot_run ORDER BY id DESC LIMIT 1),
 'freshness: the PARTIAL attempt is the latest run');

SELECT pg_temp.check_that((SELECT snapshot_id=:'base_id'::bigint AND refreshed_at=:'base_at'::timestamptz
 AND status='PARTIAL' AND current_status='OK' AND stale=true
 FROM bi_publish.snapshot),
 'freshness: a PARTIAL latest attempt is stale and never moves the pointer');

ROLLBACK;

BEGIN;

TRUNCATE public.staff,public.patient,public.schedule,public.appointment CASCADE;

TRUNCATE bi_publish.mart_monthly;

SELECT bi_publish.publish_snapshot(NULL) AS empty \gset

SELECT pg_temp.check_that((SELECT snapshot_id=:'empty'::bigint AND status='EMPTY'
 AND current_status='EMPTY' AND stale=false
 FROM bi_publish.snapshot),
 'freshness: an EMPTY publication from an empty source is not stale');

SELECT pg_temp.check_that((SELECT count(*)=0 FROM bi_publish.clinic_monthly),
 'freshness: an EMPTY publication leaves the curated mart empty');

ROLLBACK;
