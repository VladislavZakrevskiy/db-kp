CREATE OR REPLACE VIEW bi_publish.clinic_monthly AS
WITH frozen AS (
  SELECT m.month_start,
    coalesce(max(r.finished_at) FILTER (WHERE NOT m.is_complete),
      min(r.finished_at) FILTER (WHERE m.is_complete)) AS frozen_at
  FROM bi_publish.mart_monthly m JOIN bi_publish.snapshot_run r ON r.id = m.snapshot_id
  WHERE m.snapshot_id <= (SELECT snapshot_id FROM bi_publish.snapshot_status)
  GROUP BY m.month_start
)
SELECT m.month_start,
  coalesce(m.current_specialty, 'Не указана') AS specialty,
  coalesce(m.current_specialty, 'Не указана') AS current_specialty,
  sum(m.working_minutes) AS working_minutes,
  sum(m.completed_minutes) AS completed_minutes,
  sum(m.completed_started_count) AS completed_count,
  sum(m.bookings) AS bookings,
  sum(m.booked) AS booked,
  sum(m.in_progress) AS in_progress,
  sum(m.completed) AS completed,
  sum(m.cancelled) AS cancelled,
  bool_and(m.is_complete) AS is_complete,
  coalesce(f.frozen_at, r.finished_at) AS refreshed_at
FROM bi_publish.mart_monthly m
JOIN bi_publish.snapshot_run r ON r.id = m.snapshot_id
LEFT JOIN frozen f ON f.month_start = m.month_start
WHERE m.snapshot_id = (SELECT snapshot_id FROM bi_publish.snapshot_status)
  AND m.is_doctor
GROUP BY m.month_start, coalesce(m.current_specialty, 'Не указана'), r.finished_at, f.frozen_at;

CREATE OR REPLACE VIEW bi_publish.snapshot AS
SELECT p.snapshot_id,
  coalesce(p.refreshed_at, l.finished_at) AS refreshed_at,
  now()-coalesce(p.refreshed_at, l.finished_at) AS age,
  coalesce(l.status IN ('PARTIAL', 'FAILED'), false)
    OR coalesce(cur.status = 'OK' AND now()-coalesce(p.refreshed_at, l.finished_at) > interval '24 hours', false) AS stale,
  cur.status AS current_status,
  l.status,
  coalesce(l.schema_version, 0) AS schema_version,
  coalesce(l.clinic_rows, 0) AS clinic_rows
FROM (SELECT 1) one
LEFT JOIN (SELECT snapshot_id, refreshed_at FROM bi_publish.snapshot_status LIMIT 1) p ON true
LEFT JOIN (SELECT * FROM bi_publish.snapshot_run ORDER BY id DESC LIMIT 1) l ON true
LEFT JOIN bi_publish.snapshot_run cur ON cur.id = p.snapshot_id;

GRANT SELECT ON bi_publish.clinic_monthly, bi_publish.snapshot TO mis_app;

CREATE OR REPLACE FUNCTION bi_publish.publish_snapshot(actor uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  stamp timestamptz;
  cutoff date;
  owner_role text;
  src text;
  ver integer;
  prev_id bigint;
  prev_ok bigint;
  prev_clinic bigint;
  prev_digest bytea;
  snap bigint;
  stage_rows bigint;
  new_clinic bigint;
  new_digest bytea;
  run_status text := 'OK';

BEGIN
  IF NOT pg_catalog.pg_try_advisory_xact_lock(8937141) THEN
    RAISE EXCEPTION 'analytics publication is already running' USING ERRCODE = '55P03';
  END IF;

  owner_role := (SELECT pg_catalog.pg_get_userbyid(datdba) FROM pg_catalog.pg_database WHERE datname = pg_catalog.current_database());

  IF actor IS NULL THEN
    IF NOT pg_catalog.pg_has_role(session_user, owner_role, 'MEMBER') THEN
      RAISE EXCEPTION 'publication without an actor is reserved for the database owner' USING ERRCODE = '42501';
    END IF;
    src := 'cli';
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.staff WHERE id = actor AND role = 'admin' AND active) THEN
      RAISE EXCEPTION 'publication actor % is not an active admin', actor USING ERRCODE = '42501';
    END IF;
    src := 'api';
  END IF;

  PERFORM public.refresh_monthly_workload(true);

  stamp := clock_timestamp();
  cutoff := pg_catalog.date_trunc('month', stamp AT TIME ZONE 'Europe/Moscow')::date;
  ver := (SELECT count(*)::integer FROM public.mis_schema_migration WHERE name ~ '^[0-9]{3}_.*\.sql$');

  prev_id := (SELECT snapshot_id FROM bi_publish.snapshot_status LIMIT 1);
  prev_ok := CASE WHEN (SELECT status FROM bi_publish.snapshot_run WHERE id = prev_id) = 'OK' THEN prev_id END;
  prev_clinic := coalesce((SELECT clinic_rows FROM bi_publish.snapshot_run WHERE id = prev_id), 0);
  prev_digest := (SELECT digest FROM bi_publish.snapshot_run WHERE id = prev_id);

  IF pg_catalog.to_regclass('pg_temp.bi_mart_stage') IS NOT NULL THEN
    DROP TABLE pg_temp.bi_mart_stage;
  END IF;

  CREATE TEMP TABLE bi_mart_stage ON COMMIT DROP AS
  WITH live AS (
    SELECT coalesce(w.month_start, b.month_start) AS month_start,
      coalesce(w.doctor_id, b.doctor_id) AS staff_id,
      coalesce(w.working_minutes, 0)::numeric AS working_minutes,
      coalesce(w.completed_minutes, 0)::numeric AS completed_minutes,
      coalesce(w.completed_count, 0)::bigint AS completed_started_count,
      coalesce(b.bookings, 0)::bigint AS bookings,
      coalesce(b.booked, 0)::bigint AS booked,
      coalesce(b.in_progress, 0)::bigint AS in_progress,
      coalesce(b.completed, 0)::bigint AS completed,
      coalesce(b.cancelled, 0)::bigint AS cancelled
    FROM (
      SELECT month_start, doctor_id, working_minutes, completed_minutes, completed_count
      FROM public.mv_monthly_workload
      WHERE prev_id IS NULL OR month_start >= cutoff
    ) w
    FULL JOIN (
      SELECT pg_catalog.date_trunc('month', a.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
        a.doctor_id,
        count(*)::bigint AS bookings,
        count(*) FILTER (WHERE a.status = 'BOOKED')::bigint AS booked,
        count(*) FILTER (WHERE a.status = 'IN_PROGRESS')::bigint AS in_progress,
        count(*) FILTER (WHERE a.status = 'COMPLETED')::bigint AS completed,
        count(*) FILTER (WHERE a.status = 'CANCELLED')::bigint AS cancelled
      FROM public.appointment a
      WHERE prev_id IS NULL
        OR pg_catalog.date_trunc('month', a.starts_at AT TIME ZONE 'Europe/Moscow')::date >= cutoff
      GROUP BY 1, 2
    ) b ON b.month_start = w.month_start AND b.doctor_id = w.doctor_id
  ), closed AS (
    SELECT month_start, staff_id, is_doctor, current_specialty, working_minutes, completed_minutes,
      completed_started_count, bookings, booked, in_progress, completed, cancelled
    FROM bi_publish.mart_monthly
    WHERE snapshot_id = prev_id AND month_start < cutoff
  )
  SELECT l.month_start, l.staff_id, coalesce(s.role = 'doctor', false) AS is_doctor, s.specialty AS current_specialty,
    l.working_minutes, l.completed_minutes, l.completed_started_count,
    l.bookings, l.booked, l.in_progress, l.completed, l.cancelled
  FROM live l LEFT JOIN public.staff s ON s.id = l.staff_id
  UNION ALL
  SELECT c.month_start, c.staff_id, c.is_doctor, c.current_specialty,
    c.working_minutes, c.completed_minutes, c.completed_started_count,
    c.bookings, c.booked, c.in_progress, c.completed, c.cancelled
  FROM closed c;

  SELECT count(*) INTO stage_rows FROM bi_mart_stage;

  SELECT count(*) INTO new_clinic FROM (
    SELECT DISTINCT month_start, coalesce(current_specialty, 'Не указана') FROM bi_mart_stage WHERE is_doctor
  ) g;

  SELECT pg_catalog.sha256(pg_catalog.convert_to(coalesce(string_agg(
    month_start::text||'|'||staff_id::text||'|'||is_doctor::text||'|'||coalesce(current_specialty, '~')||'|'||
    working_minutes::text||'|'||completed_minutes::text||'|'||completed_started_count::text||'|'||
    bookings::text||'|'||booked::text||'|'||in_progress::text||'|'||completed::text||'|'||cancelled::text,
    ';' ORDER BY month_start, staff_id), ''), 'UTF8'))
  INTO new_digest
  FROM bi_mart_stage;

  IF stage_rows = 0 THEN
    IF EXISTS (SELECT 1 FROM public.appointment) OR EXISTS (SELECT 1 FROM public.mv_monthly_workload) THEN
      run_status := 'PARTIAL';
    ELSE
      run_status := 'EMPTY';
    END IF;
  ELSIF prev_clinic > 0 AND new_clinic*2 < prev_clinic THEN
    run_status := 'PARTIAL';
  END IF;

  INSERT INTO bi_publish.snapshot_run(refreshed_at, finished_at, source, actor_id,
    schema_version, clinic_rows, digest, changed, status)
  VALUES (stamp, stamp, src, actor, ver, new_clinic, new_digest,
    prev_digest IS DISTINCT FROM new_digest, run_status)
  RETURNING id INTO snap;

  IF run_status = 'PARTIAL' THEN
    RETURN snap;
  END IF;

  INSERT INTO bi_publish.mart_monthly(snapshot_id, month_start, staff_id, is_doctor, current_specialty,
    working_minutes, completed_minutes, completed_started_count, bookings, booked, in_progress, completed,
    cancelled, is_complete)
  SELECT snap, month_start, staff_id, is_doctor, current_specialty,
    working_minutes, completed_minutes, completed_started_count, bookings, booked, in_progress, completed,
    cancelled, month_start < cutoff
  FROM bi_mart_stage;

  IF run_status = 'OK' THEN
    PERFORM bi_publish.publish_aggregates(snap, stamp, cutoff, prev_ok);
  END IF;

  INSERT INTO bi_publish.snapshot_status(snapshot_id, refreshed_at) VALUES (snap, stamp)
  ON CONFLICT ((true)) DO UPDATE SET snapshot_id = excluded.snapshot_id, refreshed_at = excluded.refreshed_at;

  RETURN snap;
END $$;

REVOKE ALL ON FUNCTION bi_publish.publish_snapshot(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION bi_publish.publish_snapshot(uuid) TO mis_app;

CREATE OR REPLACE FUNCTION bi_publish.refresh_snapshot() RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE snap bigint;

BEGIN
  snap := bi_publish.publish_snapshot(nullif(current_setting('mis.actor_id', true), '')::uuid);

  RETURN (SELECT finished_at FROM bi_publish.snapshot_run WHERE id = snap);
END $$;

REVOKE ALL ON FUNCTION bi_publish.refresh_snapshot() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION bi_publish.refresh_snapshot() TO mis_app;

CREATE OR REPLACE FUNCTION bi_publish.rollback_snapshot(target bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  owner_role text;
  prev bigint;
  at timestamptz;

BEGIN
  owner_role := (SELECT pg_catalog.pg_get_userbyid(datdba) FROM pg_catalog.pg_database WHERE datname = pg_catalog.current_database());

  IF NOT pg_catalog.pg_has_role(session_user, owner_role, 'MEMBER') THEN
    RAISE EXCEPTION 'snapshot rollback is reserved for the database owner' USING ERRCODE = '42501';
  END IF;

  SELECT finished_at INTO at FROM bi_publish.snapshot_run WHERE id = target AND status IN ('OK', 'EMPTY');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'snapshot % is not a published snapshot', target USING ERRCODE = '22023';
  END IF;

  prev := (SELECT snapshot_id FROM bi_publish.snapshot_status LIMIT 1);

  IF prev IS NOT NULL AND prev <> target THEN
    UPDATE bi_publish.snapshot_run SET status = 'ROLLED_BACK' WHERE id = prev AND status IN ('OK', 'EMPTY');
  END IF;

  INSERT INTO bi_publish.snapshot_status(snapshot_id, refreshed_at) VALUES (target, at)
  ON CONFLICT ((true)) DO UPDATE SET snapshot_id = excluded.snapshot_id, refreshed_at = excluded.refreshed_at;
END $$;

REVOKE ALL ON FUNCTION bi_publish.rollback_snapshot(bigint) FROM PUBLIC;
