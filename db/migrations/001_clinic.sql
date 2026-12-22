CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE EXTENSION IF NOT EXISTS btree_gist;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

CREATE TABLE patient (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name text NOT NULL CHECK (btrim(full_name) <> ''),
    birth_date date NOT NULL,
    phone text,
    identity_ref text,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE staff (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name text NOT NULL CHECK (btrim(full_name) <> ''),
    specialty text,
    login text NOT NULL UNIQUE CHECK (btrim(login) <> ''),
    password_hash text NOT NULL CHECK (btrim(password_hash) <> ''),
    role text NOT NULL CHECK (role IN ('registrar', 'doctor', 'admin')),
    active boolean NOT NULL DEFAULT true,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    CHECK (role <> 'doctor' OR nullif(btrim(specialty), '') IS NOT NULL)
);

CREATE TABLE schedule (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    doctor_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    CONSTRAINT schedule_bounds CHECK (ends_at > starts_at),
    UNIQUE (id, doctor_id),
    CONSTRAINT schedule_doctor_overlap EXCLUDE USING gist(doctor_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
);

CREATE TABLE appointment (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid NOT NULL REFERENCES patient ON DELETE RESTRICT,
    doctor_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
    schedule_id uuid NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    status text NOT NULL CONSTRAINT appointment_status CHECK (status IN ('BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_by uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
    request_id uuid NOT NULL UNIQUE,
    request_hash text NOT NULL CHECK (btrim(request_hash) <> ''),
    cancel_reason text,
    CONSTRAINT appointment_cancel_reason CHECK (status <> 'CANCELLED' OR nullif(btrim(cancel_reason), '') IS NOT NULL),
    CONSTRAINT appointment_bounds CHECK (ends_at > starts_at),
    CONSTRAINT appointment_schedule_doctor_fk FOREIGN KEY (schedule_id, doctor_id) REFERENCES schedule(id, doctor_id) ON DELETE RESTRICT,
    CONSTRAINT appointment_doctor_overlap EXCLUDE USING gist(doctor_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status <> 'CANCELLED'),
    CONSTRAINT appointment_patient_overlap EXCLUDE USING gist(patient_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status <> 'CANCELLED')
);

CREATE TABLE encounter (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    appointment_id uuid NOT NULL UNIQUE REFERENCES appointment ON DELETE RESTRICT,
    responsible_doctor_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
    opened_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    CHECK (closed_at >= opened_at)
);

CREATE TABLE record_version (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    encounter_id uuid NOT NULL REFERENCES encounter ON DELETE RESTRICT,
    version integer NOT NULL CHECK (version > 0),
    author_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    complaints text,
    history text,
    examination text,
    diagnosis text,
    recommendations text,
    correction_reason text,
    UNIQUE (encounter_id, version)
);

CREATE TABLE prescription (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    encounter_id uuid NOT NULL REFERENCES encounter ON DELETE RESTRICT,
    author_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    text text NOT NULL CHECK (btrim(text) <> ''),
    cancelled_at timestamptz,
    cancel_reason text,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    CHECK (cancelled_at IS NULL OR nullif(btrim(cancel_reason), '') IS NOT NULL)
);

CREATE TABLE referral (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    responsible_doctor_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
    encounter_id uuid NOT NULL REFERENCES encounter ON DELETE RESTRICT,
    author_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    study text NOT NULL CHECK (btrim(study) <> ''),
    cancelled_at timestamptz,
    cancel_reason text,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    CHECK (cancelled_at IS NULL OR nullif(btrim(cancel_reason), '') IS NOT NULL)
);

CREATE TABLE result_version (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    referral_id uuid NOT NULL REFERENCES referral ON DELETE RESTRICT,
    version integer NOT NULL CHECK (version > 0),
    author_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
    entered_at timestamptz NOT NULL DEFAULT now(),
    performed_at timestamptz NOT NULL,
    source text NOT NULL CHECK (btrim(source) <> ''),
    result_text text NOT NULL CHECK (btrim(result_text) <> ''),
    correction_reason text,
    UNIQUE (referral_id, version),
    CHECK (version = 1 OR nullif(btrim(correction_reason), '') IS NOT NULL)
);

CREATE TABLE result_review (
    result_id uuid NOT NULL REFERENCES result_version ON DELETE RESTRICT,
    version integer NOT NULL CHECK (version > 0),
    doctor_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
    reviewed_at timestamptz NOT NULL DEFAULT now(),
    conclusion text NOT NULL CHECK (btrim(conclusion) <> ''),
    correction_reason text,
    PRIMARY KEY (result_id, version),
    CHECK (version = 1 OR nullif(btrim(correction_reason), '') IS NOT NULL)
);

CREATE TABLE audit_entry (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id uuid REFERENCES staff ON DELETE RESTRICT,
    event_at timestamptz NOT NULL DEFAULT now(),
    action text NOT NULL CHECK (btrim(action) <> ''),
    entity_type text NOT NULL CHECK (btrim(entity_type) <> ''),
    entity_id uuid,
    outcome text NOT NULL CHECK (btrim(outcome) <> ''),
    old_doctor_id uuid REFERENCES staff ON DELETE RESTRICT,
    new_doctor_id uuid REFERENCES staff ON DELETE RESTRICT,
    reason text,
    CHECK (
        (old_doctor_id IS NULL AND new_doctor_id IS NULL)
        OR (old_doctor_id IS NOT NULL AND new_doctor_id IS NOT NULL
            AND old_doctor_id <> new_doctor_id AND actor_id IS NOT NULL
            AND entity_id IS NOT NULL AND nullif(btrim(reason), '') IS NOT NULL)
    )
);

CREATE INDEX appointment_doctor_starts_idx ON appointment(doctor_id, starts_at, id);

CREATE INDEX referral_responsible_active_idx ON referral(responsible_doctor_id, id) WHERE cancelled_at IS NULL;

CREATE INDEX audit_entry_entity_event_idx ON public.audit_entry(entity_id, event_at DESC) WHERE entity_id IS NOT NULL;

CREATE INDEX audit_entry_event_idx ON public.audit_entry(event_at DESC);

CREATE INDEX encounter_responsible_idx ON public.encounter(responsible_doctor_id);

CREATE INDEX referral_encounter_idx ON public.referral(encounter_id);

CREATE INDEX prescription_encounter_idx ON public.prescription(encounter_id);

CREATE INDEX appointment_patient_starts_idx ON public.appointment(patient_id, starts_at);

ALTER TABLE public.audit_entry
  ADD CONSTRAINT audit_entry_entity_type CHECK (entity_type IN ('patient', 'staff', 'schedule', 'appointment', 'encounter',
    'prescription', 'referral', 'record_version', 'result_version', 'result_review', 'analytics', 'access')),
  ADD CONSTRAINT audit_entry_outcome CHECK (outcome IN ('SUCCESS', 'DENIED'));

-- Failed sign-ins only. The normalized login never includes the password.
CREATE TABLE public.login_attempt (
    id bigserial PRIMARY KEY,
    login text NOT NULL CHECK (btrim(login) <> ''),
    ip inet,
    at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX login_attempt_login_at_idx ON public.login_attempt(login, at DESC);

CREATE INDEX login_attempt_at_idx ON public.login_attempt(at);

REVOKE ALL ON public.login_attempt FROM PUBLIC;

GRANT SELECT, INSERT, DELETE ON public.login_attempt TO mis_app;

GRANT USAGE, SELECT ON SEQUENCE public.login_attempt_id_seq TO mis_app;

CREATE FUNCTION public.set_staff_state(target uuid, next_role text, next_active boolean, actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE was_role text; was_active boolean;

BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.staff a WHERE a.id = actor AND a.role = 'admin' AND a.active) THEN
    RAISE EXCEPTION 'staff % must be an active admin', actor USING ERRCODE = '42501', CONSTRAINT = 'staff_state_actor_required';
  END IF;

  IF next_active IS NULL OR next_role IS NULL OR next_role NOT IN ('admin', 'registrar', 'doctor') THEN
    RAISE EXCEPTION 'invalid staff state %, %', next_role, next_active USING ERRCODE = '23514', CONSTRAINT = 'staff_state_invalid_args';
  END IF;

  SELECT s.role, s.active INTO was_role, was_active FROM public.staff s WHERE s.id = target FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'staff % not found', target USING ERRCODE = '23514', CONSTRAINT = 'staff_state_target';
  END IF;

  IF target = actor AND (next_role IS DISTINCT FROM was_role OR next_active IS DISTINCT FROM was_active) THEN
    RAISE EXCEPTION 'staff % cannot change own role or activity', target USING ERRCODE = '23514', CONSTRAINT = 'staff_state_self_change';
  END IF;

  IF was_role = 'admin' AND was_active AND (next_role IS DISTINCT FROM 'admin' OR next_active IS DISTINCT FROM true)
    AND NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.role = 'admin' AND s.active AND s.id <> target) THEN
    RAISE EXCEPTION 'staff % is the last active admin', target USING ERRCODE = '23514', CONSTRAINT = 'staff_state_last_admin';
  END IF;

  UPDATE public.staff SET role = next_role, active = next_active, version = version+1 WHERE id = target;
END $$;

REVOKE ALL ON FUNCTION public.set_staff_state(uuid, text, boolean, uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.set_staff_state(uuid, text, boolean, uuid) TO mis_app;

GRANT USAGE ON SCHEMA public TO mis_app;

GRANT SELECT, INSERT ON patient, staff, schedule, appointment, encounter, prescription, referral, record_version, result_version, result_review, audit_entry TO mis_app;

GRANT UPDATE (full_name, birth_date, phone, identity_ref, version) ON patient TO mis_app;

GRANT UPDATE (full_name, specialty, login, password_hash, version) ON staff TO mis_app;

GRANT UPDATE (doctor_id, schedule_id, starts_at, ends_at, status, version, cancel_reason) ON appointment TO mis_app;

GRANT UPDATE (responsible_doctor_id, closed_at, version) ON encounter TO mis_app;

GRANT UPDATE (cancelled_at, cancel_reason, version) ON prescription TO mis_app;

GRANT UPDATE (responsible_doctor_id, cancelled_at, cancel_reason, version) ON referral TO mis_app;
