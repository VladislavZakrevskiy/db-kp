-- Publication is one snapshot: both marts are built from one statement's snapshot,
-- one advisory lock and one snapshot_run row. History is append-only.
CREATE TABLE IF NOT EXISTS bi_publish.snapshot_run (
 id bigserial PRIMARY KEY,
 refreshed_at timestamptz NOT NULL,
 capacity_rows bigint NOT NULL,
 booking_rows bigint NOT NULL,
 source text NOT NULL DEFAULT 'manual'
);

GRANT SELECT ON bi_publish.snapshot_run TO mis_app;

ALTER TABLE bi_publish.capacity_monthly
 ADD CONSTRAINT capacity_monthly_nonnegative CHECK (working_minutes >= 0 AND completed_minutes >= 0 AND completed_count >= 0);

ALTER TABLE bi_publish.booking_monthly
 ADD CONSTRAINT booking_monthly_nonnegative CHECK (booking_count >= 0);

CREATE OR REPLACE FUNCTION bi_publish.refresh_snapshot() RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 stamp timestamptz;

 cap_rows bigint;

 book_rows bigint;

BEGIN
 PERFORM public.refresh_monthly_workload(true);
 -- Direct callers and the backend command serialize on the same key.
 PERFORM pg_advisory_xact_lock(8937141);

 stamp := clock_timestamp();

 -- One statement reads both sources; therefore both marts see the same MV/appointment state.
 CREATE TEMP TABLE bi_stage ON COMMIT DROP AS
 WITH capacity AS (
  SELECT 'capacity'::text AS kind, w.month_start, coalesce(s.specialty,'Не указана') AS specialty,
   sum(w.working_minutes) AS working_minutes, sum(w.completed_minutes) AS completed_minutes,
   sum(w.completed_count) AS completed_count, NULL::text AS status, NULL::bigint AS booking_count
  FROM public.mv_monthly_workload w JOIN public.staff s ON s.id=w.doctor_id
  GROUP BY 1,2,3
 ), booking AS (
  SELECT 'booking'::text AS kind, date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
   coalesce(s.specialty,'Не указана') AS specialty, NULL::numeric AS working_minutes, NULL::numeric AS completed_minutes,
   NULL::bigint AS completed_count, a.status, count(*) AS booking_count
  FROM public.appointment a JOIN public.staff s ON s.id=a.doctor_id
  GROUP BY 1,2,3,7
 )
 SELECT * FROM capacity UNION ALL SELECT * FROM booking;

 DELETE FROM bi_publish.capacity_monthly;

 INSERT INTO bi_publish.capacity_monthly
 SELECT month_start, specialty, working_minutes, completed_minutes, completed_count, stamp
 FROM bi_stage WHERE kind='capacity';

 GET DIAGNOSTICS cap_rows = ROW_COUNT;

 DELETE FROM bi_publish.booking_monthly;

 INSERT INTO bi_publish.booking_monthly
 SELECT month_start, specialty, status, booking_count, stamp
 FROM bi_stage WHERE kind='booking';

 GET DIAGNOSTICS book_rows = ROW_COUNT;

 INSERT INTO bi_publish.snapshot_run(refreshed_at, capacity_rows, booking_rows, source)
 VALUES (stamp, cap_rows, book_rows, 'manual');

 INSERT INTO bi_publish.snapshot_status VALUES(stamp)
 ON CONFLICT ((true)) DO UPDATE SET refreshed_at=excluded.refreshed_at;

 RETURN stamp;

END $$;
