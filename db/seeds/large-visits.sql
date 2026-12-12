-- The application's append-only triggers stamp inserts with wall time. Supply the
-- simulated clock only while this transaction owns the writes. No trigger is disabled;
-- the two clock triggers and their function are dropped before commit.
CREATE FUNCTION public.large_history_clock() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='schedule_version' THEN
  NEW.recorded_at := NEW.starts_at-interval '42 days';
  NEW.valid_from := NEW.recorded_at;
 ELSE
  SELECT CASE NEW.event WHEN 'BOOKED' THEN v.booked_at WHEN 'RESCHEDULED' THEN v.changed_at
           WHEN 'CANCELLED' THEN v.changed_at+interval '30 minutes'
           WHEN 'STARTED' THEN v.opened_at WHEN 'COMPLETED' THEN v.closed_at END,
         CASE WHEN NEW.event IN ('STARTED','COMPLETED') THEN v.doctor_id ELSE md5('staff:1')::uuid END
  INTO STRICT NEW.at,NEW.actor_id FROM pg_temp.seed_visits v WHERE v.appointment_id=NEW.appointment_id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER large_shift_clock BEFORE INSERT ON schedule_version FOR EACH ROW EXECUTE FUNCTION public.large_history_clock();
CREATE TRIGGER large_event_clock BEFORE INSERT ON appointment_event FOR EACH ROW EXECUTE FUNCTION public.large_history_clock();

INSERT INTO schedule(id,doctor_id,starts_at,ends_at)
SELECT schedule_id,doctor_id,starts_at,ends_at FROM seed_shifts;

-- Consultations first: a procedure booking needs a real encounter, course and available step.
CREATE FUNCTION pg_temp.book_visits(procedures boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO appointment(id,patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash,
   service_id,service_code,service_version,service_name,price_kopecks,currency,duration_minutes,procedure_step_id)
 SELECT v.appointment_id,v.patient_id,v.doctor_id,v.schedule_id,v.start_at-delta,v.finish-delta,'BOOKED',
        md5('staff:1')::uuid,pg_temp.seed_id('large-request',v.n),md5(v.appointment_id::text),
        m.id,m.code,p.id::text,m.display_name,p.price_kopecks,p.currency,p.duration_minutes,
        CASE WHEN procedures THEN pg_temp.seed_id('large-step',v.course*10+v.step) END
 FROM seed_visits v JOIN seed_offers o ON o.n=v.doc AND o.variant=v.variant
 JOIN medical_service m ON m.id=o.service_id JOIN service_price p ON p.service_id=m.id AND NOT p.superseded
 CROSS JOIN LATERAL (SELECT CASE WHEN v.moved THEN interval '30 minutes' ELSE interval '0' END AS delta) initial
 WHERE (v.variant=3)=procedures;

 UPDATE appointment a SET starts_at=v.start_at,ends_at=v.finish,version=a.version+1
 FROM seed_visits v WHERE v.appointment_id=a.id AND v.moved AND (v.variant=3)=procedures;

 UPDATE appointment a SET status=CASE WHEN v.cancelled THEN 'CANCELLED' ELSE 'IN_PROGRESS' END,
        cancel_reason=CASE WHEN v.cancelled THEN (ARRAY['Изменились планы','Не получается приехать вовремя',
          'Записались на другую дату','Консультация больше не нужна','Не готовы результаты обследования'])
          [1+pg_temp.pick('reason',v.n,5)] END,version=a.version+1
 FROM seed_visits v WHERE v.appointment_id=a.id AND (v.cancelled OR v.finish<now()) AND (v.variant=3)=procedures;

 INSERT INTO encounter(id,appointment_id,responsible_doctor_id,opened_at)
 SELECT v.encounter_id,v.appointment_id,v.doctor_id,v.opened_at
 FROM seed_visits v WHERE NOT v.cancelled AND v.finish<now() AND (v.variant=3)=procedures;
END $$;
SELECT pg_temp.book_visits(false);

INSERT INTO procedure_course(id,encounter_id,patient_id,service_id,author_id,created_at,preparation,
 min_interval_minutes,max_interval_minutes,status)
SELECT pg_temp.seed_id('large-course',v.course),v.encounter_id,v.patient_id,o.service_id,v.doctor_id,
       v.closed_at-interval '4 minutes','Возьмите с собой выписку с последнего приёма. Приходите за 10 минут.',1440,0,'ACTIVE'
FROM seed_visits v JOIN seed_offers o ON o.n=v.doc AND o.variant=3 WHERE v.step=0;

INSERT INTO procedure_step(id,course_id,ordinal,starts_at,ends_at)
SELECT pg_temp.seed_id('large-step',course*10+step),pg_temp.seed_id('large-course',course),step,
       date_trunc('day',start_at),date_trunc('day',start_at)+interval '1 day'
FROM seed_visits WHERE step>0
UNION ALL
SELECT pg_temp.seed_id('large-step',extra),pg_temp.seed_id('large-course',0),extra,
       (current_date+6*(extra-3))::timestamptz,(current_date+6*(extra-2))::timestamptz
FROM seed_profile CROSS JOIN generate_series(4,5) extra;

INSERT INTO patient_publication(patient_id,doctor_id,published_at,course_id,course_version)
SELECT patient_id,doctor_id,closed_at,pg_temp.seed_id('large-course',course),1 FROM seed_visits WHERE step=0;
SELECT pg_temp.book_visits(true);

CREATE TEMP TABLE seed_done ON COMMIT DROP AS
 SELECT v.n,v.patient_id,v.doctor_id,v.specialty,v.encounter_id,v.opened_at,v.closed_at,v.featured,v.variant,
        a.id AS appointment_id,a.procedure_step_id,a.service_id
 FROM seed_visits v JOIN appointment a ON a.id=v.appointment_id WHERE a.status='IN_PROGRESS';
ANALYZE seed_done;

INSERT INTO service_performance(id,version,appointment_id,encounter_id,procedure_step_id,service_id,
 performer_id,author_id,performed_at,recorded_at)
SELECT pg_temp.seed_id('large-performed',n),1,appointment_id,encounter_id,procedure_step_id,service_id,
       doctor_id,doctor_id,closed_at-interval '3 minutes',closed_at-interval '1 minute'
FROM seed_done;
UPDATE procedure_step s SET status='COMPLETED',version=s.version+1 FROM seed_done d WHERE s.id=d.procedure_step_id;
UPDATE encounter e SET closed_at=d.closed_at,version=e.version+1 FROM seed_done d WHERE e.id=d.encounter_id;
UPDATE appointment a SET status='COMPLETED',version=a.version+1 FROM seed_done d WHERE a.id=d.appointment_id;

INSERT INTO audit_entry(actor_id,event_at,action,entity_type,entity_id,outcome)
SELECT e.actor_id,e.at,CASE e.event WHEN 'BOOKED' THEN 'CreateAppointment' WHEN 'RESCHEDULED' THEN 'RescheduleAppointment'
       WHEN 'CANCELLED' THEN 'CancelAppointment' WHEN 'STARTED' THEN 'StartEncounter' ELSE 'CloseEncounter' END,
       CASE WHEN e.event IN ('STARTED','COMPLETED') THEN 'encounter' ELSE 'appointment' END,
       CASE WHEN e.event IN ('STARTED','COMPLETED') THEN v.encounter_id ELSE v.appointment_id END,'SUCCESS'
FROM seed_visits v JOIN appointment_event e USING(appointment_id);
