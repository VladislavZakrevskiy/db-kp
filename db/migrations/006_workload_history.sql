-- Every appointment references a shift of the same doctor (appointment_schedule_doctor_fk).
-- A historical shift therefore covers doctors with appointments as well as shifts without any visits.
CREATE VIEW v_workload_doctors AS
 SELECT id AS doctor_id FROM staff WHERE role='doctor'
 UNION
 SELECT doctor_id FROM schedule;

CREATE OR REPLACE VIEW v_doctor_workload_rank AS
 SELECT d.id AS doctor_id,d.specialty,count(s.id) AS completed_count,
 dense_rank() OVER(PARTITION BY d.specialty ORDER BY count(s.id) DESC) AS place
 FROM v_workload_doctors p JOIN staff d ON d.id=p.doctor_id
 LEFT JOIN v_completed_slots s ON s.doctor_id=d.id GROUP BY d.id;

CREATE OR REPLACE VIEW v_monthly_workload AS
 WITH bounds AS (SELECT min(month_start) AS lo,max(month_start) AS hi FROM v_workload_parts),
 grid AS (SELECT doctor_id,m::date AS month_start FROM v_workload_doctors CROSS JOIN bounds
 CROSS JOIN LATERAL generate_series(lo::timestamp,hi::timestamp,interval '1 month') m),
 totals AS (SELECT doctor_id, month_start, sum(minutes) FILTER(WHERE NOT completed) AS working_minutes,
 sum(minutes) FILTER(WHERE completed) AS completed_minutes, count(*) FILTER(WHERE completed AND begins_in_month)::integer AS completed_count
 FROM v_workload_parts GROUP BY doctor_id,month_start),
 joined AS (SELECT g.*,coalesce(working_minutes,0) AS working_minutes,coalesce(completed_minutes,0) AS completed_minutes,
 coalesce(completed_count,0) AS completed_count FROM grid g LEFT JOIN totals USING(doctor_id,month_start)),
 ratios AS (SELECT j.*,completed_minutes/nullif(working_minutes,0) AS utilization FROM joined j)
 SELECT r.*, utilization-lag(utilization) OVER(PARTITION BY doctor_id ORDER BY month_start) AS delta FROM ratios r;

-- Keep object identities and grants; repair even a snapshot refreshed earlier today.
SELECT refresh_monthly_workload(true);
