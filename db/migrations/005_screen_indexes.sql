-- Both candidates reduced shared-buffer accesses on the 30,000-appointment fixture.
-- db/verify-indexes.sh repeats the decision against the exact SELECTs used by the backend.
CREATE INDEX appointment_doctor_starts_idx ON appointment(doctor_id,starts_at,id);

CREATE INDEX referral_responsible_active_idx ON referral(responsible_doctor_id,id) WHERE cancelled_at IS NULL;
