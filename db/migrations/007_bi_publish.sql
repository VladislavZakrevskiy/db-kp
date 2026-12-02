CREATE SCHEMA bi_publish;

CREATE TABLE bi_publish.capacity_monthly (
 month_start date NOT NULL, current_specialty text NOT NULL,
 working_minutes numeric NOT NULL, completed_minutes numeric NOT NULL, completed_count bigint NOT NULL,
 PRIMARY KEY (month_start,current_specialty)
);

CREATE TABLE bi_publish.booking_monthly (
 month_start date NOT NULL, current_specialty text NOT NULL, status text NOT NULL, booking_count bigint NOT NULL,
 PRIMARY KEY (month_start,current_specialty,status)
);

CREATE TABLE bi_publish.snapshot_status (refreshed_at timestamptz NOT NULL);

CREATE UNIQUE INDEX snapshot_singleton ON bi_publish.snapshot_status ((true));

CREATE FUNCTION bi_publish.refresh_snapshot() RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE stamp timestamptz;

BEGIN
 PERFORM public.refresh_monthly_workload(true);

 DELETE FROM bi_publish.capacity_monthly;

 INSERT INTO bi_publish.capacity_monthly
 SELECT w.month_start, coalesce(s.specialty,'Не указана'), sum(w.working_minutes), sum(w.completed_minutes), sum(w.completed_count)
 FROM public.mv_monthly_workload w JOIN public.staff s ON s.id=w.doctor_id GROUP BY 1,2;

 DELETE FROM bi_publish.booking_monthly;

 INSERT INTO bi_publish.booking_monthly
 SELECT date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date, coalesce(s.specialty,'Не указана'), a.status, count(*)
 FROM public.appointment a JOIN public.staff s ON s.id=a.doctor_id GROUP BY 1,2,3;

 INSERT INTO bi_publish.snapshot_status VALUES(clock_timestamp())
 ON CONFLICT ((true)) DO UPDATE SET refreshed_at=excluded.refreshed_at RETURNING refreshed_at INTO stamp;

 RETURN stamp;

END $$;

REVOKE ALL ON FUNCTION bi_publish.refresh_snapshot() FROM PUBLIC;

GRANT USAGE ON SCHEMA bi_publish TO mis_app;

GRANT SELECT ON bi_publish.snapshot_status TO mis_app;

GRANT EXECUTE ON FUNCTION bi_publish.refresh_snapshot() TO mis_app;
