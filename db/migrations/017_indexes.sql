-- 017: indexes for the real reads: audit screens, chart access, encounter documents and the patient
-- registry. appointment_command(created_at) already exists in 014.
CREATE INDEX audit_entry_entity_event_idx ON public.audit_entry(entity_id,event_at DESC) WHERE entity_id IS NOT NULL;

CREATE INDEX audit_entry_event_idx ON public.audit_entry(event_at DESC);

CREATE INDEX encounter_responsible_idx ON public.encounter(responsible_doctor_id);

CREATE INDEX referral_encounter_idx ON public.referral(encounter_id);

CREATE INDEX prescription_encounter_idx ON public.prescription(encounter_id);

CREATE INDEX appointment_patient_starts_idx ON public.appointment(patient_id,starts_at);
