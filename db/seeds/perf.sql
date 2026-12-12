SET LOCAL TIME ZONE 'Europe/Moscow';

-- k6 reads 2024-01-01 and reserves separate future write/protocol shifts.
\set perf_days 30
\getenv perf_days PERF_DAYS
SELECT (:'perf_days' ~ '^[1-9][0-9]*$' AND :'perf_days'::numeric <= current_date - date '2024-01-01' + 1) AS valid_days \gset
\if :valid_days
\else
DO $$ BEGIN RAISE EXCEPTION 'PERF_DAYS must be positive and the history must not extend past today'; END $$;
\endif

CREATE FUNCTION pg_temp.key(kind text,n integer) RETURNS uuid IMMUTABLE LANGUAGE sql AS $$ SELECT md5(kind||':'||n)::uuid $$;

CREATE TEMP TABLE fixture_settings AS SELECT crypt(:'demo_password',gen_salt('bf',10)) AS pass;

INSERT INTO staff(id,full_name,specialty,login,password_hash,role)
SELECT pg_temp.key('doctor',d),'Врач '||d,'Терапия',CASE WHEN d=1 THEN 'doctor' ELSE 'doctor'||d END,pass,'doctor' FROM generate_series(1,100)d CROSS JOIN fixture_settings;

INSERT INTO staff(id,full_name,login,password_hash,role) SELECT pg_temp.key(role,1),label,role,pass,role FROM (VALUES('registrar','Демо Регистратор'),('admin','Демо Администратор')) t(role,label) CROSS JOIN fixture_settings;

INSERT INTO patient(id,full_name,birth_date) SELECT pg_temp.key('patient',i),'Демо Пациент '||i,'1980-01-01' FROM generate_series(1,1000)i;

INSERT INTO schedule(id,doctor_id,starts_at,ends_at)
SELECT pg_temp.key('shift',day*100+d),pg_temp.key('doctor',d),s,s+interval '8 hours' FROM generate_series(0,:'perf_days'::int-1)day CROSS JOIN generate_series(1,100)d
 CROSS JOIN LATERAL (SELECT timestamptz '2024-01-01 09:00+03'+day*interval '1 day' AS s)t ORDER BY day,d;

INSERT INTO appointment(id,patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
SELECT pg_temp.key('appointment',i),pg_temp.key('patient',slot*100+d),pg_temp.key('doctor',d),pg_temp.key('shift',day*100+d),s,s+interval '30 minutes','COMPLETED',
 pg_temp.key('registrar',1),pg_temp.key('request',i),md5('fixture:'||i) FROM generate_series(0,:'perf_days'::int-1)day CROSS JOIN generate_series(0,9)slot CROSS JOIN generate_series(1,100)d
 CROSS JOIN LATERAL (SELECT day*1000+slot*100+d AS i, timestamptz '2024-01-01 09:00+03'+day*interval '1 day'+slot*interval '30 minutes' AS s)t ORDER BY i;

INSERT INTO encounter(id,appointment_id,responsible_doctor_id,opened_at,closed_at) SELECT md5('enc:'||id)::uuid,id,doctor_id,starts_at,ends_at FROM appointment;

INSERT INTO record_version(id,encounter_id,version,author_id,created_at,diagnosis) SELECT md5('record:'||id)::uuid,id,1,responsible_doctor_id,opened_at,'Демо' FROM encounter;

INSERT INTO referral(id,encounter_id,author_id,responsible_doctor_id,created_at,study) SELECT md5('ref:'||id)::uuid,id,responsible_doctor_id,responsible_doctor_id,opened_at,'Демо' FROM encounter;

INSERT INTO result_version(id,referral_id,version,author_id,entered_at,performed_at,source,result_text) SELECT md5('result:'||id)::uuid,id,1,author_id,created_at,created_at,'DEMO','Демо' FROM referral;

INSERT INTO result_review(result_id,version,doctor_id,reviewed_at,conclusion) SELECT id,1,author_id,entered_at,'Демо' FROM result_version WHERE extract(minute FROM entered_at)=0;

INSERT INTO audit_entry(id,actor_id,event_at,action,entity_type,entity_id,outcome) SELECT md5('audit:'||id)::uuid,created_by,starts_at,'CreateAppointment','appointment',id,'SUCCESS' FROM appointment;

INSERT INTO schedule(id,doctor_id,starts_at,ends_at) SELECT pg_temp.key('perf-write',d),pg_temp.key('doctor',d),current_date+2,current_date+3 FROM generate_series(1,100)d;

ANALYZE;
