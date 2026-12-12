package registry

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type spec struct{ table, kind, fields, order string }

// The register snapshot predates procedure_step. Resolve only the step of
// the selected appointment, never a later rebooking of the same procedure.
const bookedServiceSQL = `x.service || coalesce((
 SELECT jsonb_build_object('step','steps/'||s.id,'course','courses/'||s.course_id,'ordinal',s.ordinal)
 FROM appointment visit JOIN procedure_step s ON s.id=visit.procedure_step_id WHERE visit.id=x.id
), '{}'::jsonb)`

var (
	patientSpec     = spec{"patient", "patients", `'patients/'||x.id name,x.full_name,x.birth_date,x.phone,x.identity_ref,x.version::text etag`, "x.full_name,x.id"}
	scheduleSpec    = spec{"schedule", "schedules", `'schedules/'||x.id name,'staff/'||x.doctor_id doctor,x.starts_at,x.ends_at,x.version::text etag`, "x.starts_at,x.id"}
	appointmentSpec = spec{"v_appointment_register", "appointments", `'appointments/'||x.id name,'patients/'||x.patient_id patient,'staff/'||x.doctor_id doctor,'schedules/'||x.schedule_id schedule,x.starts_at,x.ends_at,x.status,x.version::text etag,x.cancel_reason,x.patient_name patient_full_name,x.doctor_name doctor_full_name,` + bookedServiceSQL + ` service`, "x.starts_at,x.id"}
)

func staffAppointment(o *op) spec {
	sp := appointmentSpec
	if o.role == "registrar" {
		sp.fields += ",x.contact_phone,x.contact_birth_date"
	}
	return sp
}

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

func decodeOne[M proto.Message](ctx context.Context, db pgx.Tx, query string, args []any, m M) (M, error) {
	var b []byte
	e := db.QueryRow(ctx, query, args...).Scan(&b)
	if e == nil {
		e = protojson.Unmarshal(b, m)
	}
	return m, e
}

func one[M proto.Message](ctx context.Context, db pgx.Tx, sp spec, uid string, m M) (M, error) {
	f := filter{[]string{"x.id=$1"}, []any{uid}}
	return decodeOne(ctx, db, selection(sp, f), f.args, m)
}

func collect[M proto.Message](ctx context.Context, db pgx.Tx, query string, args []any, mk func() M) ([]M, error) {
	rows, e := db.Query(ctx, query, args...)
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

func get[M proto.Message](ctx context.Context, o *op, sp spec, name string, m M) (M, error) {
	f := filter{}
	if e := scope(ctx, o, sp, &f); e != nil {
		return m, e
	}

	uid, e := id(name, sp.kind)
	if e != nil {
		return m, e
	}
	f.add("x.id=" + f.arg(uid))
	out, e := decodeOne(ctx, o.db, selection(sp, f), f.args, m)
	if errors.Is(e, pgx.ErrNoRows) && o.role == "doctor" {
		return m, denied()
	}
	return out, e
}
