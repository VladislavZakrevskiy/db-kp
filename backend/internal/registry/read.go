package registry

import (
	"context"
	"errors"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/proto"
)

const bookedServiceSQL = `x.service || coalesce((
 SELECT jsonb_build_object('step','steps/'||s.id,'course','courses/'||s.course_id,'ordinal',s.ordinal)
 FROM appointment visit JOIN procedure_step s ON s.id=visit.procedure_step_id WHERE visit.id=x.id
), '{}'::jsonb)`

var (
	patientSpec = dbread.Spec{
		Table: "patient", Kind: "patients",
		Fields: `'patients/'||x.id name,x.full_name,x.birth_date,x.phone,x.identity_ref,x.version::text etag`,
		Order:  "x.full_name,x.id",
	}
	scheduleSpec = dbread.Spec{
		Table: "schedule", Kind: "schedules",
		Fields: `'schedules/'||x.id name,'staff/'||x.doctor_id doctor,x.starts_at,x.ends_at,x.version::text etag`,
		Order:  "x.starts_at,x.id",
	}
	appointmentSpec = dbread.Spec{
		Table: "v_appointment_register", Kind: "appointments",
		Fields: `'appointments/'||x.id name,'patients/'||x.patient_id patient,'staff/'||x.doctor_id doctor,'schedules/'||x.schedule_id schedule,x.starts_at,x.ends_at,x.status,x.version::text etag,x.cancel_reason,x.patient_name patient_full_name,x.doctor_name doctor_full_name,` + bookedServiceSQL + ` service`,
		Order:  "x.starts_at,x.id",
	}
)

func staffAppointment(o *op) dbread.Spec {
	sp := appointmentSpec
	if o.role == "registrar" {
		sp.Fields += ",x.contact_phone,x.contact_birth_date"
	}
	return sp
}

func get[M proto.Message](ctx context.Context, o *op, sp dbread.Spec, name string, m M) (M, error) {
	f := dbread.Filter{}
	if e := scope(ctx, o, sp, &f); e != nil {
		return m, e
	}

	uid, e := id(name, sp.Kind)
	if e != nil {
		return m, e
	}
	f.Add("x.id=" + f.Arg(uid))
	out, e := dbread.DecodeOne(ctx, o.db, sp.Select(f), f.Args, m)
	if errors.Is(e, pgx.ErrNoRows) && o.role == "doctor" {
		return m, denied()
	}
	return out, e
}
