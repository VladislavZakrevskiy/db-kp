ALTER TABLE public.appointment_command DROP CONSTRAINT appointment_command_action_check,
  ADD CONSTRAINT appointment_command_action_check CHECK (
    action ~ '^(Create[A-Za-z]+|(Book|Reschedule|Cancel)(My|Profile)?Appointment)$'
    OR action IN ('PublishService', 'DisableService', 'SetDoctorService', 'PrescribeCourse',
      'RecordPerformance', 'CorrectPerformance', 'StopCourse', 'ReopenStep', 'UpdateMinorPatient',
      'GrantRepresentation', 'ChangeRepresentation'));

ALTER TABLE public.audit_entry DROP CONSTRAINT audit_entry_entity_type,
  ADD CONSTRAINT audit_entry_entity_type CHECK (entity_type IN ('patient', 'staff', 'schedule', 'appointment', 'encounter',
    'prescription', 'referral', 'record_version', 'result_version', 'result_review', 'analytics', 'access',
    'portal_account', 'portal_session', 'portal_challenge', 'patient_account_link',
    'medical_service', 'service_price', 'doctor_service', 'procedure_course', 'procedure_step',
    'service_performance', 'patient_representative', 'representation_permission'));

ALTER TABLE public.staff ADD COLUMN catalog_manage boolean NOT NULL DEFAULT false;
REVOKE INSERT ON public.staff FROM mis_app;
GRANT INSERT(id, full_name, specialty, login, password_hash, role, active, version, public_key) ON public.staff TO mis_app;

-- Existing demo clinics retain their designated catalog administrator.
UPDATE public.staff SET catalog_manage = true
  WHERE id = md5('staff:3')::uuid AND login = 'admin' AND role = 'admin'
  AND EXISTS (SELECT FROM public.mis_schema_migration WHERE name = 'seed:demo');

-- A later promotion must not revive the privileges of an earlier appointment.
CREATE FUNCTION public.clear_catalog_permission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.catalog_manage := false;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.clear_catalog_permission() FROM PUBLIC;

CREATE TRIGGER staff_catalog_permission BEFORE UPDATE OF role, active ON public.staff
  FOR EACH ROW WHEN (NEW.role <> 'admin' OR NOT NEW.active)
  EXECUTE FUNCTION public.clear_catalog_permission();

CREATE TABLE public.medical_service (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]+$'),
    display_name text NOT NULL CHECK (btrim(display_name) <> ''),
    kind text NOT NULL CHECK (btrim(kind) <> ''),
    description text NOT NULL DEFAULT '',
    preparation text NOT NULL DEFAULT '',
    min_age integer NOT NULL DEFAULT 0 CHECK (min_age >= 0),
    max_age integer NOT NULL DEFAULT 0 CHECK (max_age = 0 OR max_age >= min_age),
    requires_referral boolean NOT NULL DEFAULT false,
    active boolean NOT NULL DEFAULT true,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE public.service_price (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    service_id uuid NOT NULL REFERENCES public.medical_service,
    price_kopecks bigint NOT NULL CHECK (price_kopecks >= 0),
    currency text NOT NULL CHECK (currency = 'RUB'),
    duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 15 AND 1440 AND duration_minutes%15 = 0),
    valid_from date NOT NULL,
    valid_to date CHECK (valid_to > valid_from),
    superseded boolean NOT NULL DEFAULT false,
    EXCLUDE USING gist(service_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&) WHERE (NOT superseded)
);

CREATE TABLE public.doctor_service (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    doctor_id uuid NOT NULL REFERENCES public.staff,
    service_id uuid NOT NULL REFERENCES public.medical_service,
    valid_from date NOT NULL,
    valid_to date CHECK (valid_to > valid_from),
    revoked boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    EXCLUDE USING gist(service_id WITH =, doctor_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&) WHERE (NOT revoked)
);
GRANT SELECT, INSERT ON public.medical_service, public.service_price, public.doctor_service TO mis_app;
GRANT UPDATE (display_name, kind, description, preparation, min_age, max_age, requires_referral, active, version) ON public.medical_service TO mis_app;
GRANT UPDATE (valid_to, superseded) ON public.service_price TO mis_app;
GRANT UPDATE (valid_from, valid_to, revoked, version) ON public.doctor_service TO mis_app;

-- Legacy appointments retain their exact interval and have no inferred price.
ALTER TABLE public.appointment
  ADD COLUMN service_id uuid REFERENCES public.medical_service(id),
  ADD COLUMN service_code text,
  ADD COLUMN service_version text,
  ADD COLUMN service_name text,
  ADD COLUMN price_kopecks bigint,
  ADD COLUMN currency text,
  ADD COLUMN duration_minutes integer,
  ADD COLUMN representation_id uuid,
  ADD CONSTRAINT appointment_represented CHECK (representation_id IS NULL OR
      (account_id IS NULL AND created_by_account_id IS NOT NULL AND patient_id IS NOT NULL AND service_id IS NOT NULL)),
  ADD CONSTRAINT appointment_service_snapshot CHECK (
      num_nonnulls(service_id, service_code, service_version, service_name, price_kopecks, currency, duration_minutes) = 0 OR
      (num_nonnulls(service_id, service_code, service_version, service_name, price_kopecks, currency, duration_minutes) = 7
    AND btrim(service_code) <> '' AND btrim(service_version) <> '' AND btrim(service_name) <> ''
    AND price_kopecks >= 0 AND currency = 'RUB' AND duration_minutes > 0 AND duration_minutes%15 = 0
    AND ends_at = starts_at+duration_minutes*interval '1 minute'));

CREATE INDEX appointment_service_doctor_idx ON public.appointment(service_id, doctor_id, starts_at)
  WHERE service_id IS NOT NULL AND status = 'BOOKED';

CREATE FUNCTION public.keep_booking_terms() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (OLD.service_id, OLD.service_code, OLD.service_version, OLD.service_name, OLD.price_kopecks, OLD.currency,
          OLD.duration_minutes, OLD.representation_id) IS DISTINCT FROM
    (NEW.service_id, NEW.service_code, NEW.service_version, NEW.service_name, NEW.price_kopecks, NEW.currency,
          NEW.duration_minutes, NEW.representation_id) THEN
    RAISE EXCEPTION 'immutable booking terms' USING ERRCODE = '23514', CONSTRAINT = 'appointment_terms_immutable';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.keep_booking_terms() FROM PUBLIC;

CREATE TRIGGER appointment_terms_guard BEFORE UPDATE OF service_id, service_code, service_version, service_name,
  price_kopecks, currency, duration_minutes, representation_id ON public.appointment
  FOR EACH ROW EXECUTE FUNCTION public.keep_booking_terms();

ALTER TABLE public.appointment_command ADD COLUMN representation_id uuid, ADD COLUMN recipient_id uuid,
  ADD COLUMN representation_version text;

ALTER TABLE public.audit_entry ADD COLUMN representation_id uuid, ADD COLUMN recipient_id uuid;

ALTER TABLE public.appointment_event ADD COLUMN representation_id uuid, ADD COLUMN service_version text,
  ADD COLUMN service_code text, ADD COLUMN service_name text, ADD COLUMN price_kopecks bigint,
  ADD COLUMN currency text, ADD COLUMN duration_minutes integer;

-- The actor's authority belongs to this event, not necessarily to the original author.
CREATE FUNCTION public.capture_booking_terms() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.representation_id := nullif(current_setting('mis.representation_id', true), '')::uuid;
  SELECT service_version, service_code, service_name, price_kopecks, currency, duration_minutes
  INTO NEW.service_version, NEW.service_code, NEW.service_name, NEW.price_kopecks, NEW.currency, NEW.duration_minutes
  FROM public.appointment WHERE id = NEW.appointment_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.capture_booking_terms() FROM PUBLIC;

CREATE TRIGGER appointment_event_terms BEFORE INSERT ON public.appointment_event
  FOR EACH ROW EXECUTE FUNCTION public.capture_booking_terms();

CREATE OR REPLACE VIEW public.v_appointment_register AS
  SELECT a.id, a.patient_id, a.doctor_id, a.schedule_id, a.starts_at, a.ends_at, a.status, a.version,
    a.created_by, a.request_id, a.request_hash, a.cancel_reason,
    coalesce(p.full_name, c.full_name) AS patient_name, d.full_name AS doctor_name,
    a.account_id, a.created_by_account_id,
    CASE WHEN a.status = 'BOOKED' THEN c.phone END AS contact_phone,
    CASE WHEN a.status = 'BOOKED' THEN c.birth_date END AS contact_birth_date,
    CASE WHEN a.service_id IS NOT NULL THEN jsonb_build_object('code', a.service_code, 'version', a.service_version,
      'display_name', a.service_name, 'price_kopecks', a.price_kopecks, 'currency', a.currency, 'duration_minutes', a.duration_minutes,
      'needs_attention', a.status = 'BOOKED' AND NOT EXISTS (
          SELECT FROM public.doctor_service ds JOIN public.medical_service m ON m.id = ds.service_id
          WHERE ds.doctor_id = a.doctor_id AND ds.service_id = a.service_id AND m.active AND d.active AND d.role = 'doctor'
              AND NOT ds.revoked AND daterange(ds.valid_from, ds.valid_to, '[)') @> (a.starts_at AT TIME ZONE 'Europe/Moscow')::date))
    END AS service
  FROM public.appointment a JOIN public.staff d ON d.id = a.doctor_id
  LEFT JOIN public.patient p ON p.id = a.patient_id
  LEFT JOIN public.portal_account c ON c.id = a.account_id AND a.patient_id IS NULL;
