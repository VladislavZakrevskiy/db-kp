package application

import (
	"context"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/analytics"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application/journal"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/clinical"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/iam"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/registry"
)

func (s *Service) iam() *iam.Service {
	return iam.New(s.pool, s.secret, journal.Adapter{Denials: s.pool}, classify)
}

func (s *Service) registry() *registry.Service {
	return registry.New(s.pool, journal.Adapter{Denials: s.pool}, s.authn, classify)
}

func (s *Service) authn(ctx context.Context, to *tx.Op, bearer string, lock bool) error {
	svc := s.iam()
	if lock {
		return svc.AuthenticateCommand(ctx, to, bearer)
	}
	return svc.Authenticate(ctx, to, bearer)
}

func (s *Service) clinical() *clinical.Service {
	return clinical.New(s.pool, journal.Adapter{Denials: s.pool}, s.authn, classify)
}

func (s *Service) analytics() *analytics.Service {
	return analytics.New(s.pool, journal.Adapter{Denials: s.pool}, s.authn, classify)
}
