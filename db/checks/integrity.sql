SET TIME ZONE 'Europe/Moscow';

CREATE FUNCTION pg_temp.check_that(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'check failed: %',msg; END IF; END $$;

CREATE FUNCTION pg_temp.reject(stmt text,expected text,rule text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE code text;con text;

BEGIN BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS code=RETURNED_SQLSTATE, con=CONSTRAINT_NAME;

 IF code<>expected OR (rule IS NOT NULL AND con<>rule) THEN RAISE EXCEPTION 'expected %/%, got %/%: %',expected,rule,code,con,stmt; END IF; RETURN; END;

 RAISE EXCEPTION 'accepted forbidden command: %',stmt; END $$;

BEGIN;

SELECT pg_temp.reject($q$INSERT INTO staff(full_name,login,password_hash,role) VALUES('X','admin','hash','admin')$q$,'23505','staff_login_key');

SELECT pg_temp.reject($q$INSERT INTO record_version(encounter_id,version,author_id) SELECT encounter_id,version,author_id FROM record_version LIMIT 1$q$,'23505','record_version_encounter_id_version_key');

SELECT pg_temp.reject($q$UPDATE appointment SET doctor_id=(SELECT id FROM staff WHERE login='doctor3') WHERE id=(SELECT id FROM appointment WHERE status='CANCELLED' LIMIT 1)$q$,'23514','appointment_immutable_after_start');

SELECT pg_temp.reject($q$UPDATE schedule SET ends_at=starts_at$q$,'23514','schedule_bounds');

SELECT pg_temp.reject($q$UPDATE appointment SET status='MISSED'$q$,'23514','appointment_status');

SELECT pg_temp.reject($q$UPDATE appointment SET status='CANCELLED',cancel_reason=' ' WHERE id=(SELECT id FROM appointment WHERE status='BOOKED' LIMIT 1)$q$,'23514','appointment_cancel_reason');

SELECT pg_temp.reject($q$INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
 SELECT (SELECT id FROM patient ORDER BY identity_ref LIMIT 1),s.doctor_id,s.id,s.starts_at-interval '30 minutes',s.starts_at,'BOOKED',(SELECT id FROM staff WHERE login='registrar'),gen_random_uuid(),'guard-slot'
 FROM schedule s JOIN staff d ON d.id=s.doctor_id WHERE d.login='doctor' AND (s.starts_at AT TIME ZONE 'Europe/Moscow')::date=(now() AT TIME ZONE 'Europe/Moscow')::date+7
 AND NOT EXISTS(SELECT FROM appointment a WHERE a.schedule_id=s.id) ORDER BY s.starts_at LIMIT 1$q$,'23514','appointment_within_schedule');

SELECT pg_temp.reject($q$UPDATE appointment SET status='CANCELLED',cancel_reason='guard' WHERE id=(SELECT id FROM appointment WHERE status='COMPLETED' LIMIT 1)$q$,'23514','appointment_status_transition');

SELECT pg_temp.reject($q$UPDATE appointment SET starts_at=starts_at+interval '30 minutes',ends_at=ends_at+interval '30 minutes' WHERE id=(SELECT id FROM appointment WHERE status='COMPLETED' LIMIT 1)$q$,'23514','appointment_immutable_after_start');

SELECT pg_temp.reject($q$INSERT INTO schedule(doctor_id,starts_at,ends_at) SELECT id,now()+interval '500 days',now()+interval '500 days'+interval '1 hour' FROM staff WHERE role='registrar' LIMIT 1$q$,'23514','doctor_role_required');

SELECT pg_temp.reject($q$INSERT INTO record_version(encounter_id,version,author_id,correction_reason) SELECT e.id,2,e.responsible_doctor_id,NULL FROM encounter e WHERE e.closed_at IS NOT NULL LIMIT 1$q$,'23514','record_correction_reason');

SELECT pg_temp.reject($q$UPDATE schedule s SET ends_at=s.starts_at+interval '30 minutes' WHERE s.id=(SELECT a.schedule_id FROM appointment a WHERE a.status<>'CANCELLED' AND a.ends_at>s.starts_at+interval '30 minutes' LIMIT 1); SET CONSTRAINTS ALL IMMEDIATE$q$,'23514','schedule_keeps_appointments');

SELECT pg_temp.reject($q$DELETE FROM schedule WHERE id=(SELECT schedule_id FROM appointment LIMIT 1)$q$,'23503','appointment_schedule_doctor_fk');

SET LOCAL ROLE mis_app;

SELECT pg_temp.reject('UPDATE record_version SET diagnosis=NULL','42501');

SELECT pg_temp.reject('DELETE FROM audit_entry','42501');

SELECT pg_temp.reject('UPDATE result_version SET source=source','42501');

SELECT pg_temp.reject('DELETE FROM result_review','42501');

SELECT pg_temp.reject('TRUNCATE audit_entry','42501');

SELECT pg_temp.reject('UPDATE v_active_doctors SET active=false','42501');

SELECT lock_result_version((SELECT id FROM result_version LIMIT 1));

ROLLBACK;

CREATE TEMP TABLE old_appointments AS TABLE appointment;

CREATE TEMP TABLE old_patients AS TABLE patient;

CREATE TEMP TABLE old_shifts AS TABLE schedule;

BEGIN;

INSERT INTO patient(full_name,birth_date) VALUES('Проверка отката','1980-01-01') RETURNING id AS pid \gset

INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
SELECT :'pid',doctor_id,id,starts_at,starts_at+interval '30 min','BOOKED',(SELECT id FROM staff WHERE login='registrar'),gen_random_uuid(),'rollback'
FROM schedule WHERE starts_at::date=current_date+7 ORDER BY schedule.id LIMIT 1 RETURNING id AS aid \gset

SELECT pg_temp.check_that((SELECT status='BOOKED' FROM v_appointment_register WHERE id=:'aid'),'registry sees insert');

UPDATE appointment SET status='CANCELLED',cancel_reason='По просьбе',version=version+1 WHERE id=:'aid';

SELECT pg_temp.check_that((SELECT status='CANCELLED' FROM v_appointment_register WHERE id=:'aid'),'same registry read sees updated status');

WITH changed AS (UPDATE schedule s SET starts_at=starts_at+interval '1 minute',version=version+1 WHERE NOT EXISTS(SELECT FROM appointment a WHERE a.schedule_id=s.id) RETURNING id)
 SELECT pg_temp.check_that(count(*)>1,'bulk update actually changed multiple free shifts') FROM changed;

DELETE FROM schedule WHERE id=(SELECT s.id FROM schedule s WHERE NOT EXISTS(SELECT FROM appointment a WHERE a.schedule_id=s.id) ORDER BY s.id LIMIT 1);

SELECT pg_temp.check_that((SELECT count(*) FROM schedule)=(SELECT count(*)-1 FROM old_shifts),'one unlinked shift deleted');

ROLLBACK;

SELECT pg_temp.check_that(NOT EXISTS(TABLE appointment EXCEPT TABLE old_appointments) AND NOT EXISTS(TABLE old_appointments EXCEPT TABLE appointment)
 AND NOT EXISTS(TABLE schedule EXCEPT TABLE old_shifts) AND NOT EXISTS(TABLE old_shifts EXCEPT TABLE schedule)
 AND NOT EXISTS(TABLE patient EXCEPT TABLE old_patients) AND NOT EXISTS(TABLE old_patients EXCEPT TABLE patient),'rollback preserved old rows');
