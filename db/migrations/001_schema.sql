CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE EXTENSION IF NOT EXISTS btree_gist;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

CREATE TABLE patient (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text NOT NULL CHECK (btrim(full_name) <> ''), birth_date date NOT NULL,
 phone text, identity_ref text, version integer NOT NULL DEFAULT 1 CHECK(version>0)
);

CREATE TABLE staff (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text NOT NULL CHECK(btrim(full_name)<>''), specialty text,
 login text NOT NULL UNIQUE CHECK(btrim(login)<>''), password_hash text NOT NULL CHECK(btrim(password_hash)<>''), role text NOT NULL CHECK(role IN ('registrar','doctor','admin')),
 active boolean NOT NULL DEFAULT true, version integer NOT NULL DEFAULT 1 CHECK(version>0),
 CHECK(role <> 'doctor' OR nullif(btrim(specialty),'') IS NOT NULL)
);

CREATE TABLE schedule (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), doctor_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, CONSTRAINT schedule_bounds CHECK(ends_at>starts_at), UNIQUE(id,doctor_id),
 CONSTRAINT schedule_doctor_overlap EXCLUDE USING gist(doctor_id WITH =, tstzrange(starts_at,ends_at,'[)') WITH &&)
);

CREATE TABLE appointment (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), patient_id uuid NOT NULL REFERENCES patient ON DELETE RESTRICT,
 doctor_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT, schedule_id uuid NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 status text NOT NULL CONSTRAINT appointment_status CHECK(status IN ('BOOKED','IN_PROGRESS','COMPLETED','CANCELLED')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0), created_by uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
 request_id uuid NOT NULL UNIQUE, request_hash text NOT NULL CHECK(btrim(request_hash)<>''), cancel_reason text,
 CONSTRAINT appointment_cancel_reason CHECK(status<>'CANCELLED' OR nullif(btrim(cancel_reason),'') IS NOT NULL),
 CONSTRAINT appointment_bounds CHECK(ends_at>starts_at),
 CONSTRAINT appointment_schedule_doctor_fk FOREIGN KEY(schedule_id,doctor_id) REFERENCES schedule(id,doctor_id) ON DELETE RESTRICT,
 CONSTRAINT appointment_doctor_overlap EXCLUDE USING gist(doctor_id WITH =, tstzrange(starts_at,ends_at,'[)') WITH &&) WHERE (status<>'CANCELLED'),
 CONSTRAINT appointment_patient_overlap EXCLUDE USING gist(patient_id WITH =, tstzrange(starts_at,ends_at,'[)') WITH &&) WHERE (status<>'CANCELLED')
);

CREATE TABLE encounter (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), appointment_id uuid NOT NULL UNIQUE REFERENCES appointment ON DELETE RESTRICT,
 responsible_doctor_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT, opened_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz,
 version integer NOT NULL DEFAULT 1 CHECK(version>0), CHECK(closed_at>=opened_at)
);

CREATE TABLE record_version (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), encounter_id uuid NOT NULL REFERENCES encounter ON DELETE RESTRICT,
 version integer NOT NULL CHECK(version>0), author_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT, created_at timestamptz NOT NULL DEFAULT now(),
 complaints text, history text, examination text, diagnosis text, recommendations text, correction_reason text, UNIQUE(encounter_id,version)
);

CREATE TABLE prescription (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), encounter_id uuid NOT NULL REFERENCES encounter ON DELETE RESTRICT,
 author_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT, created_at timestamptz NOT NULL DEFAULT now(), text text NOT NULL CHECK(btrim(text)<>''),
 cancelled_at timestamptz, cancel_reason text, version integer NOT NULL DEFAULT 1 CHECK(version>0),
 CHECK(cancelled_at IS NULL OR nullif(btrim(cancel_reason),'') IS NOT NULL)
);

CREATE TABLE referral (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), responsible_doctor_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
 encounter_id uuid NOT NULL REFERENCES encounter ON DELETE RESTRICT, author_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now(), study text NOT NULL CHECK(btrim(study)<>''), cancelled_at timestamptz, cancel_reason text,
 version integer NOT NULL DEFAULT 1 CHECK(version>0), CHECK(cancelled_at IS NULL OR nullif(btrim(cancel_reason),'') IS NOT NULL)
);

CREATE TABLE result_version (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), referral_id uuid NOT NULL REFERENCES referral ON DELETE RESTRICT, version integer NOT NULL CHECK(version>0),
 author_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT, entered_at timestamptz NOT NULL DEFAULT now(), performed_at timestamptz NOT NULL,
 source text NOT NULL CHECK(btrim(source)<>''), result_text text NOT NULL CHECK(btrim(result_text)<>''), correction_reason text,
 UNIQUE(referral_id,version), CHECK(version=1 OR nullif(btrim(correction_reason),'') IS NOT NULL)
);

CREATE TABLE result_review (
 result_id uuid NOT NULL REFERENCES result_version ON DELETE RESTRICT, version integer NOT NULL CHECK(version>0), doctor_id uuid NOT NULL REFERENCES staff ON DELETE RESTRICT,
 reviewed_at timestamptz NOT NULL DEFAULT now(), conclusion text NOT NULL CHECK(btrim(conclusion)<>''), correction_reason text,
 PRIMARY KEY(result_id,version), CHECK(version=1 OR nullif(btrim(correction_reason),'') IS NOT NULL)
);

CREATE TABLE audit_entry (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid REFERENCES staff ON DELETE RESTRICT, event_at timestamptz NOT NULL DEFAULT now(),
 action text NOT NULL CHECK(btrim(action)<>''), entity_type text NOT NULL CHECK(btrim(entity_type)<>''), entity_id uuid,
 outcome text NOT NULL CHECK(btrim(outcome)<>''), old_doctor_id uuid REFERENCES staff ON DELETE RESTRICT, new_doctor_id uuid REFERENCES staff ON DELETE RESTRICT, reason text,
 CHECK ((old_doctor_id IS NULL AND new_doctor_id IS NULL) OR
 (old_doctor_id IS NOT NULL AND new_doctor_id IS NOT NULL AND old_doctor_id<>new_doctor_id AND actor_id IS NOT NULL AND entity_id IS NOT NULL AND nullif(btrim(reason),'') IS NOT NULL))
);
