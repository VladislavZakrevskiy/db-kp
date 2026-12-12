package application

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"google.golang.org/protobuf/types/known/emptypb"
)

func (s *Service) RegisterAccount(ctx context.Context, token string, r *pb.RegisterAccountRequest) (*pb.PortalSession, error) {
	return s.iam().RegisterAccount(ctx, token, r)
}

func (s *Service) LoginAccount(ctx context.Context, token string, r *pb.LoginRequest) (*pb.PortalSession, error) {
	return s.iam().LoginAccount(ctx, token, r)
}

func (s *Service) RecoverAccount(ctx context.Context, token string, r *pb.RecoverAccountRequest) (*pb.PortalSession, error) {
	return s.iam().RecoverAccount(ctx, token, r)
}

func (s *Service) LogoutAccount(ctx context.Context, token string, r *pb.LogoutAccountRequest) (*emptypb.Empty, error) {
	return s.iam().LogoutAccount(ctx, token, r)
}

func (s *Service) ChangeAccountPassword(ctx context.Context, token string, r *pb.ChangeAccountPasswordRequest) (*pb.PortalSession, error) {
	return s.iam().ChangeAccountPassword(ctx, token, r)
}

func (s *Service) GetMyProfile(ctx context.Context, token string, r *emptypb.Empty) (*pb.PortalProfile, error) {
	return s.iam().GetMyProfile(ctx, token, r)
}

func (s *Service) UpdateMyProfile(ctx context.Context, token string, r *pb.UpdateMyProfileRequest) (*pb.PortalProfile, error) {
	return s.iam().UpdateMyProfile(ctx, token, r)
}

func (s *Service) BeginChartLink(ctx context.Context, token string, r *emptypb.Empty) (*pb.LinkTicket, error) {
	return s.iam().BeginChartLink(ctx, token, r)
}

func (s *Service) ConfirmChartLink(ctx context.Context, token string, r *pb.ConfirmChartLinkRequest) (*pb.PortalProfile, error) {
	return s.iam().ConfirmChartLink(ctx, token, r)
}

func (s *Service) AssignAppointmentPatient(ctx context.Context, token string, r *pb.AssignAppointmentPatientRequest) (*pb.Appointment, error) {
	return s.registry().AssignAppointmentPatient(ctx, token, r)
}

func (s *Service) GetChartLink(ctx context.Context, token string, r *pb.GetChartLinkRequest) (*pb.ChartLink, error) {
	return s.iam().GetChartLink(ctx, token, r)
}

func (s *Service) IssuePortalCode(ctx context.Context, token string, r *pb.IssuePortalCodeRequest) (*pb.PortalCode, error) {
	return s.iam().IssuePortalCode(ctx, token, r)
}

func (s *Service) RevokeChartLink(ctx context.Context, token string, r *pb.RevokeChartLinkRequest) (*emptypb.Empty, error) {
	return s.iam().RevokeChartLink(ctx, token, r)
}
