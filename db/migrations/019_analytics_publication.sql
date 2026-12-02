-- 019: one publication is one snapshot. A run freezes its mart rows under its own snapshot_id, so
-- rolling back to a run restores exactly what BI saw then. Closed Moscow months are copied from the
-- last OK run; open and future months are rebuilt from the live sources. The pointer in
-- snapshot_status moves only on OK/EMPTY, so a PARTIAL attempt leaves BI on the last good snapshot.
-- clinic_monthly stops being a table: the curated mart is now a view over mart_monthly.

ALTER TABLE bi_publish.snapshot_status
 ADD COLUMN IF NOT EXISTS snapshot_id bigint REFERENCES bi_publish.snapshot_run(id);

UPDATE bi_publish.snapshot_status s
SET snapshot_id=(SELECT r.id FROM bi_publish.snapshot_run r WHERE r.refreshed_at=s.refreshed_at ORDER BY r.id DESC LIMIT 1)
WHERE s.snapshot_id IS NULL;

ALTER TABLE bi_publish.snapshot_run
 ADD COLUMN IF NOT EXISTS finished_at timestamptz,
 ADD COLUMN IF NOT EXISTS actor_id uuid,
 ADD COLUMN IF NOT EXISTS schema_version integer,
 ADD COLUMN IF NOT EXISTS clinic_rows bigint,
 ADD COLUMN IF NOT EXISTS digest bytea,
 ADD COLUMN IF NOT EXISTS changed boolean,
 ADD COLUMN IF NOT EXISTS status text;

UPDATE bi_publish.snapshot_run SET
 finished_at=coalesce(finished_at,refreshed_at),
 schema_version=coalesce(schema_version,(SELECT count(*)::integer FROM public.mis_schema_migration WHERE name ~ '^[0-9]{3}_.*\.sql$')),
 clinic_rows=coalesce(clinic_rows,0),
 changed=coalesce(changed,true),
 status=coalesce(status,'OK');

ALTER TABLE bi_publish.snapshot_run
 ALTER COLUMN finished_at SET NOT NULL,
 ALTER COLUMN schema_version SET NOT NULL,
 ALTER COLUMN clinic_rows SET NOT NULL,
 ALTER COLUMN changed SET NOT NULL,
 ALTER COLUMN status SET NOT NULL,
 ADD CONSTRAINT snapshot_run_status_check CHECK (status IN ('OK','PARTIAL','EMPTY','FAILED','ROLLED_BACK'));

-- The old curated table is kept for one wave as evidence; only the view carries the name from now on.
ALTER TABLE bi_publish.clinic_monthly RENAME TO clinic_monthly_legacy;
REVOKE ALL ON bi_publish.clinic_monthly_legacy FROM PUBLIC;
REVOKE ALL ON bi_publish.clinic_monthly_legacy FROM mis_app;

-- One publisher at a time: the lock is the first statement, so a concurrent caller fails on 55P03
-- instead of racing a half-built mart. The backend takes the same key in its own transaction.
CREATE OR REPLACE FUNCTION bi_publish.publish_snapshot(actor uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 stamp timestamptz;
 cutoff date;
 owner_role text;
 src text;
 ver integer;
 prev_id bigint;
 prev_clinic bigint;
 prev_digest bytea;
 snap bigint;
 stage_rows bigint;
 new_clinic bigint;
 cap_rows bigint;
 book_rows bigint;
 new_digest bytea;
 run_status text := 'OK';

BEGIN
 IF NOT pg_catalog.pg_try_advisory_xact_lock(8937141) THEN
  RAISE EXCEPTION 'analytics publication is already running' USING ERRCODE='55P03';
 END IF;

 -- Inside SECURITY DEFINER current_user is the function owner, so only session_user identifies the
 -- caller. Without an actor the session must belong to the database owner (the CLI path).
 owner_role := (SELECT pg_catalog.pg_get_userbyid(datdba) FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database());

 IF actor IS NULL THEN
  IF NOT pg_catalog.pg_has_role(session_user,owner_role,'MEMBER') THEN
   RAISE EXCEPTION 'publication without an actor is reserved for the database owner' USING ERRCODE='42501';
  END IF;
  src := 'cli';
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.staff WHERE id=actor AND role='admin' AND active) THEN
   RAISE EXCEPTION 'publication actor % is not an active admin',actor USING ERRCODE='42501';
  END IF;
  src := 'api';
 END IF;

 PERFORM public.refresh_monthly_workload(true);

 stamp := clock_timestamp();
 cutoff := pg_catalog.date_trunc('month',stamp AT TIME ZONE 'Europe/Moscow')::date;
 ver := (SELECT count(*)::integer FROM public.mis_schema_migration WHERE name ~ '^[0-9]{3}_.*\.sql$');

 prev_id := (SELECT snapshot_id FROM bi_publish.snapshot_status LIMIT 1);
 prev_clinic := coalesce((SELECT clinic_rows FROM bi_publish.snapshot_run WHERE id=prev_id),0);
 prev_digest := (SELECT digest FROM bi_publish.snapshot_run WHERE id=prev_id);

 -- One staging table holds the exact next mart: closed months from the last OK run, live months from
 -- the sources. The first run (no pointer yet) builds every month from the sources.
 IF pg_catalog.to_regclass('pg_temp.bi_mart_stage') IS NOT NULL THEN
  DROP TABLE pg_temp.bi_mart_stage;
 END IF;

 CREATE TEMP TABLE bi_mart_stage ON COMMIT DROP AS
 WITH live AS (
  SELECT coalesce(w.month_start,b.month_start) AS month_start,
   coalesce(w.doctor_id,b.doctor_id) AS staff_id,
   coalesce(w.working_minutes,0)::numeric AS working_minutes,
   coalesce(w.completed_minutes,0)::numeric AS completed_minutes,
   coalesce(w.completed_count,0)::bigint AS completed_started_count,
   coalesce(b.bookings,0)::bigint AS bookings,
   coalesce(b.booked,0)::bigint AS booked,
   coalesce(b.in_progress,0)::bigint AS in_progress,
   coalesce(b.completed,0)::bigint AS completed,
   coalesce(b.cancelled,0)::bigint AS cancelled
  FROM (SELECT month_start,doctor_id,working_minutes,completed_minutes,completed_count
   FROM public.mv_monthly_workload
   WHERE prev_id IS NULL OR month_start>=cutoff) w
  FULL JOIN (
   SELECT pg_catalog.date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
    a.doctor_id,
    count(*)::bigint AS bookings,
    count(*) FILTER (WHERE a.status='BOOKED')::bigint AS booked,
    count(*) FILTER (WHERE a.status='IN_PROGRESS')::bigint AS in_progress,
    count(*) FILTER (WHERE a.status='COMPLETED')::bigint AS completed,
    count(*) FILTER (WHERE a.status='CANCELLED')::bigint AS cancelled
   FROM public.appointment a
   WHERE prev_id IS NULL
    OR pg_catalog.date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date>=cutoff
   GROUP BY 1,2) b ON b.month_start=w.month_start AND b.doctor_id=w.doctor_id
 ), closed AS (
  SELECT month_start,staff_id,is_doctor,current_specialty,working_minutes,completed_minutes,
   completed_started_count,bookings,booked,in_progress,completed,cancelled
  FROM bi_publish.mart_monthly
  WHERE snapshot_id=prev_id AND month_start<cutoff
 )
 SELECT l.month_start, l.staff_id, coalesce(s.role='doctor',false) AS is_doctor, s.specialty AS current_specialty,
  l.working_minutes, l.completed_minutes, l.completed_started_count,
  l.bookings, l.booked, l.in_progress, l.completed, l.cancelled
 FROM live l LEFT JOIN public.staff s ON s.id=l.staff_id
 UNION ALL
 SELECT c.month_start, c.staff_id, c.is_doctor, c.current_specialty,
  c.working_minutes, c.completed_minutes, c.completed_started_count,
  c.bookings, c.booked, c.in_progress, c.completed, c.cancelled
 FROM closed c;

 SELECT count(*) INTO stage_rows FROM bi_mart_stage;

 SELECT count(*) INTO new_clinic FROM (
  SELECT DISTINCT month_start, coalesce(current_specialty,'Не указана') FROM bi_mart_stage WHERE is_doctor
 ) g;

 SELECT pg_catalog.sha256(pg_catalog.convert_to(coalesce(string_agg(
  month_start::text||'|'||staff_id::text||'|'||is_doctor::text||'|'||coalesce(current_specialty,'~')||'|'||
  working_minutes::text||'|'||completed_minutes::text||'|'||completed_started_count::text||'|'||
  bookings::text||'|'||booked::text||'|'||in_progress::text||'|'||completed::text||'|'||cancelled::text,
  ';' ORDER BY month_start,staff_id),''),'UTF8'))
 INTO new_digest
 FROM bi_mart_stage;

 -- Guard: an empty mart with a non-empty source, or losing more than half of the curated grains,
 -- is PARTIAL and keeps BI on the pointer. An empty source is a legitimate EMPTY publication.
 IF stage_rows=0 THEN
  IF EXISTS(SELECT 1 FROM public.appointment) OR EXISTS(SELECT 1 FROM public.mv_monthly_workload) THEN
   run_status := 'PARTIAL';
  ELSE
   run_status := 'EMPTY';
  END IF;
 ELSIF prev_clinic>0 AND new_clinic*2<prev_clinic THEN
  run_status := 'PARTIAL';
 END IF;

 INSERT INTO bi_publish.snapshot_run(refreshed_at,finished_at,capacity_rows,booking_rows,source,actor_id,
  schema_version,clinic_rows,digest,changed,status)
 VALUES (stamp,stamp,0,0,src,actor,ver,new_clinic,new_digest,
  prev_digest IS DISTINCT FROM new_digest,run_status)
 RETURNING id INTO snap;

 IF run_status='PARTIAL' THEN
  cap_rows := (SELECT count(*) FROM bi_publish.capacity_monthly);
  book_rows := (SELECT count(*) FROM bi_publish.booking_monthly);
  UPDATE bi_publish.snapshot_run SET capacity_rows=cap_rows,booking_rows=book_rows WHERE id=snap;
  RETURN snap;
 END IF;

 INSERT INTO bi_publish.mart_monthly(snapshot_id,month_start,staff_id,is_doctor,current_specialty,
  working_minutes,completed_minutes,completed_started_count,bookings,booked,in_progress,completed,
  cancelled,is_complete)
 SELECT snap,month_start,staff_id,is_doctor,current_specialty,
  working_minutes,completed_minutes,completed_started_count,bookings,booked,in_progress,completed,
  cancelled,month_start<cutoff
 FROM bi_mart_stage;

 -- Raw marts keep their old shape for the shipped checks: open months are rebuilt with this stamp,
 -- closed rows are inserted once and then left alone.
 DELETE FROM bi_publish.capacity_monthly WHERE month_start>=cutoff;

 INSERT INTO bi_publish.capacity_monthly(month_start,current_specialty,working_minutes,completed_minutes,completed_count,refreshed_at)
 SELECT month_start,coalesce(current_specialty,'Не указана'),sum(working_minutes),sum(completed_minutes),
  sum(completed_started_count),stamp
 FROM bi_mart_stage WHERE is_doctor
 GROUP BY 1,2
 ON CONFLICT (month_start,current_specialty) DO NOTHING;

 DELETE FROM bi_publish.booking_monthly WHERE month_start>=cutoff;

 INSERT INTO bi_publish.booking_monthly(month_start,current_specialty,status,booking_count,refreshed_at)
 SELECT month_start,coalesce(current_specialty,'Не указана'),v.status,
  sum(CASE v.status WHEN 'BOOKED' THEN booked WHEN 'IN_PROGRESS' THEN in_progress
   WHEN 'COMPLETED' THEN completed ELSE cancelled END),stamp
 FROM bi_mart_stage CROSS JOIN (VALUES('BOOKED'),('IN_PROGRESS'),('COMPLETED'),('CANCELLED')) v(status)
 WHERE is_doctor
 GROUP BY 1,2,3
 ON CONFLICT (month_start,current_specialty,status) DO NOTHING;

 cap_rows := (SELECT count(*) FROM bi_publish.capacity_monthly);
 book_rows := (SELECT count(*) FROM bi_publish.booking_monthly);

 UPDATE bi_publish.snapshot_run SET capacity_rows=cap_rows,booking_rows=book_rows WHERE id=snap;

 -- Pointer last: readers see either the previous snapshot or this one, never a half-written mart.
 INSERT INTO bi_publish.snapshot_status(snapshot_id,refreshed_at) VALUES (snap,stamp)
 ON CONFLICT ((true)) DO UPDATE SET snapshot_id=excluded.snapshot_id,refreshed_at=excluded.refreshed_at;

 -- One audit row per publication, never RefreshAnalytics: the backend writes that row itself.
 INSERT INTO public.audit_entry(actor_id,event_at,action,entity_type,outcome)
 VALUES (actor,stamp,'PublishSnapshot','analytics','SUCCESS');

 RETURN snap;

END $$;

REVOKE ALL ON FUNCTION bi_publish.publish_snapshot(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION bi_publish.publish_snapshot(uuid) TO mis_app;

-- The old API stays: one timestamp, one refresh event, no second audit row.
CREATE OR REPLACE FUNCTION bi_publish.refresh_snapshot() RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE snap bigint;

BEGIN
 -- The backend already authorized and recorded its actor in mis.actor_id; the owner CLI has none.
 snap := bi_publish.publish_snapshot(nullif(current_setting('mis.actor_id',true),'')::uuid);

 RETURN (SELECT finished_at FROM bi_publish.snapshot_run WHERE id=snap);

END $$;

-- Rollback switches the pointer to an existing published run and retires the run it replaces.
CREATE OR REPLACE FUNCTION bi_publish.rollback_snapshot(target bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 owner_role text;
 prev bigint;
 at timestamptz;

BEGIN
 owner_role := (SELECT pg_catalog.pg_get_userbyid(datdba) FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database());

 IF NOT pg_catalog.pg_has_role(session_user,owner_role,'MEMBER') THEN
  RAISE EXCEPTION 'snapshot rollback is reserved for the database owner' USING ERRCODE='42501';
 END IF;

 SELECT finished_at INTO at FROM bi_publish.snapshot_run WHERE id=target AND status IN ('OK','EMPTY');

 IF NOT FOUND THEN
  RAISE EXCEPTION 'snapshot % is not a published snapshot',target USING ERRCODE='22023';
 END IF;

 prev := (SELECT snapshot_id FROM bi_publish.snapshot_status LIMIT 1);

 IF prev IS NOT NULL AND prev<>target THEN
  UPDATE bi_publish.snapshot_run SET status='ROLLED_BACK' WHERE id=prev AND status IN ('OK','EMPTY');
 END IF;

 INSERT INTO bi_publish.snapshot_status(snapshot_id,refreshed_at) VALUES (target,at)
 ON CONFLICT ((true)) DO UPDATE SET snapshot_id=excluded.snapshot_id,refreshed_at=excluded.refreshed_at;

END $$;

REVOKE ALL ON FUNCTION bi_publish.rollback_snapshot(bigint) FROM PUBLIC;

-- Curated clinic mart for the current snapshot, in its old shape plus is_complete. A closed month
-- keeps the stamp of the run that produced its values: the last run that saw it open, or the first
-- run that ever published it. Copies make the current snapshot self-contained without moving stamps.
CREATE VIEW bi_publish.clinic_monthly AS
WITH frozen AS (
 SELECT m.month_start,
  coalesce(max(r.finished_at) FILTER (WHERE NOT m.is_complete),
   min(r.finished_at) FILTER (WHERE m.is_complete)) AS frozen_at
 FROM bi_publish.mart_monthly m JOIN bi_publish.snapshot_run r ON r.id=m.snapshot_id
 GROUP BY m.month_start
)
SELECT m.month_start,
 coalesce(m.current_specialty,'Не указана') AS specialty,
 coalesce(m.current_specialty,'Не указана') AS current_specialty,
 sum(m.working_minutes) AS working_minutes,
 sum(m.completed_minutes) AS completed_minutes,
 sum(m.completed_started_count) AS completed_count,
 sum(m.bookings) AS bookings,
 sum(m.booked) AS booked,
 sum(m.in_progress) AS in_progress,
 sum(m.completed) AS completed,
 sum(m.cancelled) AS cancelled,
 bool_and(m.is_complete) AS is_complete,
 coalesce(f.frozen_at,r.finished_at) AS refreshed_at
FROM bi_publish.mart_monthly m
JOIN bi_publish.snapshot_run r ON r.id=m.snapshot_id
LEFT JOIN frozen f ON f.month_start=m.month_start
WHERE m.snapshot_id=(SELECT snapshot_id FROM bi_publish.snapshot_status)
 AND m.is_doctor
GROUP BY m.month_start,coalesce(m.current_specialty,'Не указана'),r.finished_at,f.frozen_at;

-- Every staff member of the current snapshot, not only doctors: the admin workload screen.
CREATE VIEW bi_publish.workload_monthly AS
WITH current_rows AS (
 SELECT m.*,r.finished_at AS refreshed_at
 FROM bi_publish.mart_monthly m JOIN bi_publish.snapshot_run r ON r.id=m.snapshot_id
 WHERE m.snapshot_id=(SELECT snapshot_id FROM bi_publish.snapshot_status)
), ratios AS (
 SELECT c.*,c.completed_minutes/nullif(c.working_minutes,0) AS utilization FROM current_rows c
)
SELECT r.staff_id AS doctor_id, r.staff_id, r.month_start, r.current_specialty,
 r.working_minutes, r.completed_minutes, r.completed_started_count AS completed_count,
 r.bookings, r.booked, r.in_progress, r.completed, r.cancelled,
 r.utilization,
 r.utilization-lag(r.utilization) OVER(PARTITION BY r.staff_id ORDER BY r.month_start) AS delta,
 r.is_doctor, r.is_complete, r.refreshed_at
FROM ratios r;

-- Pointer and latest attempt side by side. Stale means BI data is a failed attempt or older than a
-- day; an EMPTY publication that the pointer accepted is not stale.
CREATE VIEW bi_publish.snapshot AS
SELECT p.snapshot_id,
 coalesce(p.refreshed_at,l.finished_at) AS refreshed_at,
 now()-coalesce(p.refreshed_at,l.finished_at) AS age,
 coalesce(l.status IN ('PARTIAL','FAILED'),false)
  OR (p.snapshot_id IS DISTINCT FROM l.id AND coalesce(l.status IN ('PARTIAL','FAILED'),false))
  OR coalesce(cur.status='OK' AND now()-coalesce(p.refreshed_at,l.finished_at)>interval '24 hours',false) AS stale,
 cur.status AS current_status,
 l.status,
 coalesce(l.schema_version,0) AS schema_version,
 coalesce(l.capacity_rows,0) AS capacity_rows,
 coalesce(l.booking_rows,0) AS booking_rows,
 coalesce(l.clinic_rows,0) AS clinic_rows
FROM (SELECT 1) one
LEFT JOIN (SELECT snapshot_id,refreshed_at FROM bi_publish.snapshot_status LIMIT 1) p ON true
LEFT JOIN (SELECT * FROM bi_publish.snapshot_run ORDER BY id DESC LIMIT 1) l ON true
LEFT JOIN bi_publish.snapshot_run cur ON cur.id=p.snapshot_id;

GRANT SELECT ON bi_publish.clinic_monthly, bi_publish.workload_monthly, bi_publish.snapshot TO mis_app;
