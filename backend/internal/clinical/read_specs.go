package clinical

import (
	"context"
	"fmt"
	"strings"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type spec struct{ table, kind, fields, order string }

var (
	patientSpec      = spec{"patient", "patients", `'patients/'||x.id name,x.full_name,x.birth_date,x.phone,x.identity_ref,x.version::text etag`, "x.full_name,x.id"}
	encounterSpec    = spec{"encounter", "encounters", `'encounters/'||x.id name,'appointments/'||x.appointment_id appointment,(SELECT 'patients/'||a.patient_id FROM appointment a WHERE a.id=x.appointment_id) patient,'staff/'||x.responsible_doctor_id responsible_doctor,x.opened_at,x.closed_at,x.version::text etag`, "x.opened_at,x.id"}
	recordSpec       = spec{"record_version", "records", `'records/'||x.id name,'encounters/'||x.encounter_id encounter,x.version,'staff/'||x.author_id author,x.created_at,x.complaints,x.history,x.examination,x.diagnosis,x.recommendations,x.correction_reason`, "x.encounter_id,x.version"}
	prescriptionSpec = spec{"prescription", "prescriptions", `'prescriptions/'||x.id name,'encounters/'||x.encounter_id encounter,'staff/'||x.author_id author,x.created_at,x.text,x.cancelled_at,x.cancel_reason,x.version::text etag`, "x.created_at,x.id"}
	referralSpec     = spec{"referral", "referrals", `'referrals/'||x.id name,'encounters/'||x.encounter_id encounter,'staff/'||x.responsible_doctor_id responsible_doctor,'staff/'||x.author_id author,x.created_at,x.study,x.cancelled_at,x.cancel_reason,x.version::text etag`, "x.created_at,x.id"}
	resultSpec       = spec{"result_version", "results", `'results/'||x.id name,'referrals/'||x.referral_id referral,x.version,'staff/'||x.author_id author,x.entered_at,x.performed_at,x.source,x.result_text,x.correction_reason`, "x.referral_id,x.version"}
	reviewSpec       = spec{"result_review", "reviews", `'reviews/'||x.result_id||'~'||x.version name,'results/'||x.result_id result,x.version,'staff/'||x.doctor_id doctor,x.reviewed_at,x.conclusion,x.correction_reason`, "x.result_id,x.version"}
	auditSpec        = spec{"audit_entry", "auditEntries", `'auditEntries/'||x.id name,'staff/'||x.actor_id actor,x.event_at,x.action,x.entity_type,x.entity_id,x.outcome,'staff/'||x.old_doctor_id old_doctor,'staff/'||x.new_doctor_id new_doctor,x.reason`, "x.event_at DESC,x.id DESC"}
	transferSpec     = spec{`(SELECT 'encounters/'||e.id name,e.responsible_doctor_id,e.version FROM encounter e WHERE e.closed_at IS NULL UNION ALL SELECT 'referrals/'||r.id,r.responsible_doctor_id,r.version FROM referral r WHERE r.cancelled_at IS NULL)`, "transferItems", `x.name,'staff/'||x.responsible_doctor_id responsible_doctor,(SELECT specialty FROM staff WHERE id=x.responsible_doctor_id) specialty,x.version::text etag`, "x.name"}
)

type filter struct {
	where []string
	args  []any
}

func (f *filter) arg(v any) string {
	f.args = append(f.args, v)
	return fmt.Sprintf("$%d", len(f.args))
}

func (f *filter) add(q string) { f.where = append(f.where, q) }

func (f *filter) sql() string {
	if len(f.where) == 0 {
		return ""
	}
	return " WHERE " + strings.Join(f.where, " AND ")
}

func selection(sp spec, f filter) string {
	return "SELECT row_to_json(o) FROM (SELECT " + sp.fields + " FROM " + sp.table + " x" + f.sql() + " ORDER BY " + sp.order + ") o"
}

func projectSQL(sp spec, sub, order string) string {
	return "SELECT row_to_json(o) FROM (SELECT " + sp.fields + " FROM (" + sub + ") x ORDER BY " + order + ") o"
}

func decodeOne[M proto.Message](ctx context.Context, u *operation, query string, args []any, m M) (M, error) {
	var b []byte
	e := u.db.QueryRow(ctx, query, args...).Scan(&b)
	if e == nil {
		e = protojson.Unmarshal(b, m)
	}
	return m, e
}

func one[M proto.Message](ctx context.Context, u *operation, sp spec, uid string, m M) (M, error) {
	return decodeOne(ctx, u, selection(sp, filter{[]string{"x.id=$1"}, []any{uid}}), []any{uid}, m)
}

func collect[M proto.Message](ctx context.Context, u *operation, query string, args []any, mk func() M) ([]M, error) {
	rows, e := u.db.Query(ctx, query, args...)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	var out []M
	for rows.Next() {
		var b []byte
		if e = rows.Scan(&b); e != nil {
			return nil, e
		}
		m := mk()
		if e = protojson.Unmarshal(b, m); e != nil {
			return nil, e
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
