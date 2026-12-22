package clinical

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

type operation struct {
	db                  pgx.Tx
	actor, role, method string
}

func run[I, O any](ctx context.Context, s *Service, bearer, action string, mode tx.Mode, in *I, fn func(*operation, context.Context, *I) (*O, error)) (*O, error) {
	var out *O
	runner := tx.Runner{
		Pool: s.pool,
		Mode: mode,
		Authenticate: func(c context.Context, to *tx.Op) error {
			return s.authn(c, to, bearer, mode == tx.Command)
		},
	}

	if e := runner.Run(ctx, func(to *tx.Op) error {
		u := operation{db: to.DB, role: to.Role, actor: to.Actor, method: action}
		var e error
		out, e = fn(&u, ctx, in)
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

func lockDoctors(ctx context.Context, u *operation, old, next string) error {
	rows, e := u.db.Query(ctx, `SELECT id,active,role FROM staff WHERE id=$1 OR id=$2 ORDER BY id FOR UPDATE`, old, next)
	if e != nil {
		return e
	}
	defer rows.Close()
	found := false
	for rows.Next() {
		var uid, role string
		var active bool
		if e = rows.Scan(&uid, &active, &role); e != nil {
			return e
		}
		if uid == next {
			found = true
			if !active || role != "doctor" {
				return state("Целевой врач неактивен или сменил роль")
			}
		}
	}
	if e = rows.Err(); e != nil {
		return e
	}
	if !found {
		return state("Целевой врач не найден")
	}
	return nil
}
