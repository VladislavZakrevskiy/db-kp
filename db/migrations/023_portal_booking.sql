ALTER TABLE public.staff ADD COLUMN public_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;

ALTER TABLE public.appointment
 ALTER COLUMN patient_id DROP NOT NULL,
 ALTER COLUMN created_by DROP NOT NULL,
 ADD COLUMN account_id uuid REFERENCES public.portal_account,
 ADD COLUMN created_by_account_id uuid REFERENCES public.portal_account,
 ADD CONSTRAINT appointment_author CHECK (num_nonnulls(created_by,created_by_account_id)=1),
 ADD CONSTRAINT appointment_recipient CHECK (patient_id IS NOT NULL OR
  (account_id IS NOT NULL AND status IN ('BOOKED','CANCELLED'))),
 ADD CONSTRAINT appointment_account_overlap EXCLUDE USING gist
  (account_id WITH =, tstzrange(starts_at,ends_at,'[)') WITH &&)
  WHERE (account_id IS NOT NULL AND status<>'CANCELLED');
CREATE INDEX appointment_account_starts_idx ON public.appointment(account_id,starts_at,id) WHERE account_id IS NOT NULL;

-- Preserve the existing column order and types for CREATE OR REPLACE and old consumers.
CREATE OR REPLACE VIEW public.v_appointment_register AS
 SELECT a.id,a.patient_id,a.doctor_id,a.schedule_id,a.starts_at,a.ends_at,a.status,a.version,
  a.created_by,a.request_id,a.request_hash,a.cancel_reason,
  coalesce(p.full_name,c.full_name) AS patient_name,d.full_name AS doctor_name,
  a.account_id,a.created_by_account_id
 FROM public.appointment a JOIN public.staff d ON d.id=a.doctor_id
 LEFT JOIN public.patient p ON p.id=a.patient_id
 LEFT JOIN public.portal_account c ON c.id=a.account_id AND a.patient_id IS NULL;

ALTER TABLE public.appointment_command
 ALTER COLUMN actor_id DROP NOT NULL,
 ADD COLUMN actor_account_id uuid REFERENCES public.portal_account,
 ADD CONSTRAINT appointment_command_actor CHECK (num_nonnulls(actor_id,actor_account_id)=1),
 DROP CONSTRAINT appointment_command_action_check,
 ADD CONSTRAINT appointment_command_action_check CHECK
  (action ~ '^(Create[A-Za-z]+|(Book|Reschedule|Cancel)(My)?Appointment)$');

-- Legacy/system events and anonymous access denials can have no identified actor.
ALTER TABLE public.audit_entry
 ADD COLUMN actor_account_id uuid REFERENCES public.portal_account,
 ADD CONSTRAINT audit_entry_actor CHECK (num_nonnulls(actor_id,actor_account_id)<=1),
 DROP CONSTRAINT audit_entry_entity_type,
 ADD CONSTRAINT audit_entry_entity_type CHECK (entity_type IN ('patient','staff','schedule','appointment','encounter',
  'prescription','referral','record_version','result_version','result_review','analytics','access',
  'portal_account','portal_session','portal_challenge','patient_account_link'));
ALTER TABLE public.appointment_event
 ADD COLUMN actor_account_id uuid REFERENCES public.portal_account,
 ADD CONSTRAINT appointment_event_actor CHECK (num_nonnulls(actor_id,actor_account_id)<=1);

CREATE OR REPLACE FUNCTION public.record_appointment_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 actor uuid := nullif(current_setting('mis.actor_id',true),'')::uuid;
 account uuid := nullif(current_setting('mis.actor_account_id',true),'')::uuid;
 status_event text;
BEGIN
 IF TG_OP='INSERT' THEN
  IF (actor IS NOT NULL AND actor IS DISTINCT FROM NEW.created_by)
   OR (account IS NOT NULL AND account IS DISTINCT FROM NEW.created_by_account_id) THEN
   RAISE EXCEPTION 'inconsistent appointment author' USING ERRCODE='23514',CONSTRAINT='appointment_actor_context';
  END IF;
  INSERT INTO public.appointment_event(appointment_id,event,actor_id,actor_account_id,new_starts_at,new_ends_at,version,new_status,reason)
  VALUES (NEW.id,'BOOKED',NEW.created_by,NEW.created_by_account_id,NEW.starts_at,NEW.ends_at,NEW.version,NEW.status,NEW.cancel_reason);
  RETURN NEW;
 END IF;

 IF (NEW.starts_at,NEW.ends_at,NEW.doctor_id,NEW.schedule_id) IS DISTINCT FROM
    (OLD.starts_at,OLD.ends_at,OLD.doctor_id,OLD.schedule_id) THEN
  INSERT INTO public.appointment_event(appointment_id,event,actor_id,actor_account_id,old_starts_at,new_starts_at,old_ends_at,new_ends_at,
   old_doctor_id,old_schedule_id,version,old_status,new_status)
  VALUES (NEW.id,'RESCHEDULED',actor,account,OLD.starts_at,NEW.starts_at,OLD.ends_at,NEW.ends_at,OLD.doctor_id,OLD.schedule_id,
   NEW.version,OLD.status,NEW.status);
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  status_event := CASE NEW.status WHEN 'IN_PROGRESS' THEN 'STARTED' WHEN 'COMPLETED' THEN 'COMPLETED'
   WHEN 'CANCELLED' THEN 'CANCELLED' WHEN 'BOOKED' THEN 'BOOKED' END;
  INSERT INTO public.appointment_event(appointment_id,event,actor_id,actor_account_id,old_starts_at,new_starts_at,old_ends_at,new_ends_at,
   old_doctor_id,old_schedule_id,version,old_status,new_status,reason)
  VALUES (NEW.id,status_event,actor,account,OLD.starts_at,NEW.starts_at,OLD.ends_at,NEW.ends_at,OLD.doctor_id,OLD.schedule_id,
   NEW.version,OLD.status,NEW.status,NEW.cancel_reason);
 END IF;
 RETURN NEW;
END $$;

-- A chart can be assigned once, never removed from an identified visit.
CREATE FUNCTION public.assert_appointment_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF (NEW.account_id,NEW.created_by,NEW.created_by_account_id) IS DISTINCT FROM
    (OLD.account_id,OLD.created_by,OLD.created_by_account_id) THEN
  RAISE EXCEPTION 'immutable appointment owner and author' USING ERRCODE='23514',CONSTRAINT='appointment_identity';
 END IF;
 IF NEW.patient_id IS DISTINCT FROM OLD.patient_id AND (OLD.patient_id IS NOT NULL OR OLD.status<>'BOOKED'
  OR nullif(current_setting('mis.actor_account_id',true),'') IS NOT NULL
  OR NOT EXISTS (SELECT FROM public.staff WHERE id=nullif(current_setting('mis.actor_id',true),'')::uuid
                 AND active AND role='registrar')) THEN
  RAISE EXCEPTION 'invalid chart assignment' USING ERRCODE='23514',CONSTRAINT='appointment_chart_assignment';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER appointment_identity_guard BEFORE UPDATE OF patient_id,account_id,created_by,created_by_account_id ON public.appointment
 FOR EACH ROW EXECUTE FUNCTION public.assert_appointment_identity();
GRANT UPDATE(patient_id) ON public.appointment TO mis_app;

CREATE FUNCTION public.assert_encounter_chart() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS (SELECT FROM public.appointment WHERE id=NEW.appointment_id AND patient_id IS NULL) THEN
  RAISE EXCEPTION 'encounter requires a chart' USING ERRCODE='23514',CONSTRAINT='encounter_requires_chart';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER encounter_chart_guard BEFORE INSERT OR UPDATE OF appointment_id ON public.encounter
 FOR EACH ROW EXECUTE FUNCTION public.assert_encounter_chart();
REVOKE ALL ON FUNCTION public.assert_appointment_identity(),public.assert_encounter_chart() FROM PUBLIC;
