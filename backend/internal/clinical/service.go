package clinical

import (
	"context"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Journal interface {
	Success(ctx context.Context, db pgx.Tx, actor, action, kind, id, old, next, why string) error
	Denied(ctx context.Context, actor, action string) error
}

type Authn func(ctx context.Context, to *tx.Op, bearer string, lock bool) error

type Service struct {
	pool     *pgxpool.Pool
	journal  Journal
	authn    Authn
	classify func(error) *faults.Fault
}

func New(pool *pgxpool.Pool, journal Journal, authn Authn, classify func(error) *faults.Fault) *Service {
	if classify == nil {
		classify = faults.Classify
	}
	return &Service{pool: pool, journal: journal, authn: authn, classify: classify}
}

type operation struct {
	db                  pgx.Tx
	pool                *pgxpool.Pool
	actor, role, method string
	journal             Journal
}

func run[I, O any](ctx context.Context, s *Service, bearer, action string, mode tx.Mode, in *I, fn func(*operation, context.Context, *I) (*O, error)) (*O, error) {
	var out *O
	u := operation{pool: s.pool, method: action, journal: s.journal}
	runner := tx.Runner{
		Pool:   s.pool,
		Action: action,
		Mode:   mode,
		Authenticate: func(c context.Context, to *tx.Op) error {
			u = operation{db: to.DB, pool: s.pool, method: action, journal: s.journal}
			e := s.authn(c, to, bearer, mode == tx.Command)
			u.actor, u.role = to.Actor, to.Role
			return e
		},
		Classify: s.classify,
		OnDenied: func(c context.Context, actor, action string) error {
			return s.journal.Denied(c, actor, action)
		},
	}

	if e := runner.Run(ctx, func(to *tx.Op) error {
		u.db = to.DB
		var e error
		out, e = fn(&u, ctx, in)
		return e
	}); e != nil {
		return nil, e
	}
	return out, nil
}

func audit(ctx context.Context, u *operation, kind, id, old, next, why string) error {
	return u.journal.Success(ctx, u.db, u.actor, u.method, kind, id, old, next, why)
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
