CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

WITH cutoff AS (
 SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date AS m
), closed AS (
 SELECT w.month_start,w.doctor_id,w.working_minutes,w.completed_minutes,w.utilization
 FROM public.v_monthly_workload w JOIN public.staff s ON s.id=w.doctor_id
 WHERE s.role='doctor' AND w.month_start<(SELECT m FROM cutoff)
)
SELECT pg_temp.check_that(
 (SELECT count(DISTINCT month_start)=3 AND count(*)=9 FROM closed)
 AND (SELECT count(*)=6 AND bool_and(working_minutes=480 AND completed_minutes=150 AND utilization=0.3125)
  FROM closed WHERE working_minutes>0)
 AND (SELECT count(*)=3 AND bool_and(working_minutes=0 AND completed_minutes=0 AND utilization IS NULL)
  FROM closed WHERE working_minutes=0)
 AND (SELECT bool_and(sw=960 AND sc=300 AND sc/nullif(sw,0)=0.3125)
  FROM (SELECT month_start,sum(working_minutes) sw,sum(completed_minutes) sc FROM closed GROUP BY 1) x),
 'K1: closed-month doctor load is 150/480 = 0.3125; zero working minutes give NULL, not 0');

WITH cutoff AS (
 SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date AS m
), closed AS (
 SELECT w.month_start,s.specialty,w.working_minutes,w.completed_minutes
 FROM public.v_monthly_workload w JOIN public.staff s ON s.id=w.doctor_id
 WHERE s.role='doctor' AND w.month_start<(SELECT m FROM cutoff)
), spec AS (
 SELECT month_start,specialty,sum(working_minutes) AS w,sum(completed_minutes) AS c FROM closed GROUP BY 1,2
)
SELECT pg_temp.check_that(
 (SELECT count(*)=3 AND bool_and(w=960 AND c=300 AND c/nullif(w,0)=0.3125) FROM spec)
 AND NOT EXISTS(SELECT 1 FROM closed WHERE specialty IS NULL)
 AND (SELECT count(*)=0 FROM public.v_monthly_workload w JOIN public.staff s ON s.id=w.doctor_id
  WHERE s.role<>'doctor' AND (w.working_minutes>0 OR w.completed_minutes>0)),
 'K2: one current specialty carries 300/960 = 0.3125; the axis holds doctors only, never "Не указана" with minutes');

WITH visits AS (
 SELECT date_trunc('month',v.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
  count(*) AS visits,sum(v.minutes) AS minutes
 FROM public.v_completed_slots v GROUP BY 1
), counted AS (
 SELECT w.month_start,sum(w.completed_count) AS started
 FROM public.v_monthly_workload w JOIN public.staff s ON s.id=w.doctor_id
 WHERE s.role='doctor' GROUP BY 1
)
SELECT pg_temp.check_that(
 (SELECT count(*)=3 AND bool_and(visits=10 AND minutes=300) FROM visits)
 AND (SELECT count(*)=30 FROM public.v_completed_slots)
 AND (SELECT bool_and(c.started=v.visits) FROM visits v JOIN counted c USING(month_start)),
 'K3: 10 completed slots and 300 reserved minutes per closed month; this is booked time, not treatment time');

WITH cutoff AS (
 SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date AS m
), closed AS (
 SELECT date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month,
  count(*) AS bookings,count(*) FILTER (WHERE a.status='CANCELLED') AS cancelled
 FROM public.appointment a
 WHERE date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date<(SELECT m FROM cutoff)
 GROUP BY 1
)
SELECT pg_temp.check_that(
 (SELECT count(*)=3 AND bool_and(bookings=12 AND cancelled=2 AND cancelled::numeric/bookings=2::numeric/12) FROM closed)
 AND (SELECT sum(bookings)=36 AND sum(cancelled)=6 FROM closed)
 AND (SELECT sum(bookings) FROM closed)=(SELECT count(*) FROM public.appointment a
  WHERE date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date<(SELECT m FROM cutoff)),
 'K6: closed-month cancellation share is 2/12; the denominator is every appointment, not a no-show count');

SELECT pg_temp.check_that(
 NOT EXISTS(SELECT 1 FROM public.appointment WHERE status='NO_SHOW')
 AND NOT EXISTS(SELECT 1 FROM information_schema.columns
  WHERE table_schema='public' AND table_name='appointment' AND column_name IN ('no_show','attendance','visited'))
 AND NOT EXISTS(SELECT 1 FROM pg_constraint
  WHERE conrelid='public.appointment'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%NO_SHOW%'),
 'K7: NO_SHOW is not a status and appointment has no attendance field; the no-show metric is undefined and must not be computed or published');

SELECT pg_temp.check_that(
 (SELECT count(*)=18 FROM public.v_result_queue)
 AND NOT EXISTS(SELECT 1 FROM public.v_result_queue q JOIN public.result_version r
  ON r.referral_id=q.referral_id AND r.version>q.version)
 AND NOT EXISTS(SELECT 1 FROM public.v_result_queue q JOIN public.result_review z ON z.result_id=q.id)
 AND NOT EXISTS(SELECT 1 FROM public.v_result_queue q JOIN public.referral f
  ON f.id=q.referral_id WHERE f.cancelled_at IS NOT NULL),
 'K8: 18 active referrals hold a latest result without a conclusion; the queue is an as-of count, not a monthly KPI');

SELECT pg_temp.check_that(
 (SELECT count(*)=1 FROM public.referral f
  WHERE f.cancelled_at IS NULL AND NOT EXISTS(SELECT 1 FROM public.result_version r WHERE r.referral_id=f.id))
 AND (SELECT count(*)=0 FROM public.v_result_queue q
  WHERE NOT EXISTS(SELECT 1 FROM public.result_version r WHERE r.referral_id=q.referral_id)),
 'K8: one active referral has no result at all — a separate metric, never "queue 19"');

WITH seq AS (
 SELECT patient_id,since_previous FROM public.v_patient_visit_sequence
), per_patient AS (
 SELECT patient_id,count(*) AS visits FROM seq GROUP BY 1
), months AS (
 SELECT date_trunc('month',starts_at AT TIME ZONE 'Europe/Moscow')::date AS month,
  count(*) FILTER (WHERE since_previous IS NULL) AS first_visits,
  count(*) FILTER (WHERE since_previous IS NOT NULL) AS repeat_visits
 FROM public.v_patient_visit_sequence GROUP BY 1
)
SELECT pg_temp.check_that(
 (SELECT count(*)=30 AND count(DISTINCT patient_id)=12 FROM seq)
 AND (SELECT count(*)=38 FROM public.appointment)
 AND (SELECT round(count(*)::numeric/count(DISTINCT patient_id),4)=2.5 FROM seq)
 AND (SELECT count(*)=12 AND bool_and(visits>1) FROM per_patient)
 AND (SELECT count(*)=3 FROM months)
 AND (SELECT sum(first_visits)=12 AND sum(repeat_visits)=18 FROM months)
 AND (SELECT count(*) FILTER (WHERE since_previous IS NULL)=12
  AND count(*) FILTER (WHERE since_previous>interval '0')=18
  AND count(*) FILTER (WHERE since_previous<=interval '0')=0 FROM seq),
 'K9: 30 visits by 12 patients (38 appointments), 2.5 visits per patient; new=12, returning=18 repeat visits, first gap NULL');

WITH enc AS (
 SELECT e.id,EXISTS(SELECT 1 FROM public.record_version v WHERE v.encounter_id=e.id) AS has_protocol
 FROM public.encounter e
), reviewed AS (
 SELECT min(z.reviewed_at)-r.entered_at AS lag
 FROM public.result_version r JOIN public.result_review z ON z.result_id=r.id
 GROUP BY r.id,r.entered_at
)
SELECT pg_temp.check_that(
 (SELECT count(*)=31 AND count(*) FILTER (WHERE has_protocol)=30 FROM enc)
 AND (SELECT (count(*) FILTER (WHERE has_protocol))::numeric/count(*)=30::numeric/31 FROM enc)
 AND (SELECT count(*) FILTER (WHERE version>1)=0 FROM public.record_version)
 AND (SELECT count(DISTINCT encounter_id)=30 FROM public.record_version)
 AND (SELECT count(*)=12 FROM reviewed)
 AND (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY lag)=interval '0' FROM reviewed)
 AND (SELECT bool_and(lag>=interval '0') FROM reviewed),
 'K10: protocol 30/31; zero corrections (version>1) and median conclusion lag 0 are demo-seed properties, not process evidence');

SELECT pg_temp.check_that(
 (SELECT count(*)=20 AND count(*) FILTER (WHERE phone IS NULL OR btrim(phone)='')=20 FROM public.patient)
 AND (SELECT (count(*) FILTER (WHERE phone IS NULL OR btrim(phone)=''))::numeric/nullif(count(*),0)=1 FROM public.patient),
 'K11: 20 of 20 patient cards lack a usable phone (ratio 1.0) — a fixture data defect, not a product success');

WITH cutoff AS (
 SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date AS m
), closed AS (
 SELECT a.id,EXISTS(SELECT 1 FROM public.encounter e WHERE e.appointment_id=a.id) AS started
 FROM public.appointment a
 WHERE a.status<>'CANCELLED'
  AND date_trunc('month',a.starts_at AT TIME ZONE 'Europe/Moscow')::date<(SELECT m FROM cutoff)
)
SELECT pg_temp.check_that(
 (SELECT count(*)=30 AND count(*) FILTER (WHERE started)=30 FROM closed)
 AND (SELECT (count(*) FILTER (WHERE started))::numeric/nullif(count(*),0)=1.0 FROM closed)
 AND NOT EXISTS(SELECT 1 FROM public.appointment a
  WHERE a.status<>'CANCELLED' AND a.starts_at<=now()
   AND NOT EXISTS(SELECT 1 FROM public.encounter e WHERE e.appointment_id=a.id))
 AND EXISTS(SELECT 1 FROM public.appointment a
  WHERE a.status='BOOKED' AND a.starts_at>now()
   AND NOT EXISTS(SELECT 1 FROM public.encounter e WHERE e.appointment_id=a.id)),
 'K12: closed-month mature conversion started/non-cancelled is 1.0 (30/30); a future booking stays out of the denominator');
