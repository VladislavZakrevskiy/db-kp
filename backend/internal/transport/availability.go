package transport

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
)

func (s *server) GetMoveAvailability(ctx context.Context, r *pb.GetMoveAvailabilityRequest) (*pb.ServiceAvailability, error) {
	return response(s.app.Registry.GetMoveAvailability(ctx, bearer(ctx), r))
}

func (s *server) GetMyMoveAvailability(ctx context.Context, r *pb.GetMoveAvailabilityRequest) (*pb.ServiceAvailability, error) {
	return response(s.app.GetMyMoveAvailability(ctx, bearer(ctx), r))
}

func (s *server) GetProfileMoveAvailability(ctx context.Context, r *pb.GetProfileMoveAvailabilityRequest) (*pb.ServiceAvailability, error) {
	return response(s.app.GetProfileMoveAvailability(ctx, bearer(ctx), r))
}
