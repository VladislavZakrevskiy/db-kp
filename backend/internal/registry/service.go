package registry

import (
	"context"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Authn func(ctx context.Context, to *tx.Op, bearer string, lock bool) error

type Service struct {
	pool  *pgxpool.Pool
	authn Authn
}

func New(pool *pgxpool.Pool, authn Authn) *Service {
	return &Service{pool: pool, authn: authn}
}

type op struct {
	db                  pgx.Tx
	actor, role, method string
}

func run[I, O any](ctx context.Context, s *Service, bearer, action string, mode tx.Mode, in *I, fn func(*op, context.Context, *I) (*O, error)) (*O, error) {
	var out *O
	runner := tx.Runner{
		Pool: s.pool,
		Mode: mode,
		Authenticate: func(c context.Context, to *tx.Op) error {
			return s.authn(c, to, bearer, mode == tx.Command)
		},
	}
	if e := runner.Run(ctx, func(to *tx.Op) error {
		o := op{db: to.DB, role: to.Role, actor: to.Actor, method: action}
		var e error
		out, e = fn(&o, ctx, in)
		return e
	}); e != nil {
		return nil, e
	}
	return out, nil
}

func invalid(s string) *faults.Fault { return faults.Invalid(s) }

func state(s string) *faults.Fault { return faults.State(s) }

func denied() *faults.Fault { return faults.Denied() }

func stale() *faults.Fault { return faults.Stale() }
