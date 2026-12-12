package main

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"google.golang.org/protobuf/types/known/emptypb"
)

func (s *server) ListServices(ctx context.Context, r *pb.ListServicesRequest) (*pb.ListServicesResponse, error) {
	return response(s.app.ListServices(ctx, bearer(ctx), r))
}

func (s *server) PublishService(ctx context.Context, r *pb.PublishServiceRequest) (*pb.ServiceTerms, error) {
	return response(s.app.PublishService(ctx, bearer(ctx), r))
}

func (s *server) DisableService(ctx context.Context, r *pb.DisableServiceRequest) (*pb.MedicalService, error) {
	return response(s.app.DisableService(ctx, bearer(ctx), r))
}

func (s *server) SetDoctorService(ctx context.Context, r *pb.SetDoctorServiceRequest) (*pb.DoctorService, error) {
	return response(s.app.SetDoctorService(ctx, bearer(ctx), r))
}

func (s *server) ListDoctorServices(ctx context.Context, r *pb.ListDoctorServicesRequest) (*pb.ListDoctorServicesResponse, error) {
	return response(s.app.ListDoctorServices(ctx, bearer(ctx), r))
}

func (s *server) GetServiceAvailability(ctx context.Context, r *pb.GetServiceAvailabilityRequest) (*pb.ServiceAvailability, error) {
	return response(s.app.GetServiceAvailability(ctx, bearer(ctx), r))
}

func (s *server) PrescribeCourse(ctx context.Context, r *pb.PrescribeCourseRequest) (*pb.Course, error) {
	return response(s.app.PrescribeCourse(ctx, bearer(ctx), r))
}

func (s *server) ListCourses(ctx context.Context, r *pb.ListCoursesRequest) (*pb.ListCoursesResponse, error) {
	return response(s.app.ListCourses(ctx, bearer(ctx), r))
}

func (s *server) StopCourse(ctx context.Context, r *pb.StopCourseRequest) (*pb.Course, error) {
	return response(s.app.StopCourse(ctx, bearer(ctx), r))
}

func (s *server) ReopenStep(ctx context.Context, r *pb.ReopenStepRequest) (*pb.Course, error) {
	return response(s.app.ReopenStep(ctx, bearer(ctx), r))
}

func (s *server) RecordPerformance(ctx context.Context, r *pb.RecordPerformanceRequest) (*pb.Performance, error) {
	return response(s.app.RecordPerformance(ctx, bearer(ctx), r))
}

func (s *server) CorrectPerformance(ctx context.Context, r *pb.CorrectPerformanceRequest) (*pb.Performance, error) {
	return response(s.app.CorrectPerformance(ctx, bearer(ctx), r))
}

func (s *server) GetPerformance(ctx context.Context, r *pb.GetPerformanceRequest) (*pb.Performance, error) {
	return response(s.app.GetPerformance(ctx, bearer(ctx), r))
}

func (s *server) CreateMinorPatient(ctx context.Context, r *pb.MinorPatientRequest) (*pb.Patient, error) {
	return response(s.app.CreateMinorPatient(ctx, bearer(ctx), r))
}

func (s *server) UpdateMinorPatient(ctx context.Context, r *pb.MinorPatientRequest) (*pb.Patient, error) {
	return response(s.app.UpdateMinorPatient(ctx, bearer(ctx), r))
}

func (s *server) BeginRepresentation(ctx context.Context, r *emptypb.Empty) (*pb.LinkTicket, error) {
	return response(s.app.BeginRepresentation(ctx, bearer(ctx), r))
}

func (s *server) GrantRepresentation(ctx context.Context, r *pb.GrantRepresentationRequest) (*pb.Representation, error) {
	return response(s.app.GrantRepresentation(ctx, bearer(ctx), r))
}

func (s *server) ChangeRepresentation(ctx context.Context, r *pb.ChangeRepresentationRequest) (*pb.Representation, error) {
	return response(s.app.ChangeRepresentation(ctx, bearer(ctx), r))
}

func (s *server) ListRepresentations(ctx context.Context, r *pb.ListRepresentationsRequest) (*pb.ListRepresentationsResponse, error) {
	return response(s.app.ListRepresentations(ctx, bearer(ctx), r))
}

func (s *server) ListMyProfiles(ctx context.Context, r *emptypb.Empty) (*pb.ListMyProfilesResponse, error) {
	return response(s.app.ListMyProfiles(ctx, bearer(ctx), r))
}

func (s *server) ListProfileAppointments(ctx context.Context, r *pb.ListProfileAppointmentsRequest) (*pb.ListMyAppointmentsResponse, error) {
	return response(s.app.ListProfileAppointments(ctx, bearer(ctx), r))
}

func (s *server) GetProfileAppointment(ctx context.Context, r *pb.GetProfileAppointmentRequest) (*pb.MyAppointment, error) {
	return response(s.app.GetProfileAppointment(ctx, bearer(ctx), r))
}

func (s *server) BookProfileAppointment(ctx context.Context, r *pb.BookProfileAppointmentRequest) (*pb.MyAppointment, error) {
	return response(s.app.BookProfileAppointment(ctx, bearer(ctx), r))
}

func (s *server) RescheduleProfileAppointment(ctx context.Context, r *pb.RescheduleProfileAppointmentRequest) (*pb.MyAppointment, error) {
	return response(s.app.RescheduleProfileAppointment(ctx, bearer(ctx), r))
}

func (s *server) CancelProfileAppointment(ctx context.Context, r *pb.CancelProfileAppointmentRequest) (*pb.MyAppointment, error) {
	return response(s.app.CancelProfileAppointment(ctx, bearer(ctx), r))
}

func (s *server) ListMyCourses(ctx context.Context, r *emptypb.Empty) (*pb.ListCoursesResponse, error) {
	return response(s.app.ListMyCourses(ctx, bearer(ctx), r))
}

func (s *server) GetMyCourse(ctx context.Context, r *pb.GetCourseRequest) (*pb.Course, error) {
	return response(s.app.GetMyCourse(ctx, bearer(ctx), r))
}

func (s *server) ListProfileCourses(ctx context.Context, r *pb.ListProfileCoursesRequest) (*pb.ListCoursesResponse, error) {
	return response(s.app.ListProfileCourses(ctx, bearer(ctx), r))
}

func (s *server) GetProfileCourse(ctx context.Context, r *pb.GetProfileCourseRequest) (*pb.Course, error) {
	return response(s.app.GetProfileCourse(ctx, bearer(ctx), r))
}
