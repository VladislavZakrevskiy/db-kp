package clinical

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/clinical/sql"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/jackc/pgx/v5"
)

const issuedCourse = "pub.id IS NOT NULL AND e.closed_at IS NOT NULL AND c.status IN ('ACTIVE','STOPPED')"

func readCourses(ctx context.Context, db pgx.Tx, f dbread.Filter) (*pb.ListCoursesResponse, error) {
	items, err := dbread.Collect(ctx, db, sql.Courses+f.SQL()+" ORDER BY c.created_at DESC,c.id", f.Args, func() *pb.Course { return new(pb.Course) })
	if err != nil {
		return nil, err
	}
	return &pb.ListCoursesResponse{Items: items}, nil
}

func PortalCourses(ctx context.Context, db pgx.Tx, patientID, name string) (*pb.ListCoursesResponse, error) {
	if patientID == "" {
		return &pb.ListCoursesResponse{}, nil
	}
	f := dbread.Filter{Args: []any{false}}
	f.Add(issuedCourse)
	f.Add("c.patient_id=" + f.Arg(patientID))
	if name != "" {
		uid, err := id(name, "courses")
		if err != nil {
			return nil, err
		}
		f.Add("c.id=" + f.Arg(uid))
	}
	return readCourses(ctx, db, f)
}

func (u *operation) listCourses(ctx context.Context, r *pb.ListCoursesRequest) (*pb.ListCoursesResponse, error) {
	if err := u.allow("doctor", "registrar"); err != nil {
		return nil, err
	}
	if r.Patient == "" && r.Encounter == "" {
		return nil, invalid("Укажите карту или приём")
	}
	f := dbread.Filter{Args: []any{u.role == "registrar"}}
	if r.Patient != "" {
		patient, err := id(r.Patient, "patients")
		if err != nil {
			return nil, err
		}
		f.Add("c.patient_id=" + f.Arg(patient))
	}
	if r.Encounter != "" {
		enc, err := id(r.Encounter, "encounters")
		if err != nil {
			return nil, err
		}
		f.Add("c.encounter_id=" + f.Arg(enc))
	}
	if u.role == "registrar" {
		f.Add(issuedCourse)
	} else {
		actor := f.Arg(u.actor)
		f.Add("(e.responsible_doctor_id=" + actor + " OR " + chartRight("c.patient_id", actor) + ")")
	}
	return readCourses(ctx, u.db, f)
}

func (u *operation) loadCourse(ctx context.Context, uid string, out *pb.Course) error {
	_, err := dbread.DecodeOne(ctx, u.db, sql.Courses+" WHERE c.id=$2", []any{false, uid}, out)
	return err
}
