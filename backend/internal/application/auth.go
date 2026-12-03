package application

import (
	"context"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/analytics"
	auditlog "github.com/VladislavZakrevskiy/db-kp/backend/internal/audit"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/clinical"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/iam"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/registry"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type journalAdapter struct{ pool *pgxpool.Pool }

func (j journalAdapter) Success(ctx context.Context, db pgx.Tx, actor, action, kind, id, old, next, why string) error {
	return auditlog.PG{}.Success(ctx, db, auditlog.Event{Actor: actor, Action: action, EntityType: kind, EntityID: id, OldDoctor: old, NewDoctor: next, Reason: why})
}

func (j journalAdapter) Denied(ctx context.Context, actor, action string) error {
	return auditlog.PG{}.Denied(ctx, j.pool, auditlog.Event{Actor: actor, Action: action})
}

func (s *Service) iam() *iam.Service {
	return iam.New(s.pool, s.secret, journalAdapter{s.pool}, classify)
}

func (s *Service) registry() *registry.Service {
	return registry.New(s.pool, journalAdapter{s.pool}, s.authn, classify)
}

func (s *Service) authn(ctx context.Context, to *tx.Op, bearer string, lock bool) error {
	svc := s.iam()
	if lock {
		return svc.AuthenticateCommand(ctx, to, bearer)
	}
	return svc.Authenticate(ctx, to, bearer)
}

func (s *Service) clinical() *clinical.Service {
	return clinical.New(s.pool, journalAdapter{s.pool}, s.authn, classify)
}

func (s *Service) analytics() *analytics.Service {
	return analytics.New(s.pool, journalAdapter{s.pool}, s.authn, classify)
}
