package application

import (
	"sync/atomic"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/analytics"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/clinical"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/iam"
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
	accounts := iam.New(pool, secret)
	return &Service{
		pool:      pool,
		IAM:       accounts,
		Registry:  registry.New(pool, accounts.Authenticate),
		Clinical:  clinical.New(pool, accounts.Authenticate),
		Analytics: analytics.New(pool, accounts.Authenticate),
	}
}
