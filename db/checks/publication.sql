\ir assertions.sql

SET TIME ZONE 'Europe/Moscow';

BEGIN;

SELECT h.id AS hist_shift,h.starts_at AS hist_start
FROM public.schedule h JOIN public.staff d ON d.id=h.doctor_id
WHERE d.login='doctor' AND h.starts_at<date_trunc('month',now())
ORDER BY h.starts_at LIMIT 1 \gset

SELECT s.id AS open_shift,s.starts_at AS open_start
FROM public.schedule s JOIN public.staff d ON d.id=s.doctor_id
WHERE d.login='doctor' AND s.starts_at>=date_trunc('month',now()) AND s.starts_at<date_trunc('month',now())+interval '1 month'
ORDER BY s.starts_at DESC LIMIT 1 \gset

INSERT INTO public.appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
SELECT (SELECT id FROM public.patient WHERE identity_ref='DEMO-15'),d.id,:'hist_shift'::uuid,
 :'hist_start'::timestamptz+interval '5 hours',:'hist_start'::timestamptz+interval '5 hours 30 minutes','BOOKED',
 (SELECT id FROM public.staff WHERE login='registrar'),gen_random_uuid(),'freeze-check'
FROM public.staff d WHERE d.login='doctor'
RETURNING id AS frozen_booked \gset

SELECT bi_publish.refresh_snapshot() AS stamp \gset

SELECT pg_temp.check_that((SELECT count(*)=1 FROM bi_publish.snapshot_run WHERE refreshed_at=:'stamp'),'one publication run recorded');

SELECT pg_temp.check_that((SELECT count(*)=0 FROM bi_publish.clinic_monthly WHERE completed_minutes>working_minutes)
 AND (SELECT count(*)=0 FROM bi_publish.clinic_monthly WHERE cancelled>bookings),'clinic keeps completed minutes within the plan');

CREATE TEMP TABLE frozen_clinic AS
 SELECT * FROM bi_publish.clinic_monthly WHERE month_start<date_trunc('month',now())::date;

SELECT pg_temp.check_that((SELECT count(*)>0 FROM frozen_clinic),'freeze: the fixture has closed months');

INSERT INTO public.schedule(doctor_id,starts_at,ends_at)
SELECT s.doctor_id,date_trunc('month',now())-interval '1 month'+time '10:00',
 date_trunc('month',now())-interval '1 month'+time '11:00'
FROM public.schedule s JOIN public.staff d ON d.id=s.doctor_id
WHERE d.login='doctor' AND s.starts_at<date_trunc('month',now())
ORDER BY s.starts_at DESC LIMIT 1;

UPDATE public.appointment SET schedule_id=:'open_shift'::uuid,
 starts_at=:'open_start'::timestamptz+interval '9 hours',ends_at=:'open_start'::timestamptz+interval '9 hours 30 minutes',
 version=version+1 WHERE id=:'frozen_booked'::uuid;

SELECT pg_temp.check_that(
 (SELECT starts_at>=date_trunc('month',now()) FROM public.appointment WHERE id=:'frozen_booked'::uuid)
 AND NOT EXISTS(SELECT FROM public.appointment WHERE status='BOOKED'
  AND (starts_at AT TIME ZONE 'Europe/Moscow')<date_trunc('month',now() AT TIME ZONE 'Europe/Moscow'))
 AND EXISTS(SELECT FROM public.schedule WHERE starts_at=date_trunc('month',now())-interval '1 month'+time '10:00'
  AND ends_at=date_trunc('month',now())-interval '1 month'+time '11:00'),
 'freeze: closed-month source data changed after the first publication');

SELECT bi_publish.refresh_snapshot() AS stamp2 \gset

SELECT pg_temp.check_that(
 NOT EXISTS (TABLE frozen_clinic EXCEPT TABLE bi_publish.clinic_monthly)
 AND NOT EXISTS (SELECT * FROM bi_publish.clinic_monthly WHERE month_start<date_trunc('month',now())::date
                 EXCEPT TABLE frozen_clinic),
 'freeze: closed months keep all values and their first publication time');

SELECT pg_temp.check_that((
 SELECT sum(w.working_minutes)>(SELECT working_minutes FROM frozen_clinic
  WHERE month_start=(date_trunc('month',now())::date-interval '1 month')::date AND current_specialty='Терапия')
 FROM public.v_monthly_workload w JOIN public.staff s ON s.id=w.doctor_id
 WHERE w.month_start=(date_trunc('month',now())::date-interval '1 month')::date AND s.specialty='Терапия'
),'freeze: recomputation would have changed the closed month');

SELECT pg_temp.check_that((
 SELECT bool_and(refreshed_at=:'stamp2') FROM bi_publish.clinic_monthly
 WHERE month_start>=date_trunc('month',now())::date
),'freeze: current and future months are rebuilt with the new stamp');

SELECT pg_temp.check_that((
 SELECT clinic_rows=(SELECT count(*) FROM bi_publish.clinic_monthly)
 FROM bi_publish.snapshot_run r JOIN bi_publish.snapshot_status s ON s.snapshot_id=r.id
 WHERE s.refreshed_at=:'stamp2'
),'freeze: the latest run counts frozen and rebuilt rows');

SELECT bi_publish.rollback_snapshot(id) FROM bi_publish.snapshot_run WHERE refreshed_at=:'stamp';

SELECT pg_temp.check_that((
 SELECT bool_and(refreshed_at=:'stamp') FROM bi_publish.clinic_monthly
 WHERE month_start>=date_trunc('month',now())::date
),'rollback restores the original publication time');

ROLLBACK;
