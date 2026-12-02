SET LOCAL TIME ZONE 'Europe/Moscow';

CREATE FUNCTION pg_temp.key(kind text,n integer) RETURNS uuid IMMUTABLE LANGUAGE sql AS $$ SELECT md5(kind||':'||n)::uuid $$;

INSERT INTO staff(id,full_name,specialty,login,password_hash,role)
SELECT pg_temp.key('staff',n),label,specialty,login,crypt(:'demo_password',gen_salt('bf',10)),role FROM (VALUES
 (1,'Регистратор Демо',NULL,'registrar','registrar'),(2,'Врач Демо','Терапия','doctor','doctor'),(3,'Администратор Демо',NULL,'admin','admin'),
 (4,'Врач Второй','Терапия','doctor2','doctor'),(5,'Врач Без нагрузки','Терапия','doctor3','doctor')) d(n,label,specialty,login,role);

INSERT INTO patient(id,full_name,birth_date,phone,identity_ref) SELECT pg_temp.key('patient',i),'Пациент Демо '||i,
 date '1980-01-01'+i,NULL,'DEMO-'||i FROM generate_series(1,20)i;

INSERT INTO schedule(id,doctor_id,starts_at,ends_at)
SELECT pg_temp.key('schedule',m*10+d),pg_temp.key('staff',d),s,s+interval '8 hours' FROM generate_series(1,3)m
 CROSS JOIN (VALUES(2),(4))ds(d) CROSS JOIN LATERAL (SELECT date_trunc('month',CURRENT_DATE::timestamp)-m*interval '1 month'+(d-2)*interval '1 day' AS s) t;

INSERT INTO schedule(id,doctor_id,starts_at,ends_at)
SELECT pg_temp.key('schedule',100+day*10+d),pg_temp.key('staff',d),current_date+day+time '00:00',current_date+day+1+time '00:00'
FROM generate_series(0,7)day CROSS JOIN(VALUES(2),(4))ds(d);

INSERT INTO appointment(id,patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash,cancel_reason)
SELECT pg_temp.key('appointment',i),pg_temp.key('patient',1+(i%12)),doctor_id,s.id,s.starts_at+n*interval '30 min',s.starts_at+(n+1)*interval '30 min',
 CASE WHEN n=5 THEN 'CANCELLED' ELSE 'COMPLETED' END,pg_temp.key('staff',1),pg_temp.key('request',i),md5('demo:'||i),CASE WHEN n=5 THEN 'По просьбе пациента' END
FROM generate_series(1,3)m CROSS JOIN(VALUES(2),(4))ds(d) CROSS JOIN generate_series(0,5)n
JOIN LATERAL(SELECT 100*m+10*d+n AS i) k ON true JOIN schedule s ON s.id=pg_temp.key('schedule',m*10+d);

INSERT INTO appointment(id,patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
SELECT pg_temp.key('appointment',key),pg_temp.key('patient',14+day),doctor_id,s.id,s.starts_at+interval '9 hours',s.starts_at+interval '9 hours 30 min',
 CASE WHEN day=0 THEN 'IN_PROGRESS' ELSE 'BOOKED' END,pg_temp.key('staff',1),pg_temp.key('request',key),md5('demo:'||key)
FROM (VALUES(0,400),(1,401))d(day,key) JOIN schedule s ON s.id=pg_temp.key('schedule',102+day*10);

INSERT INTO encounter(id,appointment_id,responsible_doctor_id,opened_at,closed_at)
SELECT md5('enc:'||id)::uuid,id,doctor_id,starts_at,CASE WHEN status='COMPLETED' THEN starts_at+interval '35 minutes' END FROM appointment WHERE status IN('COMPLETED','IN_PROGRESS');

INSERT INTO record_version(encounter_id,version,author_id,created_at,diagnosis)
SELECT id,1,responsible_doctor_id,opened_at,'Учебный пример' FROM encounter WHERE closed_at IS NOT NULL;

INSERT INTO prescription(encounter_id,author_id,created_at,text) SELECT id,responsible_doctor_id,opened_at,'Демонстрационное назначение' FROM encounter WHERE closed_at IS NOT NULL;

INSERT INTO referral(id,responsible_doctor_id,encounter_id,author_id,created_at,study)
SELECT md5('ref:'||id)::uuid,responsible_doctor_id,id,responsible_doctor_id,opened_at,'Учебное исследование' FROM encounter;

INSERT INTO result_version(id,referral_id,version,author_id,entered_at,performed_at,source,result_text)
SELECT md5('result:'||id)::uuid,id,1,author_id,created_at+interval '1 hour',created_at,'DEMO','Демонстрационный результат' FROM referral WHERE created_at<current_date;

INSERT INTO result_review(result_id,version,doctor_id,reviewed_at,conclusion) SELECT id,1,author_id,entered_at,'Демонстрационное заключение' FROM result_version WHERE entered_at::time<time '02:00';

INSERT INTO audit_entry(actor_id,event_at,action,entity_type,entity_id,outcome)
SELECT created_by,starts_at,'CreateAppointment','appointment',id,'SUCCESS' FROM appointment;
