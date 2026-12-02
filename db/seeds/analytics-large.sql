SET LOCAL TIME ZONE 'Europe/Moscow';

CREATE FUNCTION pg_temp.key(kind text, n bigint) RETURNS uuid IMMUTABLE LANGUAGE sql AS
$$ SELECT md5(kind || ':' || n)::uuid $$;

INSERT INTO staff(id, full_name, specialty, login, password_hash, role)
SELECT pg_temp.key('big:staff', d),
       'Врач ' || d,
       (ARRAY['Терапия','Кардиология','Неврология','Педиатрия','Хирургия'])[1 + ((d - 1) % 5)],
       'doctor-big-' || d,
       crypt(:'demo_password', gen_salt('bf', 10)),
       'doctor'
FROM generate_series(1, 10) d
ON CONFLICT DO NOTHING;

INSERT INTO staff(id, full_name, login, password_hash, role)
VALUES (pg_temp.key('big:staff', 1001), 'Регистратор Большой', 'registrar-big',
        crypt(:'demo_password', gen_salt('bf', 10)), 'registrar')
ON CONFLICT DO NOTHING;

INSERT INTO patient(id, full_name, birth_date)
SELECT pg_temp.key('big:patient', i),
       'Пациент ' || i,
       date '1950-01-01' + ((i * 37) % 22000)
FROM generate_series(1, 5000) i
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE big_days AS
SELECT m,
       day,
       d,
       pg_temp.key('big:schedule', m * 10000 + day * 100 + d) AS schedule_id,
       pg_temp.key('big:staff', d) AS doctor_id,
       date_trunc('month', CURRENT_DATE::timestamp) - m * interval '1 month'
         + (day - 1) * interval '1 day' + interval '9 hours' AS starts_at
FROM generate_series(0, 11) m
CROSS JOIN generate_series(1, 20) day
CROSS JOIN generate_series(1, 10) d;

INSERT INTO schedule(id, doctor_id, starts_at, ends_at)
SELECT schedule_id, doctor_id, starts_at, starts_at + interval '8 hours'
FROM big_days
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE big_appts AS
SELECT pg_temp.key('big:appointment', m * 100000 + day * 1000 + d * 100 + n) AS id,
       pg_temp.key('big:patient', 1 + ((m * 100000 + day * 1000 + d * 100 + n) % 5000)) AS patient_id,
       doctor_id,
       schedule_id,
       starts_at + n * interval '30 minutes' AS starts_at,
       starts_at + (n + 1) * interval '30 minutes' AS ends_at,
       CASE
         WHEN starts_at::date = CURRENT_DATE AND n < 2 THEN 'IN_PROGRESS'
         WHEN starts_at + n * interval '30 minutes' < now() THEN
           CASE WHEN ((m * 13 + day * 7 + d * 3 + n) % 10) = 0 THEN 'CANCELLED' ELSE 'COMPLETED' END
         ELSE 'BOOKED'
       END AS status,
       pg_temp.key('big:request', m * 100000 + day * 1000 + d * 100 + n) AS request_id,
       pg_temp.key('big:staff', 1001) AS created_by
FROM big_days
CROSS JOIN generate_series(0, 11) n;

INSERT INTO appointment(id, patient_id, doctor_id, schedule_id, starts_at, ends_at, status,
                        created_by, request_id, request_hash, cancel_reason)
SELECT id, patient_id, doctor_id, schedule_id, starts_at, ends_at, status, created_by, request_id,
       md5('big:' || id::text),
       CASE WHEN status = 'CANCELLED' THEN 'По просьбе пациента' END
FROM big_appts
ON CONFLICT DO NOTHING;

INSERT INTO encounter(id, appointment_id, responsible_doctor_id, opened_at, closed_at)
SELECT md5('big:enc:' || id::text)::uuid,
       id,
       doctor_id,
       starts_at,
       CASE WHEN status = 'COMPLETED' THEN starts_at + interval '30 minutes' END
FROM big_appts
WHERE status IN ('COMPLETED','IN_PROGRESS')
ON CONFLICT (appointment_id) DO NOTHING;

INSERT INTO record_version(id, encounter_id, version, author_id, created_at, diagnosis)
SELECT md5('big:record:' || e.appointment_id::text)::uuid,
       e.id, 1, e.responsible_doctor_id, e.opened_at,
       (ARRAY['ОРВИ','Гипертония','Мигрень','Бронхит','Гастрит'])[1 + (abs(hashtext(e.id::text)) % 5)]
FROM encounter e
JOIN big_appts a ON a.id = e.appointment_id
WHERE a.status = 'COMPLETED'
ON CONFLICT DO NOTHING;

INSERT INTO prescription(id, encounter_id, author_id, created_at, text)
SELECT md5('big:prescription:' || e.appointment_id::text)::uuid,
       e.id, e.responsible_doctor_id, e.opened_at, 'Синтетическое назначение'
FROM encounter e
JOIN big_appts a ON a.id = e.appointment_id
WHERE a.status = 'COMPLETED' AND (abs(hashtext(e.id::text)) % 3) = 0
ON CONFLICT DO NOTHING;

INSERT INTO referral(id, responsible_doctor_id, encounter_id, author_id, created_at, study)
SELECT md5('big:referral:' || e.appointment_id::text)::uuid,
       e.responsible_doctor_id, e.id, e.responsible_doctor_id, e.opened_at,
       (ARRAY['Общий анализ крови','ЭКГ','МРТ','УЗИ','Рентген'])[1 + (abs(hashtext(e.id::text)) % 5)]
FROM encounter e
JOIN big_appts a ON a.id = e.appointment_id
WHERE a.status = 'COMPLETED' AND (abs(hashtext(e.id::text)) % 4) = 0
ON CONFLICT DO NOTHING;

INSERT INTO result_version(id, referral_id, version, author_id, entered_at, performed_at, source, result_text)
SELECT md5('big:result:' || r.id::text)::uuid,
       r.id, 1, r.author_id, r.created_at + interval '2 hours', r.created_at,
       'LAB', 'Синтетический результат'
FROM referral r
WHERE r.id IN (SELECT md5('big:referral:' || e.appointment_id::text)::uuid
               FROM encounter e JOIN big_appts a ON a.id = e.appointment_id
               WHERE a.status = 'COMPLETED' AND (abs(hashtext(e.id::text)) % 4) = 0)
  AND (abs(hashtext(r.id::text)) % 2) = 0
ON CONFLICT DO NOTHING;

INSERT INTO result_review(result_id, version, doctor_id, reviewed_at, conclusion)
SELECT rv.id, 1, rv.author_id, rv.entered_at + interval '1 day', 'Синтетическое заключение'
FROM result_version rv
WHERE rv.id IN (SELECT md5('big:result:' || r.id::text)::uuid
                FROM referral r
                WHERE (abs(hashtext(r.id::text)) % 2) = 0)
  AND (abs(hashtext(rv.id::text)) % 3) = 0
ON CONFLICT DO NOTHING;

INSERT INTO audit_entry(id, actor_id, event_at, action, entity_type, entity_id, outcome)
SELECT md5('big:audit:' || id::text)::uuid, created_by, starts_at,
       'CreateAppointment', 'appointment', id, 'SUCCESS'
FROM big_appts
ON CONFLICT DO NOTHING;

SELECT public.refresh_monthly_workload(true);
DELETE FROM bi_publish.snapshot_status;
SELECT bi_publish.publish_snapshot(NULL);

ANALYZE;
