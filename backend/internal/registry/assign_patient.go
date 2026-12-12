package registry

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
)

func (s *Service) AssignAppointmentPatient(ctx context.Context, token string, r *pb.AssignAppointmentPatientRequest) (*pb.Appointment, error) {
	return run(ctx, s, token, "AssignAppointmentPatient", tx.Command, r, func(o *op, c context.Context, r *pb.AssignAppointmentPatientRequest) (*pb.Appointment, error) {
		if err := o.allow("registrar"); err != nil {
			return nil, err
		}
		uid, err := id(r.Name, "appointments")
		if err != nil {
			return nil, err
		}
		patient, err := id(r.Patient, "patients")
		if err != nil {
			return nil, err
		}
		if err := verifyTag(c, o, "appointment", uid, r.Etag); err != nil {
			return nil, err
		}
		if _, err := o.db.Exec(c, `SELECT id FROM patient WHERE id=$1 FOR UPDATE`, patient); err != nil {
			return nil, err
		}
		// The exclusion constraint also covers concurrent bookings against this chart.
		changed, err := o.db.Exec(c, `UPDATE appointment a SET patient_id=$2,version=version+1
			WHERE a.id=$1 AND a.status='BOOKED' AND a.patient_id IS NULL
			AND NOT EXISTS (SELECT FROM patient_account_link l WHERE l.status='active' AND
				((l.account_id=a.account_id AND l.patient_id<>$2) OR (l.patient_id=$2 AND l.account_id<>a.account_id)))`, uid, patient)
		if err != nil {
			return nil, err
		}
		if changed.RowsAffected() == 0 {
			return nil, state("Проверьте статус записи, карту пациента и действующие связи с кабинетом")
		}
		return appointmentSaved(c, o, uid)
	})
}
