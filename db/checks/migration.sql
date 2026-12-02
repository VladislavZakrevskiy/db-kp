BEGIN;

\i migrations/001_schema.sql

INSERT INTO staff(full_name,specialty,login,password_hash,role) VALUES('Демо','Терапия','test','hash','doctor') RETURNING id AS doctor \gset

INSERT INTO patient(full_name,birth_date) VALUES('Демо','1980-01-01') RETURNING id AS patient \gset

INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES(:'doctor','2024-01-01 09:00+03','2024-01-01 10:00+03') RETURNING id AS shift \gset

INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
SELECT :'patient',doctor_id,id,starts_at,ends_at,'BOOKED',doctor_id,gen_random_uuid(),'test' FROM schedule;

CREATE TEMP TABLE before_shift AS TABLE schedule;

CREATE TEMP TABLE before_appointment AS TABLE appointment;

\i migrations/002_schedule_version.sql

DO $$ BEGIN
 IF EXISTS(SELECT * FROM before_shift EXCEPT SELECT id,doctor_id,starts_at,ends_at FROM schedule) OR EXISTS(SELECT id,doctor_id,starts_at,ends_at FROM schedule EXCEPT TABLE before_shift)
 OR EXISTS(TABLE before_appointment EXCEPT TABLE appointment) OR EXISTS(TABLE appointment EXCEPT TABLE before_appointment) OR EXISTS(SELECT FROM schedule WHERE version<>1) THEN RAISE EXCEPTION 'migration changed history'; END IF;

END $$;

ROLLBACK;
