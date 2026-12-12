ALTER TABLE public.appointment_event DROP CONSTRAINT appointment_event_event_check,
 ADD CONSTRAINT appointment_event_event_check CHECK (event IN
  ('BOOKED','RESCHEDULED','STARTED','COMPLETED','CANCELLED','PATIENT_ASSIGNED'));

-- Keep assignment distinct from both rescheduling and granting account access.
CREATE FUNCTION public.record_chart_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO public.appointment_event(appointment_id,event,actor_id,version,new_status,new_starts_at,new_ends_at)
 VALUES (NEW.id,'PATIENT_ASSIGNED',nullif(current_setting('mis.actor_id',true),'')::uuid,
         NEW.version,NEW.status,NEW.starts_at,NEW.ends_at);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.record_chart_assignment() FROM PUBLIC;
CREATE TRIGGER appointment_record_assignment AFTER UPDATE OF patient_id ON public.appointment
 FOR EACH ROW WHEN (OLD.patient_id IS NULL AND NEW.patient_id IS NOT NULL)
 EXECUTE FUNCTION public.record_chart_assignment();

CREATE OR REPLACE VIEW public.v_appointment_register AS
 SELECT a.id,a.patient_id,a.doctor_id,a.schedule_id,a.starts_at,a.ends_at,a.status,a.version,
  a.created_by,a.request_id,a.request_hash,a.cancel_reason,
  coalesce(p.full_name,c.full_name) AS patient_name,d.full_name AS doctor_name,
  a.account_id,a.created_by_account_id,
  CASE WHEN a.status='BOOKED' THEN c.phone END AS contact_phone,
  CASE WHEN a.status='BOOKED' THEN c.birth_date END AS contact_birth_date
 FROM public.appointment a JOIN public.staff d ON d.id=a.doctor_id
 LEFT JOIN public.patient p ON p.id=a.patient_id
 LEFT JOIN public.portal_account c ON c.id=a.account_id AND a.patient_id IS NULL;
