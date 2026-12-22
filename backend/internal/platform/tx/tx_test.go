package tx

import (
	"context"
	"errors"
	"testing"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type fakeTx struct {
	pgx.Tx
	execs []string
	args  [][]any
}

func (f *fakeTx) Exec(ctx context.Context, sql string, a ...any) (pgconn.CommandTag, error) {
	f.execs = append(f.execs, sql)
	f.args = append(f.args, a)
	return pgconn.CommandTag{}, nil
}

func TestTxSnapshotUsesRepeatableRead(t *testing.T) {
	var got pgx.TxOptions
	calls := 0
	r := Runner{Mode: Snapshot, Authenticate: func(context.Context, *Op) error { return nil },
		execute: func(_ context.Context, opts pgx.TxOptions, fn func(pgx.Tx) error) error {
			got, calls = opts, calls+1
			return fn(&fakeTx{})
		}}
	if e := r.Run(context.Background(), func(*Op) error { return nil }); e != nil {
		t.Fatal(e)
	}
	if calls != 1 || got.IsoLevel != pgx.RepeatableRead {
		t.Fatalf("calls %d, isolation %q; want one call with RepeatableRead", calls, got.IsoLevel)
	}
}

func TestTxQueryLeavesActorUnset(t *testing.T) {
	ft := &fakeTx{}
	r := Runner{Mode: Query, Authenticate: func(context.Context, *Op) error { return nil },
		execute: func(_ context.Context, _ pgx.TxOptions, fn func(pgx.Tx) error) error { return fn(ft) }}
	if e := r.Run(context.Background(), func(*Op) error { return nil }); e != nil {
		t.Fatal(e)
	}
	if len(ft.execs) != 0 {
		t.Fatalf("query mode executed %d statements, want none", len(ft.execs))
	}
}

func TestTxCommandPublishesActor(t *testing.T) {
	ft := &fakeTx{}
	r := Runner{Mode: Command, Authenticate: func(_ context.Context, op *Op) error {
		op.Actor = "actor-1"
		return nil
	}, execute: func(_ context.Context, _ pgx.TxOptions, fn func(pgx.Tx) error) error { return fn(ft) }}
	if e := r.Run(context.Background(), func(op *Op) error {
		if op.Actor != "actor-1" {
			t.Errorf("actor: got %q", op.Actor)
		}
		return nil
	}); e != nil {
		t.Fatal(e)
	}
	if len(ft.execs) != 1 || ft.args[0][0] != "actor-1" {
		t.Fatalf("actor setting not published: %v", ft.args)
	}
}

func TestTxRetriesTransientOnce(t *testing.T) {
	attempts := 0
	r := Runner{Mode: Query, Authenticate: func(context.Context, *Op) error { return nil },
		execute: func(_ context.Context, _ pgx.TxOptions, fn func(pgx.Tx) error) error {
			attempts++
			if e := fn(&fakeTx{}); e != nil {
				return e
			}
			if attempts == 1 {
				return &pgconn.PgError{Code: "40001"}
			}
			return nil
		}}
	if e := r.Run(context.Background(), func(*Op) error { return nil }); e != nil {
		t.Fatal(e)
	}
	if attempts != 2 {
		t.Fatalf("attempts: got %d, want 2", attempts)
	}
}

func TestTxDeniesWithoutRetry(t *testing.T) {
	attempts := 0
	r := Runner{Mode: Query,
		Authenticate: func(_ context.Context, op *Op) error {
			op.Actor = "actor-2"
			return faults.Denied()
		},
		execute: func(_ context.Context, _ pgx.TxOptions, fn func(pgx.Tx) error) error {
			attempts++
			return fn(&fakeTx{})
		}}
	e := r.Run(context.Background(), func(*Op) error { t.Fatal("body ran for a denied caller"); return nil })
	var f *faults.Fault
	if !errors.As(e, &f) || f.Kind != faults.KindForbidden {
		t.Fatalf("error: got %v, want forbidden", e)
	}
	if attempts != 1 {
		t.Fatalf("attempts: got %d, want 1 (no retry for a refusal)", attempts)
	}
}

func TestTxUnauthenticated(t *testing.T) {
	r := Runner{Mode: Query,
		Authenticate: func(context.Context, *Op) error { return faults.Unauth() },
		execute:      func(_ context.Context, _ pgx.TxOptions, fn func(pgx.Tx) error) error { return fn(&fakeTx{}) }}
	e := r.Run(context.Background(), func(*Op) error { return nil })
	var f *faults.Fault
	if !errors.As(e, &f) || f.Kind != faults.KindUnauthenticated {
		t.Fatalf("error: got %v, want unauthenticated", e)
	}
}

func TestTxSignInSkipsAuthentication(t *testing.T) {
	called := false
	r := Runner{Mode: SignIn,
		Authenticate: func(context.Context, *Op) error { t.Fatal("authentication ran for sign-in"); return nil },
		execute:      func(_ context.Context, _ pgx.TxOptions, fn func(pgx.Tx) error) error { return fn(&fakeTx{}) }}
	if e := r.Run(context.Background(), func(*Op) error { called = true; return nil }); e != nil {
		t.Fatal(e)
	}
	if !called {
		t.Fatal("body did not run")
	}
}
