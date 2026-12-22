BEGIN;

SELECT 'CREATE ROLE mis_app' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='mis_app') \gexec

\i migrations/001_clinic.sql

INSERT INTO staff(full_name,specialty,login,password_hash,role) VALUES('Демо','Терапия','test','hash','doctor') RETURNING id AS doctor \gset

INSERT INTO patient(full_name,birth_date) VALUES('Демо','1980-01-01') RETURNING id AS patient \gset

INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES(:'doctor','2024-01-01 09:00+03','2024-01-01 10:00+03') RETURNING id AS shift \gset

INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
SELECT :'patient',doctor_id,id,starts_at,ends_at,'BOOKED',doctor_id,gen_random_uuid(),'test' FROM schedule;

CREATE TEMP TABLE before_shift AS TABLE schedule;

CREATE TEMP TABLE before_appointment AS TABLE appointment;

\i migrations/002_appointment_history.sql

DO $$
BEGIN
    IF EXISTS (TABLE before_shift EXCEPT SELECT id, doctor_id, starts_at, ends_at FROM schedule)
       OR EXISTS (SELECT id, doctor_id, starts_at, ends_at FROM schedule EXCEPT TABLE before_shift)
       OR EXISTS (TABLE before_appointment EXCEPT TABLE appointment)
       OR EXISTS (TABLE appointment EXCEPT TABLE before_appointment) THEN
        RAISE EXCEPTION 'migration changed existing shifts or appointments';
    END IF;

    IF EXISTS (
        SELECT FROM schedule s
        LEFT JOIN schedule_version v ON (s.id, s.version) = (v.schedule_id, v.version)
        WHERE s.version <> 1 OR v.schedule_id IS NULL
           OR (v.doctor_id, v.starts_at, v.ends_at) IS DISTINCT FROM (s.doctor_id, s.starts_at, s.ends_at)
    ) THEN
        RAISE EXCEPTION 'existing shift missing from version history';
    END IF;
END $$;

UPDATE appointment
SET ends_at = ends_at - interval '30 minutes', status = 'IN_PROGRESS', version = 2;

DO $$
BEGIN
    IF (SELECT array_agg(event ORDER BY id) FROM appointment_event)
       IS DISTINCT FROM ARRAY['RESCHEDULED', 'STARTED'] THEN
        RAISE EXCEPTION 'expected move and start in the pre-portal history';
    END IF;
END $$;

ROLLBACK;
