CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

BEGIN;

SELECT id AS registrar FROM public.staff WHERE login='registrar' \gset
SELECT id AS doctor FROM public.staff WHERE login='doctor' \gset
SELECT id AS doctor2 FROM public.staff WHERE login='doctor2' \gset

SELECT s.id AS shift_id, s.starts_at AS shift_start
FROM public.schedule s JOIN public.staff d ON d.id=s.doctor_id
WHERE d.login='doctor'
 AND (s.starts_at AT TIME ZONE 'Europe/Moscow')::date=(now() AT TIME ZONE 'Europe/Moscow')::date+7
 AND NOT EXISTS(SELECT 1 FROM public.appointment a WHERE a.schedule_id=s.id)
ORDER BY s.starts_at
LIMIT 1 \gset

SELECT pg_temp.check_that((
 SELECT count(*)=1 FROM public.schedule s
 WHERE s.id=:'shift_id'::uuid AND s.doctor_id=:'doctor'::uuid
  AND (s.starts_at AT TIME ZONE 'Europe/Moscow')::date=(now() AT TIME ZONE 'Europe/Moscow')::date+7
  AND NOT EXISTS(SELECT 1 FROM public.appointment a WHERE a.schedule_id=s.id)
),'history: free day+7 shift of the demo doctor is available');

INSERT INTO public.appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
SELECT (SELECT id FROM public.patient ORDER BY identity_ref LIMIT 1),:'doctor'::uuid,:'shift_id'::uuid,
 :'shift_start'::timestamptz,:'shift_start'::timestamptz+interval '30 minutes','BOOKED',:'registrar'::uuid,gen_random_uuid(),'history-check'
RETURNING id AS appointment_id \gset

SELECT pg_temp.check_that((
 SELECT count(*)=1 AND bool_and(event='BOOKED' AND old_starts_at IS NULL AND new_starts_at=:'shift_start'::timestamptz
  AND old_ends_at IS NULL AND new_ends_at=:'shift_start'::timestamptz+interval '30 minutes'
  AND old_doctor_id IS NULL AND old_schedule_id IS NULL AND version=1
  AND old_status IS NULL AND new_status='BOOKED')
 FROM public.appointment_event WHERE appointment_id=:'appointment_id'::uuid
),'history: booking appends one BOOKED event with both bounds, version 1 and the original status');

SELECT set_config('mis.actor_id',:'registrar',true);

SAVEPOINT combined_update;
UPDATE appointment SET version = version + 1 WHERE id = :'appointment_id';
UPDATE appointment
SET starts_at = starts_at + interval '30 minutes', ends_at = ends_at + interval '30 minutes',
    status = 'CANCELLED', cancel_reason = 'Отмена', version = version + 1
WHERE id = :'appointment_id';

SELECT pg_temp.check_that((
  SELECT array_agg(event ORDER BY id) = ARRAY['BOOKED', 'RESCHEDULED', 'CANCELLED']
     AND array_agg(reason ORDER BY id) = ARRAY[NULL, NULL, 'Отмена']
     AND array_agg(version ORDER BY id) = ARRAY[1, 3, 3]
  FROM appointment_event WHERE appointment_id = :'appointment_id'
), 'history: a move and cancellation share a version, only cancellation has a reason');
ROLLBACK TO combined_update;

UPDATE public.appointment SET starts_at=starts_at+interval '30 minutes',ends_at=ends_at+interval '30 minutes',version=version+1
 WHERE id=:'appointment_id'::uuid;

SELECT pg_temp.check_that((
 SELECT count(*)=1 AND bool_and(event='RESCHEDULED' AND old_starts_at=:'shift_start'::timestamptz
  AND new_starts_at=:'shift_start'::timestamptz+interval '30 minutes'
  AND old_ends_at=:'shift_start'::timestamptz+interval '30 minutes'
  AND new_ends_at=:'shift_start'::timestamptz+interval '60 minutes'
  AND old_doctor_id=:'doctor'::uuid AND old_schedule_id=:'shift_id'::uuid AND version=2
  AND old_status='BOOKED' AND new_status='BOOKED' AND actor_id=:'registrar'::uuid)
 FROM public.appointment_event WHERE appointment_id=:'appointment_id'::uuid AND event='RESCHEDULED'
),'history: RESCHEDULED keeps both bounds, the previous doctor and shift, version 2, both statuses and the acting registrar');

UPDATE public.appointment SET status='IN_PROGRESS',version=version+1 WHERE id=:'appointment_id'::uuid;

SELECT pg_temp.check_that((
 SELECT count(*)=1 AND bool_and(old_status='BOOKED' AND new_status='IN_PROGRESS'
  AND old_ends_at=:'shift_start'::timestamptz+interval '60 minutes'
  AND new_ends_at=:'shift_start'::timestamptz+interval '60 minutes'
  AND old_doctor_id=:'doctor'::uuid AND version=3)
 FROM public.appointment_event WHERE appointment_id=:'appointment_id'::uuid AND event='STARTED'
),'history: STARTED records BOOKED as the old status and keeps both bounds at version 3');

UPDATE public.appointment SET status='COMPLETED',version=version+1 WHERE id=:'appointment_id'::uuid;

SELECT pg_temp.check_that((
 SELECT count(*)=1 AND bool_and(old_status='IN_PROGRESS' AND new_status='COMPLETED')
 FROM public.appointment_event WHERE appointment_id=:'appointment_id'::uuid AND event='COMPLETED'
),'history: COMPLETED records IN_PROGRESS as the old status');

SELECT set_config('mis.history_appointment',:'appointment_id',true);

DO $$
DECLARE code text; con text;

BEGIN
 BEGIN
  UPDATE public.appointment SET status='CANCELLED',cancel_reason='Проверка истории',version=version+1
   WHERE id=current_setting('mis.history_appointment')::uuid;

  RAISE EXCEPTION 'accepted: COMPLETED to CANCELLED must be rejected';

 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS code=RETURNED_SQLSTATE,con=CONSTRAINT_NAME;

  IF code<>'23514' OR con<>'appointment_status_transition' THEN
   RAISE EXCEPTION 'expected 23514/appointment_status_transition, got %/%',code,con;
  END IF;
 END;
END $$;

SELECT pg_temp.check_that(
 (SELECT status='COMPLETED' FROM public.appointment WHERE id=:'appointment_id'::uuid)
 AND (SELECT count(*)=4 FROM public.appointment_event WHERE appointment_id=:'appointment_id'::uuid)
 AND NOT EXISTS(SELECT FROM public.appointment_event WHERE appointment_id=:'appointment_id'::uuid AND event='CANCELLED'),
 'history: rejected cancellation keeps COMPLETED and the four recorded events (BOOKED, RESCHEDULED, STARTED, COMPLETED)');

DO $$
BEGIN
 BEGIN
  UPDATE public.appointment_event SET event=event;

  RAISE EXCEPTION 'accepted: appointment_event UPDATE must be rejected';

 EXCEPTION WHEN insufficient_privilege THEN NULL;

 END;

END $$;

DO $$
BEGIN
 BEGIN
  DELETE FROM public.appointment_event;

  RAISE EXCEPTION 'accepted: appointment_event DELETE must be rejected';

 EXCEPTION WHEN insufficient_privilege THEN NULL;

 END;

END $$;

DO $$
BEGIN
 BEGIN
  UPDATE public.schedule_version SET version=version;

  RAISE EXCEPTION 'accepted: schedule_version UPDATE must be rejected';

 EXCEPTION WHEN insufficient_privilege THEN NULL;

 END;

END $$;

DO $$
BEGIN
 BEGIN
  DELETE FROM public.schedule_version;

  RAISE EXCEPTION 'accepted: schedule_version DELETE must be rejected';

 EXCEPTION WHEN insufficient_privilege THEN NULL;

 END;

END $$;

SELECT pg_temp.check_that(
 has_table_privilege('mis_app','public.appointment_event','SELECT')
 AND NOT has_table_privilege('mis_app','public.appointment_event','INSERT')
 AND NOT has_table_privilege('mis_app','public.appointment_event','UPDATE')
 AND NOT has_table_privilege('mis_app','public.appointment_event','DELETE')
 AND has_table_privilege('mis_app','public.schedule_version','SELECT')
 AND NOT has_table_privilege('mis_app','public.schedule_version','INSERT')
 AND NOT has_table_privilege('mis_app','public.schedule_version','UPDATE')
 AND NOT has_table_privilege('mis_app','public.schedule_version','DELETE'),
 'history: mis_app only reads appointment events and shift versions');

INSERT INTO public.schedule(doctor_id,starts_at,ends_at)
VALUES(:'doctor2'::uuid,now()+interval '400 days',now()+interval '400 days'+interval '1 hour')
RETURNING id AS far_shift,starts_at AS far_start,ends_at AS far_end \gset

SELECT pg_temp.check_that((
 SELECT count(*)=1 AND bool_and(version=1 AND starts_at=:'far_start'::timestamptz AND ends_at=:'far_end'::timestamptz
  AND operation='INSERT' AND specialty='Терапия' AND valid_from=recorded_at AND valid_to IS NULL)
 FROM public.schedule_version WHERE schedule_id=:'far_shift'::uuid
),'history: new shift appends version 1 with bounds, specialty and an open validity window');

UPDATE public.schedule SET starts_at=starts_at+interval '1 hour',ends_at=ends_at+interval '1 hour',version=version+1
 WHERE id=:'far_shift'::uuid;

SELECT pg_temp.check_that(
 (SELECT count(*)=2 FROM public.schedule_version WHERE schedule_id=:'far_shift'::uuid)
 AND (SELECT count(*)=1 AND bool_and(version=1 AND starts_at=:'far_start'::timestamptz AND ends_at=:'far_end'::timestamptz)
  FROM public.schedule_version WHERE schedule_id=:'far_shift'::uuid AND version=1)
 AND (SELECT count(*)=1 AND bool_and(version=2 AND starts_at=:'far_start'::timestamptz+interval '1 hour'
  AND ends_at=:'far_end'::timestamptz+interval '1 hour'
  AND operation='UPDATE' AND specialty='Терапия' AND valid_to IS NULL)
  FROM public.schedule_version WHERE schedule_id=:'far_shift'::uuid AND version=2),
 'history: shift edit keeps version 1 intact and appends version 2 as an update');

DELETE FROM public.schedule WHERE id=:'far_shift'::uuid;

SELECT pg_temp.check_that(
 (SELECT count(*)=3 AND max(version)=3 FROM public.schedule_version WHERE schedule_id=:'far_shift'::uuid)
 AND NOT EXISTS(SELECT 1 FROM public.schedule WHERE id=:'far_shift'::uuid)
 AND (SELECT count(*)=1 AND bool_and(starts_at=:'far_start'::timestamptz AND ends_at=:'far_end'::timestamptz)
  FROM public.schedule_version WHERE schedule_id=:'far_shift'::uuid AND version=1)
 AND (SELECT count(*)=1 AND bool_and(starts_at=:'far_start'::timestamptz+interval '1 hour'
  AND ends_at=:'far_end'::timestamptz+interval '1 hour')
  FROM public.schedule_version WHERE schedule_id=:'far_shift'::uuid AND version=2)
 AND (SELECT count(*)=1 AND bool_and(version=3 AND starts_at=:'far_start'::timestamptz+interval '1 hour'
  AND ends_at=:'far_end'::timestamptz+interval '1 hour'
  AND operation='DELETE' AND specialty='Терапия' AND valid_from IS NOT NULL AND valid_to=valid_from)
  FROM public.schedule_version WHERE schedule_id=:'far_shift'::uuid AND version=3),
 'history: deleting the shift appends version 3 as a tombstone with the last bounds and rewrites no earlier version');

ROLLBACK;

\ir privileges.sql
