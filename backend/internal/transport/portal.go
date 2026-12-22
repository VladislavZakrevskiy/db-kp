package transport

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"google.golang.org/protobuf/types/known/emptypb"
)

func (s *server) RegisterAccount(ctx context.Context, r *pb.RegisterAccountRequest) (*pb.PortalSession, error) {
	return response(s.app.IAM.RegisterAccount(ctx, bearer(ctx), r))
}

func (s *server) LoginAccount(ctx context.Context, r *pb.LoginRequest) (*pb.PortalSession, error) {
	return response(s.app.IAM.LoginAccount(ctx, bearer(ctx), r))
}

func (s *server) RecoverAccount(ctx context.Context, r *pb.RecoverAccountRequest) (*pb.PortalSession, error) {
	return response(s.app.IAM.RecoverAccount(ctx, bearer(ctx), r))
}

func (s *server) LogoutAccount(ctx context.Context, r *pb.LogoutAccountRequest) (*emptypb.Empty, error) {
	return response(s.app.IAM.LogoutAccount(ctx, bearer(ctx), r))
}

func (s *server) ChangeAccountPassword(ctx context.Context, r *pb.ChangeAccountPasswordRequest) (*pb.PortalSession, error) {
	return response(s.app.IAM.ChangeAccountPassword(ctx, bearer(ctx), r))
}

func (s *server) GetMyProfile(ctx context.Context, r *emptypb.Empty) (*pb.PortalProfile, error) {
	return response(s.app.IAM.GetMyProfile(ctx, bearer(ctx), r))
}

func (s *server) UpdateMyProfile(ctx context.Context, r *pb.UpdateMyProfileRequest) (*pb.PortalProfile, error) {
	return response(s.app.IAM.UpdateMyProfile(ctx, bearer(ctx), r))
}

func (s *server) BeginChartLink(ctx context.Context, r *emptypb.Empty) (*pb.LinkTicket, error) {
	return response(s.app.IAM.BeginChartLink(ctx, bearer(ctx), r))
}

func (s *server) ConfirmChartLink(ctx context.Context, r *pb.ConfirmChartLinkRequest) (*pb.PortalProfile, error) {
	return response(s.app.IAM.ConfirmChartLink(ctx, bearer(ctx), r))
}

func (s *server) AssignAppointmentPatient(ctx context.Context, r *pb.AssignAppointmentPatientRequest) (*pb.Appointment, error) {
	return response(s.app.Registry.AssignAppointmentPatient(ctx, bearer(ctx), r))
}

func (s *server) GetChartLink(ctx context.Context, r *pb.GetChartLinkRequest) (*pb.ChartLink, error) {
	return response(s.app.IAM.GetChartLink(ctx, bearer(ctx), r))
}

func (s *server) IssuePortalCode(ctx context.Context, r *pb.IssuePortalCodeRequest) (*pb.PortalCode, error) {
	return response(s.app.IAM.IssuePortalCode(ctx, bearer(ctx), r))
}

func (s *server) RevokeChartLink(ctx context.Context, r *pb.RevokeChartLinkRequest) (*emptypb.Empty, error) {
	return response(s.app.IAM.RevokeChartLink(ctx, bearer(ctx), r))
}

func (s *server) BookMyAppointment(ctx context.Context, r *pb.BookMyAppointmentRequest) (*pb.MyAppointment, error) {
	return response(s.app.BookMyAppointment(ctx, bearer(ctx), r))
}

func (s *server) RescheduleMyAppointment(ctx context.Context, r *pb.RescheduleMyAppointmentRequest) (*pb.MyAppointment, error) {
	return response(s.app.RescheduleMyAppointment(ctx, bearer(ctx), r))
}

func (s *server) CancelMyAppointment(ctx context.Context, r *pb.CancelAppointmentRequest) (*pb.MyAppointment, error) {
	return response(s.app.CancelMyAppointment(ctx, bearer(ctx), r))
}

func (s *server) ListMyAppointments(ctx context.Context, r *pb.ListMyAppointmentsRequest) (*pb.ListMyAppointmentsResponse, error) {
	return response(s.app.ListMyAppointments(ctx, bearer(ctx), r))
}

func (s *server) GetMyAppointment(ctx context.Context, r *pb.GetAppointmentRequest) (*pb.MyAppointment, error) {
	return response(s.app.GetMyAppointment(ctx, bearer(ctx), r))
}
