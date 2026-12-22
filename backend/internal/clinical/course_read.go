package clinical

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/clinical/sql"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/jackc/pgx/v5"
)

const issuedCourse = "pub.id IS NOT NULL AND e.closed_at IS NOT NULL AND c.status IN ('ACTIVE','STOPPED')"

func readCourses(ctx context.Context, db pgx.Tx, f filter) (*pb.ListCoursesResponse, error) {
	items, err := dbread.Collect(ctx, db, sql.Courses+f.sql()+" ORDER BY c.created_at DESC,c.id", f.args, func() *pb.Course { return new(pb.Course) })
	if err != nil {
		return nil, err
	}
	return &pb.ListCoursesResponse{Items: items}, nil
}

// PortalCourses receives the chart authorized for medical access by the caller
// in this transaction, including when acting under representation.
func PortalCourses(ctx context.Context, db pgx.Tx, patientID, name string) (*pb.ListCoursesResponse, error) {
	if patientID == "" {
		return &pb.ListCoursesResponse{}, nil
	}
	f := filter{args: []any{false}}
	f.add(issuedCourse)
	f.add("c.patient_id=" + f.arg(patientID))
	if name != "" {
		uid, err := id(name, "courses")
		if err != nil {
			return nil, err
		}
		f.add("c.id=" + f.arg(uid))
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
	f := filter{args: []any{u.role == "registrar"}}
	if r.Patient != "" {
		patient, err := id(r.Patient, "patients")
		if err != nil {
			return nil, err
		}
		f.add("c.patient_id=" + f.arg(patient))
	}
	if r.Encounter != "" {
		enc, err := id(r.Encounter, "encounters")
		if err != nil {
			return nil, err
		}
		f.add("c.encounter_id=" + f.arg(enc))
	}
	if u.role == "registrar" {
		f.add(issuedCourse)
	} else {
		actor := f.arg(u.actor)
		f.add("(e.responsible_doctor_id=" + actor + " OR " + chartRight("c.patient_id", actor) + ")")
	}
	return readCourses(ctx, u.db, f)
}

func (u *operation) loadCourse(ctx context.Context, uid string, out *pb.Course) error {
	_, err := decodeOne(ctx, u, sql.Courses+" WHERE c.id=$2", []any{false, uid}, out)
	return err
}
