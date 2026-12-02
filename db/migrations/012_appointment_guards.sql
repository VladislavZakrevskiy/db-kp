-- Domain guards that used to live only in Go: a slot belongs to its shift, statuses follow the
-- matrix, a clinician is staff with role 'doctor', and a closed protocol keeps correction reasons.
CREATE TABLE public.appointment_transition(
 from_status text NOT NULL CONSTRAINT appointment_transition_from CHECK(from_status IN ('BOOKED','IN_PROGRESS','COMPLETED','CANCELLED')),
 to_status text NOT NULL CONSTRAINT appointment_transition_to CHECK(to_status IN ('BOOKED','IN_PROGRESS','COMPLETED','CANCELLED')),
 PRIMARY KEY(from_status,to_status)
);

INSERT INTO public.appointment_transition(from_status,to_status) VALUES ('BOOKED','IN_PROGRESS'),('BOOKED','CANCELLED'),('IN_PROGRESS','COMPLETED');

REVOKE ALL ON TABLE public.appointment_transition FROM PUBLIC;

CREATE FUNCTION public.assert_appointment_slot() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE shift_start timestamptz; shift_end timestamptz; shift_doctor uuid;

BEGIN
 SELECT s.starts_at,s.ends_at,s.doctor_id INTO shift_start,shift_end,shift_doctor FROM public.schedule s WHERE s.id=NEW.schedule_id;

 IF NOT FOUND OR shift_doctor<>NEW.doctor_id OR NEW.starts_at<shift_start OR NEW.ends_at>shift_end THEN
  RAISE EXCEPTION 'appointment % does not fit shift %',NEW.id,NEW.schedule_id USING ERRCODE='23514',CONSTRAINT='appointment_within_schedule';
 END IF;

 RETURN NEW;
END $$;

CREATE FUNCTION public.assert_appointment_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 -- An unknown target status is left to the appointment_status check constraint.
 IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('BOOKED','IN_PROGRESS','COMPLETED','CANCELLED')
  AND NOT EXISTS(SELECT 1 FROM public.appointment_transition t WHERE t.from_status=OLD.status AND t.to_status=NEW.status) THEN
  RAISE EXCEPTION 'appointment % cannot move from % to %',NEW.id,OLD.status,NEW.status USING ERRCODE='23514',CONSTRAINT='appointment_status_transition';
 END IF;

 RETURN NEW;
END $$;

CREATE FUNCTION public.assert_appointment_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF OLD.status<>'BOOKED' AND (NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
  OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id OR NEW.schedule_id IS DISTINCT FROM OLD.schedule_id) THEN
  RAISE EXCEPTION 'appointment % is fixed after it left BOOKED',NEW.id USING ERRCODE='23514',CONSTRAINT='appointment_immutable_after_start';
 END IF;

 RETURN NEW;
END $$;

CREATE FUNCTION public.assert_schedule_bounds() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.appointment a WHERE a.schedule_id=NEW.id AND a.status<>'CANCELLED'
  AND (a.starts_at<NEW.starts_at OR a.ends_at>NEW.ends_at)) THEN
  RAISE EXCEPTION 'shift % no longer contains its appointments',NEW.id USING ERRCODE='23514',CONSTRAINT='schedule_keeps_appointments';
 END IF;

 RETURN NULL;
END $$;

CREATE FUNCTION public.assert_doctor(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.staff s WHERE s.id=target AND s.role='doctor') THEN
  RAISE EXCEPTION 'staff % must have role doctor',target USING ERRCODE='23514',CONSTRAINT='doctor_role_required';
 END IF;
END $$;

CREATE FUNCTION public.enforce_doctor_role() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME IN ('encounter','referral') THEN
  PERFORM public.assert_doctor(NEW.responsible_doctor_id);
 ELSE
  PERFORM public.assert_doctor(NEW.doctor_id);
 END IF;

 RETURN NEW;
END $$;

CREATE FUNCTION public.assert_record_correction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.version>1 AND nullif(btrim(NEW.correction_reason),'') IS NULL
  AND EXISTS(SELECT 1 FROM public.encounter e WHERE e.id=NEW.encounter_id AND e.closed_at IS NOT NULL) THEN
  RAISE EXCEPTION 'record version % of encounter % needs a correction reason',NEW.version,NEW.encounter_id USING ERRCODE='23514',CONSTRAINT='record_correction_reason';
 END IF;

 RETURN NEW;
END $$;

CREATE TRIGGER appointment_slot_guard BEFORE INSERT OR UPDATE ON public.appointment
 FOR EACH ROW EXECUTE FUNCTION public.assert_appointment_slot();

CREATE TRIGGER appointment_transition_guard BEFORE UPDATE ON public.appointment
 FOR EACH ROW EXECUTE FUNCTION public.assert_appointment_transition();

CREATE TRIGGER appointment_immutable_guard BEFORE UPDATE ON public.appointment
 FOR EACH ROW EXECUTE FUNCTION public.assert_appointment_immutable();

CREATE CONSTRAINT TRIGGER schedule_keeps_appointments AFTER UPDATE ON public.schedule
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.assert_schedule_bounds();

-- Four clinician references share one guard: schedule, appointment, encounter and referral.
DO $$
DECLARE target record;

BEGIN
 FOR target IN SELECT * FROM (VALUES('schedule','doctor_id'),('appointment','doctor_id'),('encounter','responsible_doctor_id'),('referral','responsible_doctor_id'))v(tbl,col)
 LOOP
  EXECUTE format('CREATE TRIGGER %I_doctor_role BEFORE INSERT OR UPDATE OF %I ON public.%I FOR EACH ROW EXECUTE FUNCTION public.enforce_doctor_role()',target.tbl,target.col,target.tbl);
 END LOOP;
END $$;

CREATE TRIGGER record_correction_guard BEFORE INSERT ON public.record_version
 FOR EACH ROW EXECUTE FUNCTION public.assert_record_correction();

REVOKE ALL ON FUNCTION public.assert_appointment_slot(),public.assert_appointment_transition(),public.assert_appointment_immutable(),
 public.assert_schedule_bounds(),public.assert_doctor(uuid),public.enforce_doctor_role(),public.assert_record_correction() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.assert_appointment_slot(),public.assert_appointment_transition(),public.assert_appointment_immutable(),
 public.assert_schedule_bounds(),public.enforce_doctor_role(),public.assert_record_correction() TO mis_app;
