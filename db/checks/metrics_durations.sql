CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

SELECT pg_temp.check_that(
 (SELECT count(*)=30 AND min(minutes)=30 AND max(minutes)=30 AND avg(minutes)=30
  FROM public.v_completed_slots),
 'K4: 30 completed visits hold 30 reserved minutes each in v_completed_slots (ends_at - starts_at)');

SELECT pg_temp.check_that(
 (SELECT count(*)=30
  AND bool_and(extract(epoch FROM closed_at-opened_at)/60=35)
  AND avg(extract(epoch FROM closed_at-opened_at)/60)=35
  FROM public.encounter WHERE closed_at IS NOT NULL),
 'K5: 30 closed encounters hold 35 operational minutes each in encounter (closed_at - opened_at)');

SELECT pg_temp.check_that(
 NOT EXISTS(SELECT 1 FROM information_schema.columns
  WHERE table_schema='public' AND table_name='v_completed_slots'
   AND column_name IN ('opened_at','closed_at'))
 AND NOT EXISTS(SELECT 1 FROM information_schema.columns
  WHERE table_schema='public' AND table_name='encounter'
   AND column_name IN ('starts_at','ends_at')),
 'K4/K5: reserved minutes read appointment slot columns only; operational minutes read encounter opened_at/closed_at only');

SELECT pg_temp.check_that(
 (SELECT count(*)=30 FROM public.v_completed_slots v JOIN public.encounter e ON e.appointment_id=v.id
  WHERE v.minutes=30 AND extract(epoch FROM e.closed_at-e.opened_at)/60=35)
 AND (SELECT avg(minutes) FROM public.v_completed_slots)
  <>(SELECT avg(extract(epoch FROM closed_at-opened_at)/60) FROM public.encounter WHERE closed_at IS NOT NULL),
 'K4/K5: the same visits give 30 reserved and 35 operational minutes; the averages differ');

WITH k4 AS (
 SELECT date_trunc('month',v.starts_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
  count(*) AS visits,avg(v.minutes) AS minutes
 FROM public.v_completed_slots v GROUP BY 1
), k5 AS (
 SELECT date_trunc('month',e.closed_at AT TIME ZONE 'Europe/Moscow')::date AS month_start,
  count(*) AS visits,avg(extract(epoch FROM e.closed_at-e.opened_at)/60) AS minutes
 FROM public.encounter e WHERE e.closed_at IS NOT NULL GROUP BY 1
), cutoff AS (
 SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date AS month_start
)
SELECT pg_temp.check_that(
 (SELECT count(*)=3 AND bool_and(month_start<(SELECT month_start FROM cutoff)) FROM k4)
 AND (SELECT count(*)=3 AND bool_and(month_start<(SELECT month_start FROM cutoff)) FROM k5)
 AND (SELECT count(*)=3 AND bool_and(visits=10 AND minutes=30) FROM k4)
 AND (SELECT count(*)=3 AND bool_and(visits=10 AND minutes=35) FROM k5)
 AND (SELECT count(*)=3 FROM k4 JOIN k5 USING(month_start))
 AND (SELECT bool_and(k4.minutes<>k5.minutes) FROM k4 JOIN k5 USING(month_start)),
 'K4/K5: each of the three closed months holds 10 visits at 30 reserved and 35 operational minutes, and the values differ');
