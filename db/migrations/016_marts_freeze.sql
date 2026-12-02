-- 016: a closed Moscow month is frozen in every mart. Current and future months are rebuilt on each
-- publication; closed rows are inserted once and then left untouched (ON CONFLICT DO NOTHING), so a
-- later edit of the source data cannot rewrite published history.
CREATE OR REPLACE FUNCTION bi_publish.refresh_snapshot() RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 stamp timestamptz;

 cap_rows bigint;

 book_rows bigint;

 cutoff date := date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date;

BEGIN
 PERFORM public.refresh_monthly_workload(true);
 -- Direct callers and the backend command serialize on the same key.
 PERFORM pg_advisory_xact_lock(8937141);

 stamp := clock_timestamp();

 -- One statement reads both sources; therefore both marts see the same MV/appointment state.
 -- A second publication in the same transaction reuses the session: drop the previous staging table.
 DROP TABLE IF EXISTS bi_stage;

 CREATE TEMP TABLE bi_stage ON COMMIT DROP AS
 WITH capacity AS (
  SELECT w.month_start, coalesce(s.specialty,'Не указана') AS specialty,
   sum(w.working_minutes) AS working_minutes, sum(w.completed_minutes) AS completed_minutes,
   sum(w.completed_count) AS completed_count
  FROM public.mv_monthly_workload w JOIN public.staff s ON s.id=w.doctor_id
  GROUP BY 1,2
 ), booking AS (
  SELECT date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
   coalesce(s.specialty,'Не указана') AS specialty, a.status, count(*) AS booking_count
  FROM public.appointment a JOIN public.staff s ON s.id=a.doctor_id
  GROUP BY 1,2,3
 ), clinic AS (
  SELECT coalesce(c.month_start,b.month_start) AS month_start,
   coalesce(c.specialty,b.specialty) AS specialty,
   coalesce(c.working_minutes,0) AS working_minutes,
   coalesce(c.completed_minutes,0) AS completed_minutes,
   coalesce(c.completed_count,0) AS completed_count,
   coalesce(sum(b.booking_count),0)::bigint AS bookings,
   coalesce(sum(b.booking_count) FILTER (WHERE b.status='CANCELLED'),0)::bigint AS cancelled
  FROM capacity c FULL JOIN booking b ON b.month_start=c.month_start AND b.specialty=c.specialty
  GROUP BY c.month_start,c.specialty,c.working_minutes,c.completed_minutes,c.completed_count,b.month_start,b.specialty
 )
 SELECT 'capacity'::text AS kind, month_start, specialty, working_minutes, completed_minutes, completed_count,
  NULL::text AS status, NULL::bigint AS booking_count, NULL::bigint AS bookings, NULL::bigint AS cancelled
 FROM capacity
 UNION ALL
 SELECT 'booking', month_start, specialty, NULL, NULL, NULL, status, booking_count, NULL, NULL
 FROM booking
 UNION ALL
 SELECT 'clinic', month_start, specialty, working_minutes, completed_minutes, completed_count, NULL, NULL, bookings, cancelled
 FROM clinic;

 DELETE FROM bi_publish.capacity_monthly WHERE month_start >= cutoff;

 INSERT INTO bi_publish.capacity_monthly(month_start,current_specialty,working_minutes,completed_minutes,completed_count,refreshed_at)
 SELECT month_start,specialty,working_minutes,completed_minutes,completed_count,stamp
 FROM bi_stage WHERE kind='capacity' AND month_start>=cutoff
 ON CONFLICT (month_start,current_specialty) DO NOTHING;

 DELETE FROM bi_publish.booking_monthly WHERE month_start >= cutoff;

 INSERT INTO bi_publish.booking_monthly(month_start,current_specialty,status,booking_count,refreshed_at)
 SELECT month_start,specialty,status,booking_count,stamp
 FROM bi_stage WHERE kind='booking' AND month_start>=cutoff
 ON CONFLICT (month_start,current_specialty,status) DO NOTHING;

 DELETE FROM bi_publish.clinic_monthly WHERE month_start >= cutoff;

 INSERT INTO bi_publish.clinic_monthly(month_start,specialty,working_minutes,completed_minutes,completed_count,bookings,cancelled,refreshed_at)
 SELECT month_start,specialty,working_minutes,completed_minutes,completed_count,bookings,cancelled,stamp
 FROM bi_stage WHERE kind='clinic' AND month_start>=cutoff
 ON CONFLICT (month_start,specialty) DO NOTHING;

 -- Counters describe the whole published mart, frozen and rebuilt rows alike.
 SELECT count(*) INTO cap_rows FROM bi_publish.capacity_monthly;

 SELECT count(*) INTO book_rows FROM bi_publish.booking_monthly;

 INSERT INTO bi_publish.snapshot_run(refreshed_at, capacity_rows, booking_rows, source)
 VALUES (stamp, cap_rows, book_rows, 'manual');

 INSERT INTO bi_publish.snapshot_status VALUES(stamp)
 ON CONFLICT ((true)) DO UPDATE SET refreshed_at=excluded.refreshed_at;

 RETURN stamp;

END $$;
