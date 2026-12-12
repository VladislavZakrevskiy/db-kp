package application

import (
	"errors"
	"sync/atomic"

	auditlog "github.com/VladislavZakrevskiy/db-kp/backend/internal/audit"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Service struct {
	pool   *pgxpool.Pool
	secret []byte
	public [publicDays]availabilityEntry

	calendarVersion atomic.Uint64
	BookingPaused   bool
}

func New(pool *pgxpool.Pool, secret []byte) *Service { return &Service{pool: pool, secret: secret} }

type Kind = faults.Kind
type Fault = faults.Fault

const (
	Invalid         = faults.KindInvalid
	Precondition    = faults.KindPrecondition
	Forbidden       = faults.KindForbidden
	Unauthenticated = faults.KindUnauthenticated
	Conflict        = faults.KindConflict
	Missing         = faults.KindMissing
	Duplicate       = faults.KindDuplicate
	Internal        = faults.KindInternal
	Unavailable     = faults.KindUnavailable
	Canceled        = faults.KindCanceled
	Deadline        = faults.KindDeadline
	Exhausted       = faults.KindExhausted
	KindTransient   = faults.KindTransient
)

func invalid(s string) *Fault { return faults.Invalid(s) }

func state(s string) *Fault { return faults.State(s) }

func denied() *Fault { return faults.Denied() }

func stale() *Fault { return faults.Stale() }

func classify(err error) *Fault {
	if errors.Is(err, auditlog.ErrEntity) {
		return &Fault{Kind: Internal, Message: "Операция не зафиксирована: аудит недоступен"}
	}
	return faults.Classify(err)
}
