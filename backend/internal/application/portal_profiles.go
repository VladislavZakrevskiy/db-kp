package application

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/clinical"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/iam"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/registry"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/emptypb"
)

// A supplied profile must never fall back to the signed-in adult. Authorize
// before looking up an object, request receipt, or clinical publication.
func resolveProfile(ctx context.Context, db pgx.Tx, target *registry.Recipient, profile, action string, lock bool) error {
	// A foreign or unknown profile must not be attributed to the adult's own chart.
	*target = registry.Recipient{Account: target.Account}
	access, err := iam.ResolveProfile(ctx, db, target.Account, profile, lock)
	if access != nil {
		target.Patient, target.Representation = access.Patient, access.Representation
	}
	if err != nil {
		return err
	}
	var allowed bool
	switch action {
	case "BookProfileAppointment":
		allowed = access.Book
	case "CancelProfileAppointment", "RescheduleProfileAppointment", "GetProfileMoveAvailability":
		allowed = access.Manage
	case "ListProfileCourses", "GetProfileCourse":
		allowed = access.Medical
	case "ListProfileAppointments", "GetProfileAppointment":
		allowed = access.Book || access.Manage || access.Medical
	}
	if !allowed {
		return denied()
	}
	target.Version, target.Medical = access.Version, access.Medical
	target.MedicalOnly = !access.Book && !access.Manage
	return nil
}

func (s *Service) ListProfileAppointments(ctx context.Context, token string, r *pb.ListProfileAppointmentsRequest) (*pb.ListMyAppointmentsResponse, error) {
	return s.visitPage(ctx, token, &r.Profile, nil, &pb.ListMyAppointmentsRequest{PageSize: r.PageSize, PageToken: r.PageToken})
}

func (s *Service) GetProfileAppointment(ctx context.Context, token string, r *pb.GetProfileAppointmentRequest) (*pb.MyAppointment, error) {
	page, err := s.visitPage(ctx, token, &r.Profile, &pb.GetAppointmentRequest{Name: r.Name}, nil)
	if err != nil {
		return nil, err
	}
	return page.Items[0], nil
}

func (s *Service) BookProfileAppointment(ctx context.Context, token string, r *pb.BookProfileAppointmentRequest) (*pb.MyAppointment, error) {
	if r.GetBooking().GetOption().GetCode() == "" {
		return nil, invalid("Для записи ребёнка выберите услугу")
	}
	return mutateVisit(ctx, s, token, "BookProfileAppointment", &r.Profile, r.Booking, registry.BookMyAppointment)
}

func (s *Service) RescheduleProfileAppointment(ctx context.Context, token string, r *pb.RescheduleProfileAppointmentRequest) (*pb.MyAppointment, error) {
	move := &pb.RescheduleMyAppointmentRequest{Name: r.Name, Etag: r.Etag, StartsAt: r.StartsAt, RequestId: r.RequestId}
	return mutateVisit(ctx, s, token, "RescheduleProfileAppointment", &r.Profile, move, registry.RescheduleMyAppointment)
}

func (s *Service) CancelProfileAppointment(ctx context.Context, token string, r *pb.CancelProfileAppointmentRequest) (*pb.MyAppointment, error) {
	cancel := &pb.CancelAppointmentRequest{Name: r.Name, Etag: r.Etag, Reason: r.Reason, RequestId: r.RequestId}
	return mutateVisit(ctx, s, token, "CancelProfileAppointment", &r.Profile, cancel, registry.CancelMyAppointment)
}

func (s *Service) portalCourses(ctx context.Context, token, action string, profile *string, name string) (*pb.ListCoursesResponse, error) {
	var page *pb.ListCoursesResponse
	err := s.withPortal(ctx, token, action, profile, tx.Snapshot, func(db pgx.Tx, scope registry.Recipient) error {
		if !scope.Medical {
			return denied()
		}
		var err error
		page, err = clinical.PortalCourses(ctx, db, scope.Patient, name)
		if err != nil {
			return err
		}
		if name != "" && len(page.Items) == 0 {
			return denied()
		}
		_, err = db.Exec(ctx, `INSERT INTO audit_entry(actor_account_id,action,entity_type,entity_id,outcome,representation_id,recipient_id)
			VALUES($1,$2,'patient',$3,'SUCCESS',NULLIF($4,'')::uuid,$3)`, scope.Account, action, scope.Patient, scope.Representation)
		return err
	})
	if err != nil {
		return nil, err
	}
	return page, nil
}

func (s *Service) ListMyCourses(ctx context.Context, token string, _ *emptypb.Empty) (*pb.ListCoursesResponse, error) {
	return s.portalCourses(ctx, token, "ListMyCourses", nil, "")
}

func (s *Service) ListProfileCourses(ctx context.Context, token string, r *pb.ListProfileCoursesRequest) (*pb.ListCoursesResponse, error) {
	return s.portalCourses(ctx, token, "ListProfileCourses", &r.Profile, "")
}

func (s *Service) course(ctx context.Context, token, action string, profile *string, name string) (*pb.Course, error) {
	if name == "" {
		return nil, invalid("Укажите курс")
	}
	page, err := s.portalCourses(ctx, token, action, profile, name)
	if err != nil {
		return nil, err
	}
	return page.Items[0], nil
}

func (s *Service) GetMyCourse(ctx context.Context, token string, r *pb.GetCourseRequest) (*pb.Course, error) {
	return s.course(ctx, token, "GetMyCourse", nil, r.Name)
}

func (s *Service) GetProfileCourse(ctx context.Context, token string, r *pb.GetProfileCourseRequest) (*pb.Course, error) {
	return s.course(ctx, token, "GetProfileCourse", &r.Profile, r.Name)
}
