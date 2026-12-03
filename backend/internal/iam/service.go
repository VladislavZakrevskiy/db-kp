package iam

import (
	"context"
	"time"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Journal interface {
	Success(ctx context.Context, db pgx.Tx, actor, action, kind, id, old, next, why string) error
	Denied(ctx context.Context, actor, action string) error
}

type Service struct {
	pool     *pgxpool.Pool
	secret   []byte
	journal  Journal
	classify func(error) *faults.Fault
}

func New(pool *pgxpool.Pool, secret []byte, journal Journal, classify func(error) *faults.Fault) *Service {
	if classify == nil {
		classify = faults.Classify
	}
	return &Service{pool: pool, secret: secret, journal: journal, classify: classify}
}

type op struct {
	db                  pgx.Tx
	pool                *pgxpool.Pool
	actor, role, method string
	secret              []byte
	journal             Journal
}

func run[I, O any](ctx context.Context, s *Service, bearer, action string, mode tx.Mode, in *I, fn func(*op, context.Context, *I) (*O, error)) (*O, error) {
	var out *O
	o := op{pool: s.pool, method: action, secret: s.secret, journal: s.journal}
	runner := tx.Runner{
		Pool:   s.pool,
		Action: action,
		Mode:   mode,
		Secret: s.secret,
		Authenticate: func(c context.Context, to *tx.Op) error {
			o = op{db: to.DB, pool: s.pool, method: action, secret: s.secret, journal: s.journal}
			e := s.authenticate(c, to, bearer, mode == tx.Command)
			o.actor, o.role = to.Actor, to.Role
			return e
		},
		Classify: s.classify,
		OnDenied: func(c context.Context, actor, action string) error {
			return s.journal.Denied(c, actor, action)
		},
	}
	if e := runner.Run(ctx, func(to *tx.Op) error {
		o.db = to.DB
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

func unauth() *faults.Fault { return faults.Unauth() }

func stale() *faults.Fault { return faults.Stale() }

func exhausted(retry time.Duration) *faults.Fault {
	return &faults.Fault{Kind: faults.KindExhausted, Message: "Слишком много неудачных попыток входа. Повторите позже", RetryAfter: retry}
}
