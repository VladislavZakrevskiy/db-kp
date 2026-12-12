package application

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"google.golang.org/protobuf/types/known/emptypb"
)

func (s *Service) ListServices(ctx context.Context, token string, r *pb.ListServicesRequest) (*pb.ListServicesResponse, error) {
	return s.registry().ListServices(ctx, token, r)
}

func (s *Service) PublishService(ctx context.Context, token string, r *pb.PublishServiceRequest) (*pb.ServiceTerms, error) {
	out, err := s.registry().PublishService(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) DisableService(ctx context.Context, token string, r *pb.DisableServiceRequest) (*pb.MedicalService, error) {
	out, err := s.registry().DisableService(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) SetDoctorService(ctx context.Context, token string, r *pb.SetDoctorServiceRequest) (*pb.DoctorService, error) {
	out, err := s.registry().SetDoctorService(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) ListDoctorServices(ctx context.Context, token string, r *pb.ListDoctorServicesRequest) (*pb.ListDoctorServicesResponse, error) {
	return s.registry().ListDoctorServices(ctx, token, r)
}

func (s *Service) GetServiceAvailability(ctx context.Context, token string, r *pb.GetServiceAvailabilityRequest) (*pb.ServiceAvailability, error) {
	return s.registry().GetServiceAvailability(ctx, token, r)
}

func (s *Service) PrescribeCourse(ctx context.Context, token string, r *pb.PrescribeCourseRequest) (*pb.Course, error) {
	return s.clinical().PrescribeCourse(ctx, token, r)
}

func (s *Service) ListCourses(ctx context.Context, token string, r *pb.ListCoursesRequest) (*pb.ListCoursesResponse, error) {
	return s.clinical().ListCourses(ctx, token, r)
}

func (s *Service) StopCourse(ctx context.Context, token string, r *pb.StopCourseRequest) (*pb.Course, error) {
	out, err := s.clinical().StopCourse(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) ReopenStep(ctx context.Context, token string, r *pb.ReopenStepRequest) (*pb.Course, error) {
	return s.clinical().ReopenStep(ctx, token, r)
}

func (s *Service) RecordPerformance(ctx context.Context, token string, r *pb.RecordPerformanceRequest) (*pb.Performance, error) {
	return s.clinical().RecordPerformance(ctx, token, r)
}

func (s *Service) CorrectPerformance(ctx context.Context, token string, r *pb.CorrectPerformanceRequest) (*pb.Performance, error) {
	return s.clinical().CorrectPerformance(ctx, token, r)
}

func (s *Service) GetPerformance(ctx context.Context, token string, r *pb.GetPerformanceRequest) (*pb.Performance, error) {
	return s.clinical().GetPerformance(ctx, token, r)
}

func (s *Service) CreateMinorPatient(ctx context.Context, token string, r *pb.MinorPatientRequest) (*pb.Patient, error) {
	return s.iam().CreateMinorPatient(ctx, token, r)
}

func (s *Service) UpdateMinorPatient(ctx context.Context, token string, r *pb.MinorPatientRequest) (*pb.Patient, error) {
	return s.iam().UpdateMinorPatient(ctx, token, r)
}

func (s *Service) BeginRepresentation(ctx context.Context, token string, r *emptypb.Empty) (*pb.LinkTicket, error) {
	return s.iam().BeginRepresentation(ctx, token, r)
}

func (s *Service) GrantRepresentation(ctx context.Context, token string, r *pb.GrantRepresentationRequest) (*pb.Representation, error) {
	return s.iam().GrantRepresentation(ctx, token, r)
}

func (s *Service) ChangeRepresentation(ctx context.Context, token string, r *pb.ChangeRepresentationRequest) (*pb.Representation, error) {
	return s.iam().ChangeRepresentation(ctx, token, r)
}

func (s *Service) ListRepresentations(ctx context.Context, token string, r *pb.ListRepresentationsRequest) (*pb.ListRepresentationsResponse, error) {
	return s.iam().ListRepresentations(ctx, token, r)
}

func (s *Service) ListMyProfiles(ctx context.Context, token string, r *emptypb.Empty) (*pb.ListMyProfilesResponse, error) {
	return s.iam().ListMyProfiles(ctx, token, r)
}
