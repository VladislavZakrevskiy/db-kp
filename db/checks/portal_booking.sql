-- Uses the assertion helpers from privileges.sql.
BEGIN;
SET LOCAL ROLE mis_app;
SELECT id AS registrar FROM staff WHERE role='registrar' AND active LIMIT 1 \gset
SELECT id AS chart,full_name AS chart_name FROM patient LIMIT 1 \gset
SELECT pg_temp.check_that((SELECT bool_and(public_key<>id) AND count(DISTINCT public_key)=count(*) FROM staff), 'distinct public keys');
SELECT pg_temp.check_that(EXISTS(SELECT FROM v_appointment_register v JOIN patient p ON p.id=v.patient_id
 WHERE v.patient_name=p.full_name AND v.created_by IS NOT NULL AND v.account_id IS NULL),'legacy bookings remain visible');
INSERT INTO portal_account(login,password_hash,full_name) VALUES('online.test','hash','Онлайн') RETURNING id AS owner_id \gset
INSERT INTO schedule(doctor_id,starts_at,ends_at)
 SELECT id,'2095-05-01 09:00+03','2095-05-01 12:00+03' FROM staff WHERE role='doctor' ORDER BY id LIMIT 2;
SELECT min(id::text) AS shift1,max(id::text) AS shift2 FROM schedule WHERE starts_at='2095-05-01 09:00+03' \gset
SELECT set_config('mis.actor_account_id',:'owner_id',true);
INSERT INTO appointment(account_id,created_by_account_id,doctor_id,schedule_id,starts_at,ends_at,status,request_id,request_hash)
 SELECT :'owner_id',:'owner_id',doctor_id,id,starts_at,starts_at+interval '30 min','BOOKED',gen_random_uuid(),'online'
 FROM schedule WHERE id=:'shift1' RETURNING id AS visit,doctor_id AS doctor \gset
SELECT pg_temp.check_that((SELECT patient_id IS NULL AND patient_name='Онлайн' AND account_id=:'owner_id'
 FROM v_appointment_register WHERE id=:'visit'),'unmatched booking in register');
SELECT pg_temp.reject(format('UPDATE appointment SET status=''IN_PROGRESS'' WHERE id=%L',:'visit'),'23514','appointment_recipient');
SELECT pg_temp.reject(format('INSERT INTO encounter(appointment_id,responsible_doctor_id) VALUES(%L,%L)',:'visit',:'doctor'),
 '23514','encounter_requires_chart');
SELECT pg_temp.reject(format('UPDATE appointment SET patient_id=%L WHERE id=%L',:'chart',:'visit'),'23514','appointment_chart_assignment');
SELECT pg_temp.reject(format($q$INSERT INTO appointment(account_id,created_by_account_id,doctor_id,schedule_id,starts_at,ends_at,status,request_id,request_hash)
 SELECT %L,%L,doctor_id,id,starts_at,starts_at+interval '30 min','BOOKED',gen_random_uuid(),'overlap' FROM schedule WHERE id=%L$q$,
 :'owner_id',:'owner_id',:'shift2'),'23P01','appointment_account_overlap');

-- Both receipt target layouts accept a patient actor, but never two actors or none.
INSERT INTO appointment_command(request_id,action,actor_account_id,appointment_id,request_hash,result)
 SELECT request_id,'CreateAppointment',account_id,id,request_hash,'{}' FROM appointment WHERE id=:'visit';
INSERT INTO appointment_command(request_id,action,actor_account_id,entity_kind,entity_id,request_hash,result)
 VALUES(gen_random_uuid(),'CreatePortalSession',:'owner_id','portal_session',gen_random_uuid(),'session','{}');
SELECT pg_temp.reject(format($q$INSERT INTO appointment_command(request_id,action,actor_id,actor_account_id,appointment_id,request_hash,result)
 VALUES(gen_random_uuid(),'CancelAppointment',%L,%L,%L,'hash','{}')$q$,:'registrar',:'owner_id',:'visit'),'23514','appointment_command_actor');
SELECT pg_temp.reject($q$INSERT INTO appointment_command(request_id,action,entity_id,request_hash,result)
 VALUES(gen_random_uuid(),'CreatePatient',gen_random_uuid(),'hash','{}')$q$,'23514','appointment_command_actor');
INSERT INTO audit_entry(actor_account_id,action,entity_type,entity_id,outcome) VALUES(:'owner_id','CreateAppointment','appointment',:'visit','SUCCESS');
SELECT pg_temp.reject(format($q$INSERT INTO audit_entry(actor_id,actor_account_id,action,entity_type,outcome)
 VALUES(%L,%L,'CancelAppointment','appointment','SUCCESS')$q$,:'registrar',:'owner_id'),'23514','audit_entry_actor');

INSERT INTO appointment(account_id,created_by_account_id,doctor_id,schedule_id,starts_at,ends_at,status,request_id,request_hash)
 SELECT :'owner_id',:'owner_id',doctor_id,id,starts_at+interval '30 min',starts_at+interval '1 hour','BOOKED',gen_random_uuid(),'adjacent'
 FROM schedule WHERE id=:'shift2' RETURNING id AS adjacent \gset
UPDATE appointment SET status='CANCELLED',cancel_reason='Отмена',version=version+1 WHERE id=:'adjacent';
UPDATE appointment SET starts_at=starts_at+interval '30 min',ends_at=ends_at+interval '30 min',version=version+1 WHERE id=:'visit';
SELECT pg_temp.check_that((SELECT count(*)=4 AND bool_and(actor_id IS NULL AND actor_account_id=:'owner_id')
 AND count(*) FILTER(WHERE event='RESCHEDULED' AND old_ends_at=new_starts_at)=1 AND count(*) FILTER(WHERE event='CANCELLED')=1
 FROM appointment_event WHERE appointment_id IN (:'visit',:'adjacent')),'booking, move and cancellation actors');

SELECT set_config('mis.actor_account_id','',true),set_config('mis.actor_id',:'registrar',true);
SELECT pg_temp.reject(format($q$INSERT INTO appointment(patient_id,created_by,doctor_id,schedule_id,starts_at,ends_at,status,request_id,request_hash)
 SELECT %L,%L,doctor_id,schedule_id,starts_at,ends_at,'BOOKED',gen_random_uuid(),'staff' FROM appointment WHERE id=%L$q$,
 :'chart',:'registrar',:'visit'),'23P01','appointment_doctor_overlap');
INSERT INTO appointment(patient_id,created_by,doctor_id,schedule_id,starts_at,ends_at,status,request_id,request_hash)
 SELECT :'chart',:'registrar',doctor_id,schedule_id,starts_at,ends_at,'BOOKED',gen_random_uuid(),'staff'
 FROM appointment WHERE id=:'adjacent' RETURNING id AS phone_visit \gset
SELECT pg_temp.reject(format('UPDATE appointment SET patient_id=%L WHERE id=%L',:'chart',:'visit'),'23P01','appointment_patient_overlap');
UPDATE appointment SET status='CANCELLED',cancel_reason='Конфликт' WHERE id=:'phone_visit';
UPDATE appointment SET patient_id=:'chart',version=version+1 WHERE id=:'visit';
SELECT pg_temp.check_that((SELECT patient_name=:'chart_name' AND created_by_account_id=:'owner_id' AND account_id=:'owner_id'
 FROM v_appointment_register WHERE id=:'visit'),'assignment preserves ownership and prioritizes verified name');
SELECT pg_temp.reject(format('UPDATE appointment SET patient_id=NULL WHERE id=%L',:'visit'),'23514','appointment_chart_assignment');
SELECT set_config('mis.actor_id',:'doctor',true);
UPDATE appointment SET status='IN_PROGRESS' WHERE id=:'visit';
INSERT INTO encounter(appointment_id,responsible_doctor_id) VALUES(:'visit',:'doctor');
SELECT pg_temp.check_that(EXISTS(SELECT FROM appointment_event WHERE appointment_id=:'visit' AND event='STARTED'
 AND actor_id=:'doctor' AND actor_account_id IS NULL),'staff starts identified visit');
ROLLBACK;
