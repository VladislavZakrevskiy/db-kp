package tx

import (
	"context"
	"log"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Runner struct {
	Pool   *pgxpool.Pool
	Action string
	Mode   Mode
	Secret []byte

	Authenticate func(ctx context.Context, op *Op) error
	Classify func(error) *faults.Fault
	OnDenied func(ctx context.Context, actor, action string) error

	execute func(ctx context.Context, opts pgx.TxOptions, fn func(pgx.Tx) error) error
}

func (r Runner) Run(ctx context.Context, fn func(*Op) error) error {
	opts := pgx.TxOptions{}
	if r.Mode == Snapshot {
		opts.IsoLevel = pgx.RepeatableRead
	}

	classify := r.Classify
	if classify == nil {
		classify = faults.Classify
	}
	exec := r.execute
	if exec == nil {
		exec = func(ctx context.Context, opts pgx.TxOptions, fn func(pgx.Tx) error) error {
			return Execute(ctx, r.Pool, opts, fn)
		}
	}

	var op Op
	var failure *faults.Fault

	for attempt := range 2 {
		op = Op{Pool: r.Pool, Method: r.Action, Secret: r.Secret}
		err := exec(ctx, opts, func(t pgx.Tx) error {
			op.DB = t
			if r.Mode != SignIn {
				if r.Authenticate == nil {
					return faults.Unauth()
				}
				if e := r.Authenticate(ctx, &op); e != nil {
					return e
				}
			}
			if r.Mode == Command {
				if _, e := t.Exec(ctx, `SELECT set_config('mis.actor_id', $1, true)`, op.Actor); e != nil {
					return e
				}
			}
			return fn(&op)
		})

		if err == nil {
			return nil
		}
		failure = classify(err)
		if failure.Kind != faults.KindTransient || attempt == 1 {
			break
		}
	}

	if (failure.Kind == faults.KindForbidden || failure.Kind == faults.KindUnauthenticated) && r.OnDenied != nil {
		if e := r.OnDenied(ctx, op.Actor, r.Action); e != nil {
			log.Printf("denial audit failed: action=%s error=%v", r.Action, e)
		}
	}
	return failure
}
