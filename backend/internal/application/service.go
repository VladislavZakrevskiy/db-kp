package application

import (
	"errors"
	"sync/atomic"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/analytics"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application/journal"
	auditlog "github.com/VladislavZakrevskiy/db-kp/backend/internal/audit"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/clinical"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/iam"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/registry"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Service struct {
	IAM       *iam.Service
	Registry  *registry.Service
	Clinical  *clinical.Service
	Analytics *analytics.Service

	pool            *pgxpool.Pool
	public          [publicDays]availabilityEntry
	calendarVersion atomic.Uint64
	BookingPaused   bool
}

func New(pool *pgxpool.Pool, secret []byte) *Service {
	audit := journal.Adapter{Denials: pool}
	accounts := iam.New(pool, secret, audit, classify)
	return &Service{
		pool:      pool,
		IAM:       accounts,
		Registry:  registry.New(pool, audit, accounts.Authenticate, classify),
		Clinical:  clinical.New(pool, audit, accounts.Authenticate, classify),
		Analytics: analytics.New(pool, audit, accounts.Authenticate, classify),
	}
}

func classify(err error) *faults.Fault {
	if errors.Is(err, auditlog.ErrEntity) {
		return &faults.Fault{Kind: faults.KindInternal, Message: "Операция не зафиксирована: аудит недоступен"}
	}
	return faults.Classify(err)
}
