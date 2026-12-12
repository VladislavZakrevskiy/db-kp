package registry

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
)

func (s *Service) GetMoveAvailability(ctx context.Context, token string, r *pb.GetMoveAvailabilityRequest) (*pb.ServiceAvailability, error) {
	return run(ctx, s, token, "GetMoveAvailability", tx.Snapshot, r, func(o *op, ctx context.Context, r *pb.GetMoveAvailabilityRequest) (*pb.ServiceAvailability, error) {
		if err := o.allow("registrar"); err != nil {
			return nil, err
		}
		return moveAvailability(ctx, o.db, nil, r.Name, r.Date)
	})
}

// MoveAvailability uses the account and authority resolved in the caller's transaction.
func MoveAvailability(ctx context.Context, db pgx.Tx, recipient Recipient, name, date string) (*pb.ServiceAvailability, error) {
	if err := recipient.validate(ctx, db, "MANAGE"); err != nil {
		return nil, err
	}
	return moveAvailability(ctx, db, &recipient, name, date)
}

// A nil scope is reserved for the registrar. Neither the service nor the doctor
// can be selected independently of the authorized booking.
func moveAvailability(ctx context.Context, db pgx.Tx, scope *Recipient, name, date string) (*pb.ServiceAvailability, error) {
	uid, err := VisitID(name)
	if err != nil {
		return nil, err
	}
	day, err := catalogDate(date, scope != nil)
	if err != nil {
		return nil, err
	}
	var owner any
	var patient string
	if scope != nil {
		owner, patient = scope.owner(), scope.Patient
	}
	terms := &pb.ServiceTerms{Service: new(pb.MedicalService), Price: new(pb.ServicePrice)}
	var key string
	var eligible, ownNonCourse bool
	err = db.QueryRow(ctx, `WITH visit AS (
 SELECT x.*, CASE WHEN x.patient_id IS NULL THEN a.birth_date ELSE p.birth_date END AS birth,
        $4::date AS day
 FROM appointment x LEFT JOIN patient p ON p.id=x.patient_id LEFT JOIN portal_account a ON a.id=x.account_id
 WHERE x.id=$3 AND ($5 OR `+visitScopeSQL+`))
 SELECT d.public_key,coalesce(v.service_code,''),coalesce(v.service_name,''),coalesce(v.service_version,''),
        coalesce(v.price_kopecks,0),coalesce(v.currency,''),coalesce(v.duration_minutes,0),
        v.account_id IS NOT NULL AND v.account_id IS NOT DISTINCT FROM $1 AND v.procedure_step_id IS NULL,
        coalesce(v.status='BOOKED' AND ($5 OR v.starts_at>statement_timestamp()) AND m.active AND d.active AND d.role='doctor'
          AND v.birth+make_interval(years=>m.min_age)<=v.day
          AND (m.max_age=0 OR v.birth+make_interval(years=>m.max_age+1)>v.day)
          AND CASE WHEN v.procedure_step_id IS NULL THEN NOT m.requires_referral ELSE
            c.patient_id=v.patient_id AND c.service_id=v.service_id AND c.status='ACTIVE' AND s.status='AVAILABLE'
            AND v.step_reopened_at IS NULL AND NOT EXISTS (SELECT FROM service_performance WHERE procedure_step_id=s.id)
            AND NOT EXISTS (SELECT FROM appointment other WHERE other.procedure_step_id=s.id AND other.id<>v.id
                            AND other.status<>'CANCELLED' AND other.step_reopened_at IS NULL) END,false)
 FROM visit v JOIN staff d ON d.id=v.doctor_id LEFT JOIN medical_service m ON m.id=v.service_id
 LEFT JOIN procedure_step s ON s.id=v.procedure_step_id LEFT JOIN procedure_course c ON c.id=s.course_id`,
		owner, patient, uid, day, scope == nil).Scan(&key, &terms.Service.Code, &terms.Service.DisplayName, &terms.Version,
		&terms.Price.PriceKopecks, &terms.Price.Currency, &terms.Price.DurationMinutes, &ownNonCourse, &eligible)
	if err != nil {
		return nil, err
	}
	if !eligible {
		return nil, state("Перенос записи на эту дату недоступен")
	}
	out, err := catalogSlots(ctx, db, day, terms, key, uid)
	if err != nil {
		return nil, err
	}
	// Match the organizational projection of MyAppointments: management alone
	// does not disclose the service or course selected by another person.
	if scope != nil && !scope.Medical && !ownNonCourse {
		terms.Service = nil
		terms.Version = ""
	}
	return out, nil
}
