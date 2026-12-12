package application

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/registry"
	"github.com/jackc/pgx/v5"
)

func (s *Service) GetMoveAvailability(ctx context.Context, token string, r *pb.GetMoveAvailabilityRequest) (*pb.ServiceAvailability, error) {
	return s.registry().GetMoveAvailability(ctx, token, r)
}

func (s *Service) GetMyMoveAvailability(ctx context.Context, token string, r *pb.GetMoveAvailabilityRequest) (*pb.ServiceAvailability, error) {
	return s.moveAvailability(ctx, token, nil, r.Name, r.Date)
}

func (s *Service) GetProfileMoveAvailability(ctx context.Context, token string, r *pb.GetProfileMoveAvailabilityRequest) (*pb.ServiceAvailability, error) {
	return s.moveAvailability(ctx, token, &r.Profile, r.Name, r.Date)
}

func (s *Service) moveAvailability(ctx context.Context, token string, profile *string, name, date string) (*pb.ServiceAvailability, error) {
	action := "GetMyMoveAvailability"
	if profile != nil {
		action = "GetProfileMoveAvailability"
	}
	var slots *pb.ServiceAvailability
	err := s.withPortal(ctx, token, action, profile, tx.Snapshot, func(db pgx.Tx, scope registry.Recipient) error {
		var err error
		slots, err = registry.MoveAvailability(ctx, db, scope, name, date)
		return err
	})
	if err != nil {
		return nil, err
	}
	return slots, nil
}
