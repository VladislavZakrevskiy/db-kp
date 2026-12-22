CREATE TABLE public.portal_account (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    login text NOT NULL UNIQUE CHECK (login = lower(login) AND login ~ '^[^[:space:]]+$'),
    password_hash text NOT NULL CHECK (btrim(password_hash) <> ''),
    full_name text NOT NULL DEFAULT '',
    phone text NOT NULL DEFAULT '',
    birth_date date,
    active boolean NOT NULL DEFAULT true,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE public.portal_session (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES public.portal_account,
    token_hash text NOT NULL UNIQUE CHECK (btrim(token_hash) <> ''),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz
);

CREATE INDEX portal_session_live_idx ON public.portal_session(account_id, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE public.portal_challenge (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES public.portal_account,
    kind text NOT NULL CHECK (kind IN ('recovery', 'link')),
    code_hash text NOT NULL CHECK (btrim(code_hash) <> ''),
    patient_id uuid REFERENCES public.patient,
    expires_at timestamptz,
    used_at timestamptz,
    CHECK (CASE kind WHEN 'link' THEN patient_id IS NOT NULL AND expires_at IS NOT NULL ELSE patient_id IS NULL END)
);
-- Invalidate the previous code in the issuing transaction, including expired codes.

CREATE UNIQUE INDEX portal_challenge_pending_idx ON public.portal_challenge(account_id, kind) WHERE used_at IS NULL;

CREATE TABLE public.patient_account_link (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES public.portal_account,
    patient_id uuid NOT NULL REFERENCES public.patient,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
    verified_by uuid NOT NULL REFERENCES public.staff
);

CREATE UNIQUE INDEX patient_account_link_active_account_idx ON public.patient_account_link(account_id) WHERE status = 'active';

CREATE UNIQUE INDEX patient_account_link_active_patient_idx ON public.patient_account_link(patient_id) WHERE status = 'active';

GRANT SELECT, INSERT ON public.portal_account, public.portal_session, public.portal_challenge, public.patient_account_link TO mis_app;
GRANT UPDATE (password_hash, full_name, phone, birth_date, active, version) ON public.portal_account TO mis_app;
GRANT UPDATE (revoked_at) ON public.portal_session TO mis_app;
GRANT UPDATE (used_at) ON public.portal_challenge TO mis_app;
GRANT UPDATE (status) ON public.patient_account_link TO mis_app;

ALTER TABLE public.staff ADD COLUMN public_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;

ALTER TABLE public.appointment
  ALTER COLUMN patient_id DROP NOT NULL,
  ALTER COLUMN created_by DROP NOT NULL,
  ADD COLUMN account_id uuid REFERENCES public.portal_account,
  ADD COLUMN created_by_account_id uuid REFERENCES public.portal_account,
  ADD CONSTRAINT appointment_author CHECK (num_nonnulls(created_by, created_by_account_id) = 1),
  ADD CONSTRAINT appointment_recipient CHECK (patient_id IS NOT NULL OR
    (account_id IS NOT NULL AND status IN ('BOOKED', 'CANCELLED'))),
  ADD CONSTRAINT appointment_account_overlap EXCLUDE USING gist
    (account_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
    WHERE (account_id IS NOT NULL AND status <> 'CANCELLED');

CREATE INDEX appointment_account_starts_idx ON public.appointment(account_id, starts_at, id) WHERE account_id IS NOT NULL;

ALTER TABLE public.appointment_command
  ALTER COLUMN actor_id DROP NOT NULL,
  ADD COLUMN actor_account_id uuid REFERENCES public.portal_account,
  ADD CONSTRAINT appointment_command_actor CHECK (num_nonnulls(actor_id, actor_account_id) = 1),
  DROP CONSTRAINT appointment_command_action_check,
  ADD CONSTRAINT appointment_command_action_check CHECK
    (action ~ '^(Create[A-Za-z]+|(Book|Reschedule|Cancel)(My)?Appointment)$');

-- Legacy/system events and anonymous access denials can have no identified actor.
ALTER TABLE public.audit_entry
  ADD COLUMN actor_account_id uuid REFERENCES public.portal_account,
  ADD CONSTRAINT audit_entry_actor CHECK (num_nonnulls(actor_id, actor_account_id) <= 1),
  DROP CONSTRAINT audit_entry_entity_type,
  ADD CONSTRAINT audit_entry_entity_type CHECK (entity_type IN ('patient', 'staff', 'schedule', 'appointment', 'encounter',
    'prescription', 'referral', 'record_version', 'result_version', 'result_review', 'analytics', 'access',
    'portal_account', 'portal_session', 'portal_challenge', 'patient_account_link'));

ALTER TABLE public.appointment_event
  ADD COLUMN actor_account_id uuid REFERENCES public.portal_account,
  ADD CONSTRAINT appointment_event_actor CHECK (num_nonnulls(actor_id, actor_account_id) <= 1);

CREATE OR REPLACE FUNCTION public.record_appointment_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := nullif(current_setting('mis.actor_id', true), '')::uuid;
  account uuid := nullif(current_setting('mis.actor_account_id', true), '')::uuid;
  status_event text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (actor IS NOT NULL AND actor IS DISTINCT FROM NEW.created_by)
      OR (account IS NOT NULL AND account IS DISTINCT FROM NEW.created_by_account_id) THEN
      RAISE EXCEPTION 'inconsistent appointment author' USING ERRCODE = '23514', CONSTRAINT = 'appointment_actor_context';
    END IF;
    INSERT INTO public.appointment_event(appointment_id, event, actor_id, actor_account_id, new_starts_at, new_ends_at, version, new_status, reason)
    VALUES (NEW.id, 'BOOKED', NEW.created_by, NEW.created_by_account_id, NEW.starts_at, NEW.ends_at, NEW.version, NEW.status, NEW.cancel_reason);
    RETURN NEW;
  END IF;

  IF (NEW.starts_at, NEW.ends_at, NEW.doctor_id, NEW.schedule_id) IS DISTINCT FROM
    (OLD.starts_at, OLD.ends_at, OLD.doctor_id, OLD.schedule_id) THEN
    INSERT INTO public.appointment_event(appointment_id, event, actor_id, actor_account_id, old_starts_at, new_starts_at, old_ends_at, new_ends_at,
      old_doctor_id, old_schedule_id, version, old_status, new_status)
    VALUES (NEW.id, 'RESCHEDULED', actor, account, OLD.starts_at, NEW.starts_at, OLD.ends_at, NEW.ends_at, OLD.doctor_id, OLD.schedule_id,
      NEW.version, OLD.status, NEW.status);
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    status_event := CASE NEW.status
      WHEN 'IN_PROGRESS' THEN 'STARTED'
      WHEN 'COMPLETED' THEN 'COMPLETED'
      WHEN 'CANCELLED' THEN 'CANCELLED'
      WHEN 'BOOKED' THEN 'BOOKED'
    END;
    INSERT INTO public.appointment_event(appointment_id, event, actor_id, actor_account_id, old_starts_at, new_starts_at, old_ends_at, new_ends_at,
      old_doctor_id, old_schedule_id, version, old_status, new_status, reason)
    VALUES (NEW.id, status_event, actor, account, OLD.starts_at, NEW.starts_at, OLD.ends_at, NEW.ends_at, OLD.doctor_id, OLD.schedule_id,
      NEW.version, OLD.status, NEW.status, NEW.cancel_reason);
  END IF;
  RETURN NEW;
END $$;

-- A chart can be assigned once, never removed from an identified visit.
CREATE FUNCTION public.assert_appointment_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (NEW.account_id, NEW.created_by, NEW.created_by_account_id) IS DISTINCT FROM
    (OLD.account_id, OLD.created_by, OLD.created_by_account_id) THEN
    RAISE EXCEPTION 'immutable appointment owner and author' USING ERRCODE = '23514', CONSTRAINT = 'appointment_identity';
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id AND (OLD.patient_id IS NOT NULL OR OLD.status <> 'BOOKED'
    OR nullif(current_setting('mis.actor_account_id', true), '') IS NOT NULL
    OR NOT EXISTS (SELECT FROM public.staff WHERE id = nullif(current_setting('mis.actor_id', true), '')::uuid
              AND active AND role = 'registrar')) THEN
    RAISE EXCEPTION 'invalid chart assignment' USING ERRCODE = '23514', CONSTRAINT = 'appointment_chart_assignment';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER appointment_identity_guard BEFORE UPDATE OF patient_id, account_id, created_by, created_by_account_id ON public.appointment
  FOR EACH ROW EXECUTE FUNCTION public.assert_appointment_identity();
GRANT UPDATE (patient_id) ON public.appointment TO mis_app;

CREATE FUNCTION public.assert_encounter_chart() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT FROM public.appointment WHERE id = NEW.appointment_id AND patient_id IS NULL) THEN
    RAISE EXCEPTION 'encounter requires a chart' USING ERRCODE = '23514', CONSTRAINT = 'encounter_requires_chart';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER encounter_chart_guard BEFORE INSERT OR UPDATE OF appointment_id ON public.encounter
  FOR EACH ROW EXECUTE FUNCTION public.assert_encounter_chart();
REVOKE ALL ON FUNCTION public.assert_appointment_identity(), public.assert_encounter_chart() FROM PUBLIC;

-- Each row authorizes one target, never the entire chart. No historical backfill.
CREATE TABLE public.patient_publication (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid NOT NULL REFERENCES public.patient,
    doctor_id uuid NOT NULL REFERENCES public.staff,
    published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    record_id uuid UNIQUE REFERENCES public.record_version,
    prescription_id uuid UNIQUE REFERENCES public.prescription,
    referral_id uuid UNIQUE REFERENCES public.referral,
    order_version integer CHECK (order_version > 0),
    result_id uuid,
    review_version integer,
    FOREIGN KEY (result_id, review_version) REFERENCES public.result_review(result_id, version) MATCH FULL,
    UNIQUE (result_id, review_version),
    CHECK (num_nonnulls(record_id, prescription_id, referral_id, result_id) = 1),
    CHECK ((order_version IS NOT NULL) = (prescription_id IS NOT NULL OR referral_id IS NOT NULL))
);

CREATE INDEX patient_publication_recent_idx ON public.patient_publication(patient_id, published_at DESC);

CREATE TRIGGER patient_publication_immutable BEFORE UPDATE OR DELETE ON public.patient_publication
  FOR EACH ROW EXECUTE FUNCTION public.reject_history_change();
REVOKE ALL ON public.patient_publication FROM PUBLIC, mis_app;
GRANT SELECT, INSERT ON public.patient_publication TO mis_app;

ALTER TABLE public.appointment_event DROP CONSTRAINT appointment_event_event_check,
  ADD CONSTRAINT appointment_event_event_check CHECK (event IN
    ('BOOKED', 'RESCHEDULED', 'STARTED', 'COMPLETED', 'CANCELLED', 'PATIENT_ASSIGNED'));

-- Keep assignment distinct from both rescheduling and granting account access.
CREATE FUNCTION public.record_chart_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.appointment_event(appointment_id, event, actor_id, version, new_status, new_starts_at, new_ends_at)
  VALUES (NEW.id, 'PATIENT_ASSIGNED', nullif(current_setting('mis.actor_id', true), '')::uuid,
              NEW.version, NEW.status, NEW.starts_at, NEW.ends_at);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.record_chart_assignment() FROM PUBLIC;

CREATE TRIGGER appointment_record_assignment AFTER UPDATE OF patient_id ON public.appointment
  FOR EACH ROW WHEN (OLD.patient_id IS NULL AND NEW.patient_id IS NOT NULL)
  EXECUTE FUNCTION public.record_chart_assignment();

CREATE OR REPLACE VIEW public.v_appointment_register AS
  SELECT a.id, a.patient_id, a.doctor_id, a.schedule_id, a.starts_at, a.ends_at, a.status, a.version,
    a.created_by, a.request_id, a.request_hash, a.cancel_reason,
    coalesce(p.full_name, c.full_name) AS patient_name, d.full_name AS doctor_name,
    a.account_id, a.created_by_account_id,
    CASE WHEN a.status = 'BOOKED' THEN c.phone END AS contact_phone,
    CASE WHEN a.status = 'BOOKED' THEN c.birth_date END AS contact_birth_date
  FROM public.appointment a JOIN public.staff d ON d.id = a.doctor_id
  LEFT JOIN public.patient p ON p.id = a.patient_id
  LEFT JOIN public.portal_account c ON c.id = a.account_id AND a.patient_id IS NULL;
