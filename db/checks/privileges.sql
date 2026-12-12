CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

CREATE OR REPLACE FUNCTION pg_temp.reject(stmt text,expected text,rule text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE code text;con text;

BEGIN BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS code=RETURNED_SQLSTATE, con=CONSTRAINT_NAME;

 IF code<>expected OR (rule IS NOT NULL AND con<>rule) THEN RAISE EXCEPTION 'expected %/%, got %/%: %',expected,rule,code,con,stmt; END IF; RETURN; END;

 RAISE EXCEPTION 'accepted forbidden command: %',stmt; END $$;

BEGIN;

SELECT pg_temp.check_that(
 has_table_privilege('mis_app','public.appointment_event','SELECT')
 AND NOT has_table_privilege('mis_app','public.appointment_event','INSERT')
 AND NOT has_table_privilege('mis_app','public.appointment_event','UPDATE')
 AND NOT has_table_privilege('mis_app','public.appointment_event','DELETE')
 AND NOT has_table_privilege('mis_app','public.appointment_event','TRUNCATE'),
 'privileges: appointment_event is read-only for mis_app');

SELECT pg_temp.check_that(
 has_table_privilege('mis_app','public.schedule_version','SELECT')
 AND NOT has_table_privilege('mis_app','public.schedule_version','INSERT')
 AND NOT has_table_privilege('mis_app','public.schedule_version','UPDATE')
 AND NOT has_table_privilege('mis_app','public.schedule_version','DELETE'),
 'privileges: schedule_version is read-only for mis_app');

SELECT pg_temp.check_that(
 has_table_privilege('mis_app','public.audit_entry','SELECT')
 AND has_table_privilege('mis_app','public.audit_entry','INSERT')
 AND NOT has_table_privilege('mis_app','public.audit_entry','UPDATE')
 AND NOT has_table_privilege('mis_app','public.audit_entry','DELETE'),
 'privileges: audit_entry accepts appends and no rewrites');

SELECT pg_temp.check_that(
 has_table_privilege('mis_app','public.appointment_command','SELECT')
 AND has_table_privilege('mis_app','public.appointment_command','INSERT')
 AND NOT has_table_privilege('mis_app','public.appointment_command','UPDATE')
 AND NOT has_table_privilege('mis_app','public.appointment_command','DELETE'),
 'privileges: appointment_command accepts appends and no rewrites');

SELECT pg_temp.check_that(
 has_table_privilege('mis_app','public.staff','SELECT')
 AND NOT has_table_privilege('mis_app','public.staff','INSERT')
 AND (SELECT bool_and(has_column_privilege('mis_app','public.staff',col,'INSERT'))
      FROM unnest(ARRAY['full_name','specialty','login','password_hash','role','active']) AS c(col))
 AND NOT has_column_privilege('mis_app','public.staff','catalog_manage','INSERT')
 AND NOT has_column_privilege('mis_app','public.staff','catalog_manage','UPDATE')
 AND NOT has_table_privilege('mis_app','public.staff','UPDATE')
 AND has_any_column_privilege('mis_app','public.staff','UPDATE')
 AND has_column_privilege('mis_app','public.staff','full_name','UPDATE')
 AND has_column_privilege('mis_app','public.staff','specialty','UPDATE')
 AND has_column_privilege('mis_app','public.staff','login','UPDATE')
 AND has_column_privilege('mis_app','public.staff','password_hash','UPDATE')
 AND has_column_privilege('mis_app','public.staff','version','UPDATE')
 AND NOT has_column_privilege('mis_app','public.staff','role','UPDATE')
 AND NOT has_column_privilege('mis_app','public.staff','active','UPDATE')
 AND has_function_privilege('mis_app','public.set_staff_state(uuid,text,boolean,uuid)','EXECUTE'),
 'privileges: staff profile is editable, role/activity only through set_staff_state');

SET LOCAL ROLE mis_app;

SELECT pg_temp.check_that(
 NOT has_sequence_privilege(current_user,'public.appointment_event_id_seq','USAGE,SELECT,UPDATE'),
 'privileges: mis_app has no direct access to the appointment event sequence');
SELECT pg_temp.reject($q$SELECT nextval('public.appointment_event_id_seq')$q$,'42501');
SELECT pg_temp.reject('SELECT last_value FROM public.appointment_event_id_seq','42501');

SELECT pg_temp.reject($q$INSERT INTO appointment_event(appointment_id,event) VALUES(gen_random_uuid(),'BOOKED')$q$,'42501');

SELECT pg_temp.reject($q$INSERT INTO schedule_version(schedule_id,version,doctor_id,starts_at,ends_at)
 VALUES(gen_random_uuid(),1,gen_random_uuid(),now(),now()+interval '1 hour')$q$,'42501');

SELECT pg_temp.reject($q$UPDATE staff SET role='admin' WHERE id=(SELECT id FROM staff ORDER BY id LIMIT 1)$q$,'42501');

SELECT pg_temp.reject($q$UPDATE staff SET active=false WHERE id=(SELECT id FROM staff ORDER BY id LIMIT 1)$q$,'42501');
SELECT pg_temp.reject($q$INSERT INTO staff(full_name,login,password_hash,role,catalog_manage)
 VALUES('Forbidden',gen_random_uuid()::text,'hash','admin',true)$q$,'42501');
SELECT pg_temp.reject($q$UPDATE staff SET catalog_manage=true WHERE role='admin'$q$,'42501');

SELECT pg_temp.reject($q$UPDATE audit_entry SET outcome='DENIED' WHERE id=(SELECT id FROM audit_entry ORDER BY id LIMIT 1)$q$,'42501');

SELECT pg_temp.reject('SELECT record_appointment_event()','42501');

SELECT pg_temp.reject('SELECT record_schedule_version()','42501');

SELECT pg_temp.reject('SELECT reject_history_change()','42501');

-- Use a new shift and booking so the check also works without demo data.
INSERT INTO public.staff(full_name,login,password_hash,role,specialty)
 VALUES('Врач',gen_random_uuid()::text,'hash','doctor','Терапия') RETURNING id AS doctor \gset
INSERT INTO public.staff(full_name,login,password_hash,role)
 VALUES('Регистратор',gen_random_uuid()::text,'hash','registrar') RETURNING id AS registrar \gset
INSERT INTO public.patient(full_name,birth_date) VALUES('Пациент','1980-01-01') RETURNING id AS patient \gset
INSERT INTO public.schedule(doctor_id,starts_at,ends_at)
 VALUES(:'doctor',now()+interval '1 day',now()+interval '1 day 1 hour') RETURNING id AS shift \gset
SET LOCAL mis.actor_id=:'registrar';
INSERT INTO public.appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
 SELECT :'patient',doctor_id,id,starts_at,ends_at,'BOOKED',:'registrar',gen_random_uuid(),'privileges'
 FROM public.schedule WHERE id=:'shift' RETURNING id AS booked_app \gset
UPDATE public.appointment SET status='CANCELLED',cancel_reason='Права',version=version+1 WHERE id=:'booked_app';

SELECT pg_temp.check_that(
 (SELECT count(*)=2 AND count(*) FILTER (WHERE event='BOOKED' AND version=1)=1
   AND count(*) FILTER (WHERE event='CANCELLED' AND version=2)=1
   AND bool_and(actor_id IS NOT DISTINCT FROM :'registrar'::uuid)
  FROM public.appointment_event WHERE appointment_id=:'booked_app')
 AND (SELECT status='CANCELLED' FROM public.appointment WHERE id=:'booked_app'),
 'privileges: history trigger still records appointment events for mis_app');

ROLLBACK;
