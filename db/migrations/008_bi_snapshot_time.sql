-- Preserve the time of an already published snapshot; upgrading is not a refresh.
ALTER TABLE bi_publish.capacity_monthly ADD COLUMN refreshed_at timestamptz;

ALTER TABLE bi_publish.booking_monthly ADD COLUMN refreshed_at timestamptz;

UPDATE bi_publish.capacity_monthly SET refreshed_at=(SELECT refreshed_at FROM bi_publish.snapshot_status);

UPDATE bi_publish.booking_monthly SET refreshed_at=(SELECT refreshed_at FROM bi_publish.snapshot_status);

ALTER TABLE bi_publish.capacity_monthly ALTER COLUMN refreshed_at SET NOT NULL;

ALTER TABLE bi_publish.booking_monthly ALTER COLUMN refreshed_at SET NOT NULL;

CREATE OR REPLACE FUNCTION bi_publish.refresh_snapshot() RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE stamp timestamptz;

BEGIN
 PERFORM public.refresh_monthly_workload(true);

 stamp := clock_timestamp();

 DELETE FROM bi_publish.capacity_monthly;

 INSERT INTO bi_publish.capacity_monthly
 SELECT w.month_start, coalesce(s.specialty,'Не указана'), sum(w.working_minutes), sum(w.completed_minutes), sum(w.completed_count), stamp
 FROM public.mv_monthly_workload w JOIN public.staff s ON s.id=w.doctor_id GROUP BY 1,2;

 DELETE FROM bi_publish.booking_monthly;

 INSERT INTO bi_publish.booking_monthly
 SELECT date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date, coalesce(s.specialty,'Не указана'), a.status, count(*), stamp
 FROM public.appointment a JOIN public.staff s ON s.id=a.doctor_id GROUP BY 1,2,3;

 INSERT INTO bi_publish.snapshot_status VALUES(stamp)
 ON CONFLICT ((true)) DO UPDATE SET refreshed_at=excluded.refreshed_at;

 RETURN stamp;

END $$;
