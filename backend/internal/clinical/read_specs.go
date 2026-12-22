package clinical

import "github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"

var (
	patientSpec = dbread.Spec{
		Table: "patient", Kind: "patients",
		Fields: `'patients/'||x.id name,x.full_name,x.birth_date,x.phone,x.identity_ref,x.version::text etag`,
		Order:  "x.full_name,x.id",
	}
	encounterSpec = dbread.Spec{
		Table: "encounter", Kind: "encounters",
		Fields: `'encounters/'||x.id name,'appointments/'||x.appointment_id appointment,(SELECT 'patients/'||a.patient_id FROM appointment a WHERE a.id=x.appointment_id) patient,'staff/'||x.responsible_doctor_id responsible_doctor,x.opened_at,x.closed_at,x.version::text etag`,
		Order:  "x.opened_at,x.id",
	}
	recordSpec = dbread.Spec{
		Table: "record_version", Kind: "records",
		Fields: `'records/'||x.id name,'encounters/'||x.encounter_id encounter,x.version,'staff/'||x.author_id author,x.created_at,x.complaints,x.history,x.examination,x.diagnosis,x.recommendations,x.correction_reason`,
		Order:  "x.encounter_id,x.version",
	}
	prescriptionSpec = dbread.Spec{
		Table: "prescription", Kind: "prescriptions",
		Fields: `'prescriptions/'||x.id name,'encounters/'||x.encounter_id encounter,'staff/'||x.author_id author,x.created_at,x.text,x.cancelled_at,x.cancel_reason,x.version::text etag`,
		Order:  "x.created_at,x.id",
	}
	referralSpec = dbread.Spec{
		Table: "referral", Kind: "referrals",
		Fields: `'referrals/'||x.id name,'encounters/'||x.encounter_id encounter,'staff/'||x.responsible_doctor_id responsible_doctor,'staff/'||x.author_id author,x.created_at,x.study,x.cancelled_at,x.cancel_reason,x.version::text etag`,
		Order:  "x.created_at,x.id",
	}
	resultSpec = dbread.Spec{
		Table: "result_version", Kind: "results",
		Fields: `'results/'||x.id name,'referrals/'||x.referral_id referral,x.version,'staff/'||x.author_id author,x.entered_at,x.performed_at,x.source,x.result_text,x.correction_reason`,
		Order:  "x.referral_id,x.version",
	}
	reviewSpec = dbread.Spec{
		Table: "result_review", Kind: "reviews",
		Fields: `'reviews/'||x.result_id||'~'||x.version name,'results/'||x.result_id result,x.version,'staff/'||x.doctor_id doctor,x.reviewed_at,x.conclusion,x.correction_reason`,
		Order:  "x.result_id,x.version",
	}
	auditSpec = dbread.Spec{
		Table: "audit_entry", Kind: "auditEntries",
		Fields: `'auditEntries/'||x.id name,'staff/'||x.actor_id actor,x.event_at,x.action,x.entity_type,x.entity_id,x.outcome,'staff/'||x.old_doctor_id old_doctor,'staff/'||x.new_doctor_id new_doctor,x.reason`,
		Order:  "x.event_at DESC,x.id DESC",
	}
	transferSpec = dbread.Spec{
		Table: `(SELECT 'encounters/'||e.id name,e.responsible_doctor_id,e.version FROM encounter e WHERE e.closed_at IS NULL UNION ALL SELECT 'referrals/'||r.id,r.responsible_doctor_id,r.version FROM referral r WHERE r.cancelled_at IS NULL)`, Kind: "transferItems",
		Fields: `x.name,'staff/'||x.responsible_doctor_id responsible_doctor,(SELECT specialty FROM staff WHERE id=x.responsible_doctor_id) specialty,x.version::text etag`,
		Order:  "x.name",
	}
)
