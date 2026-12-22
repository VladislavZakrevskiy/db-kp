package application

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"google.golang.org/protobuf/types/known/emptypb"
)

func (s *Service) UpdateStaff(ctx context.Context, token string, r *pb.UpdateStaffRequest) (*pb.Staff, error) {
	out, err := s.IAM.UpdateStaff(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) CreateSchedule(ctx context.Context, token string, r *pb.CreateScheduleRequest) (*pb.Schedule, error) {
	out, err := s.Registry.CreateSchedule(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) UpdateSchedule(ctx context.Context, token string, r *pb.UpdateScheduleRequest) (*pb.Schedule, error) {
	out, err := s.Registry.UpdateSchedule(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) DeleteSchedule(ctx context.Context, token string, r *pb.DeleteScheduleRequest) (*emptypb.Empty, error) {
	out, err := s.Registry.DeleteSchedule(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) CreateAppointment(ctx context.Context, token string, r *pb.CreateAppointmentRequest) (*pb.Appointment, error) {
	out, err := s.Registry.CreateAppointment(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) RescheduleAppointment(ctx context.Context, token string, r *pb.RescheduleAppointmentRequest) (*pb.Appointment, error) {
	out, err := s.Registry.RescheduleAppointment(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) CancelAppointment(ctx context.Context, token string, r *pb.CancelAppointmentRequest) (*pb.Appointment, error) {
	out, err := s.Registry.CancelAppointment(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) PublishService(ctx context.Context, token string, r *pb.PublishServiceRequest) (*pb.ServiceTerms, error) {
	out, err := s.Registry.PublishService(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) DisableService(ctx context.Context, token string, r *pb.DisableServiceRequest) (*pb.MedicalService, error) {
	out, err := s.Registry.DisableService(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) SetDoctorService(ctx context.Context, token string, r *pb.SetDoctorServiceRequest) (*pb.DoctorService, error) {
	out, err := s.Registry.SetDoctorService(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) StopCourse(ctx context.Context, token string, r *pb.StopCourseRequest) (*pb.Course, error) {
	out, err := s.Clinical.StopCourse(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}
