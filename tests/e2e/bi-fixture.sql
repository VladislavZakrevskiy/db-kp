-- Only loaded by verify-bi in its disposable project; never used by db/init.sh.
BEGIN;
SET LOCAL TIME ZONE 'Europe/Moscow';
INSERT INTO patient(full_name,birth_date,identity_ref) VALUES ('BI Пациент',DATE '1980-01-01','BI-FIXTURE');
INSERT INTO staff(full_name,specialty,login,password_hash,role)
VALUES ('BI A','BI Alpha','bi_alpha1','disabled','doctor'),('BI B','BI Alpha','bi_alpha2','disabled','doctor'),('BI C','BI Beta','bi_beta','disabled','doctor');
INSERT INTO schedule(doctor_id,starts_at,ends_at)
SELECT id,t,t+minutes*interval '1 minute' FROM (VALUES
 ('bi_alpha1',1,60),('bi_alpha2',1,180),('bi_beta',2,120),('bi_alpha1',2,120)) v(login,months,minutes)
JOIN staff USING(login) CROSS JOIN LATERAL (SELECT date_trunc('month',now())-months*interval '1 month' AS t) bounds;
INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash,cancel_reason)
SELECT (SELECT id FROM patient WHERE identity_ref='BI-FIXTURE'),d.id,s.id,s.starts_at+n*interval '20 minutes',s.starts_at+(n+1)*interval '20 minutes',status,
 (SELECT id FROM staff WHERE login='registrar'),gen_random_uuid(),'bi-fixture',CASE WHEN status='CANCELLED' THEN 'fixture' END
FROM (VALUES (1,0,'COMPLETED'),(1,1,'COMPLETED'),(1,2,'COMPLETED'),(1,0,'CANCELLED'),(2,0,'CANCELLED')) v(months,n,status)
JOIN staff d ON d.login='bi_alpha1' JOIN schedule s ON s.doctor_id=d.id AND s.starts_at=date_trunc('month',now())-months*interval '1 month';
INSERT INTO encounter(appointment_id,responsible_doctor_id,opened_at,closed_at)
SELECT id,doctor_id,starts_at,ends_at FROM appointment WHERE request_hash='bi-fixture' AND status='COMPLETED';
COMMIT;
