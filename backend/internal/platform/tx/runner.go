package tx

import (
	"context"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Runner struct {
	Pool *pgxpool.Pool
	Mode Mode

	Authenticate func(ctx context.Context, op *Op) error

	execute func(ctx context.Context, opts pgx.TxOptions, fn func(pgx.Tx) error) error
}

func (r Runner) Run(ctx context.Context, fn func(*Op) error) error {
	opts := pgx.TxOptions{}
	if r.Mode == Snapshot {
		opts.IsoLevel = pgx.RepeatableRead
	}

	exec := r.execute
	if exec == nil {
		exec = func(ctx context.Context, opts pgx.TxOptions, fn func(pgx.Tx) error) error {
			return Execute(ctx, r.Pool, opts, fn)
		}
	}

	var failure *faults.Fault

	for attempt := range 2 {
		err := exec(ctx, opts, func(t pgx.Tx) error {
			op := Op{DB: t}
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
		failure = faults.Classify(err)
		if failure.Kind != faults.KindTransient || attempt == 1 {
			break
		}
	}
	return failure
}
