CREATE VIEW v_appointment_register AS
  SELECT a.*, p.full_name AS patient_name, d.full_name AS doctor_name
  FROM appointment a
  JOIN patient p ON p.id = a.patient_id
  JOIN staff d ON d.id = a.doctor_id;

CREATE VIEW v_result_queue AS
  SELECT r.*, f.responsible_doctor_id FROM referral f
  CROSS JOIN LATERAL (
    SELECT rv.* FROM result_version rv
    WHERE rv.referral_id = f.id
    ORDER BY rv.version DESC
    LIMIT 1
  ) r
  WHERE f.cancelled_at IS NULL AND NOT EXISTS (SELECT FROM result_review z WHERE z.result_id = r.id);

CREATE VIEW v_active_doctors AS
  SELECT id, full_name, specialty, active
  FROM staff
  WHERE role = 'doctor' AND active
  WITH CASCADED CHECK OPTION;

CREATE VIEW v_completed_slots AS
  SELECT a.id, a.patient_id, a.doctor_id, a.starts_at, a.ends_at, extract(epoch FROM a.ends_at-a.starts_at)/60 AS minutes
  FROM appointment a
  JOIN encounter e ON e.appointment_id = a.id
  WHERE a.status = 'COMPLETED' AND e.closed_at IS NOT NULL;

CREATE VIEW v_patient_visit_sequence AS
  SELECT id, patient_id, starts_at,
         starts_at - lag(starts_at) OVER (PARTITION BY patient_id ORDER BY starts_at, id) AS since_previous
  FROM v_completed_slots;

CREATE VIEW v_visit_contribution AS
  SELECT id, doctor_id, minutes, total_minutes, minutes/nullif(total_minutes, 0) AS contribution
  FROM (SELECT s.*, sum(minutes) OVER (PARTITION BY doctor_id) AS total_minutes FROM v_completed_slots s) t;

CREATE VIEW v_workload_doctors AS
  SELECT id AS doctor_id FROM staff WHERE role = 'doctor'
  UNION
  SELECT doctor_id FROM schedule;

CREATE VIEW v_doctor_workload_rank AS
  SELECT d.id AS doctor_id, d.specialty, count(s.id) AS completed_count,
         dense_rank() OVER (PARTITION BY d.specialty ORDER BY count(s.id) DESC) AS place
  FROM v_workload_doctors p
  JOIN staff d ON d.id = p.doctor_id
  LEFT JOIN v_completed_slots s ON s.doctor_id = d.id
  GROUP BY d.id;

CREATE VIEW public.v_workload_parts AS
  WITH intervals AS (
    SELECT doctor_id, starts_at, ends_at, false AS completed FROM public.schedule UNION ALL
    SELECT doctor_id, starts_at, ends_at, true FROM public.v_completed_slots
  )
  SELECT doctor_id, m::date AS month_start, completed, starts_at, ends_at,
    starts_at >= (m AT TIME ZONE 'Europe/Moscow') AS begins_in_month,
    extract(epoch FROM least(ends_at, (m+interval '1 month') AT TIME ZONE 'Europe/Moscow')-greatest(starts_at, m AT TIME ZONE 'Europe/Moscow'))/60 AS minutes
  FROM intervals i
  CROSS JOIN LATERAL generate_series(
    date_trunc('month', starts_at AT TIME ZONE 'Europe/Moscow'),
    date_trunc('month', (ends_at - interval '1 microsecond') AT TIME ZONE 'Europe/Moscow'),
    interval '1 month'
  ) m;

-- planned minutes keep the whole shift; worked minutes are clipped to what already elapsed.
CREATE VIEW public.v_workload_base AS
  SELECT doctor_id, month_start,
    sum(minutes) FILTER (WHERE NOT completed) AS planned_minutes,
    sum(least(minutes, greatest(0, extract(epoch FROM least(ends_at, clock_timestamp())
      -greatest(starts_at, month_start AT TIME ZONE 'Europe/Moscow'))/60))) FILTER (WHERE NOT completed) AS worked_minutes,
    sum(minutes) FILTER (WHERE completed) AS completed_minutes,
    count(*) FILTER (WHERE completed AND begins_in_month)::integer AS completed_count
  FROM public.v_workload_parts GROUP BY doctor_id, month_start;

CREATE VIEW public.v_monthly_workload AS
  WITH bounds AS (
    SELECT min(month_start) AS lo, max(month_start) AS hi
    FROM public.v_workload_parts
  ), grid AS (
    SELECT doctor_id, m::date AS month_start
    FROM public.v_workload_doctors
    CROSS JOIN bounds
    CROSS JOIN LATERAL generate_series(lo::timestamp, hi::timestamp, interval '1 month') m
  ), joined AS (
    SELECT g.*,
           coalesce(b.planned_minutes, 0) AS planned_minutes,
           coalesce(b.worked_minutes, 0) AS worked_minutes,
           coalesce(b.completed_minutes, 0) AS completed_minutes,
           coalesce(b.completed_count, 0) AS completed_count
    FROM grid g
    LEFT JOIN public.v_workload_base b USING (doctor_id, month_start)
  ), ratios AS (
    SELECT j.*, j.planned_minutes AS working_minutes,
           j.completed_minutes / nullif(j.worked_minutes, 0) AS utilization
    FROM joined j
  )
  SELECT r.*, utilization - lag(utilization) OVER (PARTITION BY doctor_id ORDER BY month_start) AS delta
  FROM ratios r;

CREATE MATERIALIZED VIEW public.mv_monthly_workload AS SELECT * FROM public.v_monthly_workload;

CREATE TABLE workload_refresh (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    refreshed_at timestamptz NOT NULL
);

INSERT INTO workload_refresh VALUES (true, clock_timestamp());

CREATE FUNCTION refresh_monthly_workload(force_refresh boolean DEFAULT false) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE t timestamptz;

BEGIN
  SELECT refreshed_at INTO STRICT t FROM public.workload_refresh;

  IF force_refresh OR (t AT TIME ZONE 'Europe/Moscow')::date < (clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date THEN
    SELECT refreshed_at INTO STRICT t FROM public.workload_refresh FOR UPDATE;

    IF force_refresh OR (t AT TIME ZONE 'Europe/Moscow')::date < (clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date THEN
      REFRESH MATERIALIZED VIEW public.mv_monthly_workload;

      UPDATE public.workload_refresh SET refreshed_at = clock_timestamp() RETURNING refreshed_at INTO t;
    END IF;
  END IF;

  RETURN t;
END $$;

CREATE FUNCTION lock_result_version(target uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT id FROM public.result_version WHERE id = target FOR UPDATE
$$;

REVOKE ALL ON FUNCTION lock_result_version(uuid), refresh_monthly_workload(boolean) FROM PUBLIC;

GRANT SELECT ON v_appointment_register, v_result_queue, mv_monthly_workload, workload_refresh TO mis_app;

GRANT EXECUTE ON FUNCTION lock_result_version(uuid), refresh_monthly_workload(boolean) TO mis_app;
