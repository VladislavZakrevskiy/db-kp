-- 015: plan is capacity, work is elapsed time. Order matters:
-- 1) the materialized view is dropped first, because a materialized view freezes its column list;
-- 2) the old monthly view is dropped/recreated with planned/worked columns (nothing depends on it then);
-- 3) a fresh MV is created from the new definition (CREATE ... AS SELECT populates it) and its grant restored.
DROP MATERIALIZED VIEW public.mv_monthly_workload;

DROP VIEW public.v_monthly_workload;

DROP VIEW public.v_workload_parts;

CREATE VIEW public.v_workload_parts AS
 WITH intervals AS (
  SELECT doctor_id, starts_at, ends_at, false AS completed FROM public.schedule UNION ALL
  SELECT doctor_id, starts_at, ends_at, true FROM public.v_completed_slots
 ) SELECT doctor_id,m::date AS month_start,completed,starts_at,ends_at,
  starts_at >= (m AT TIME ZONE 'Europe/Moscow') AS begins_in_month,
  extract(epoch FROM least(ends_at, (m+interval '1 month') AT TIME ZONE 'Europe/Moscow')-greatest(starts_at,m AT TIME ZONE 'Europe/Moscow'))/60 AS minutes
 FROM intervals i CROSS JOIN LATERAL generate_series(date_trunc('month',starts_at AT TIME ZONE 'Europe/Moscow'),
 date_trunc('month',(ends_at-interval '1 microsecond') AT TIME ZONE 'Europe/Moscow'),interval '1 month') m;

-- planned minutes keep the whole shift; worked minutes are clipped to what already elapsed.
CREATE VIEW public.v_workload_base AS
 SELECT doctor_id,month_start,
  sum(minutes) FILTER(WHERE NOT completed) AS planned_minutes,
  sum(least(minutes,greatest(0,extract(epoch FROM least(ends_at,clock_timestamp())
   -greatest(starts_at,month_start AT TIME ZONE 'Europe/Moscow'))/60))) FILTER(WHERE NOT completed) AS worked_minutes,
  sum(minutes) FILTER(WHERE completed) AS completed_minutes,
  count(*) FILTER(WHERE completed AND begins_in_month)::integer AS completed_count
 FROM public.v_workload_parts GROUP BY doctor_id,month_start;

CREATE VIEW public.v_monthly_workload AS
 WITH bounds AS (SELECT min(month_start) AS lo,max(month_start) AS hi FROM public.v_workload_parts),
 grid AS (SELECT doctor_id,m::date AS month_start FROM public.v_workload_doctors CROSS JOIN bounds
 CROSS JOIN LATERAL generate_series(lo::timestamp,hi::timestamp,interval '1 month') m),
 joined AS (SELECT g.*,coalesce(b.planned_minutes,0) AS planned_minutes,coalesce(b.worked_minutes,0) AS worked_minutes,
 coalesce(b.completed_minutes,0) AS completed_minutes,coalesce(b.completed_count,0) AS completed_count
 FROM grid g LEFT JOIN public.v_workload_base b USING(doctor_id,month_start)),
 ratios AS (SELECT j.*,j.planned_minutes AS working_minutes,j.completed_minutes/nullif(j.worked_minutes,0) AS utilization FROM joined j)
 SELECT r.*,utilization-lag(utilization) OVER(PARTITION BY doctor_id ORDER BY month_start) AS delta FROM ratios r;

CREATE MATERIALIZED VIEW public.mv_monthly_workload AS SELECT * FROM public.v_monthly_workload;

GRANT SELECT ON public.mv_monthly_workload TO mis_app;
