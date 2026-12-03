package idempotency

import (
	"context"
	"errors"
	"testing"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type execDB struct {
	sql  string
	args []any
}

func (f *execDB) Exec(_ context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	f.sql, f.args = sql, args
	return pgconn.CommandTag{}, nil
}
func (f *execDB) QueryRow(context.Context, string, ...any) pgx.Row { panic("unused") }

type fakeRow struct{ values []any }

func (r fakeRow) Scan(dest ...any) error {
	for i := range dest {
		*dest[i].(*string) = r.values[i].(string)
	}
	return nil
}

type rowDB struct {
	values []any
	sql    string
	args   []any
}

func (f *rowDB) Exec(context.Context, string, ...any) (pgconn.CommandTag, error) {
	panic("unused")
}
func (f *rowDB) QueryRow(_ context.Context, sql string, args ...any) pgx.Row {
	f.sql, f.args = sql, args
	return fakeRow{f.values}
}

type boolRow struct{ v bool }

func (r boolRow) Scan(dest ...any) error { *dest[0].(*bool) = r.v; return nil }

type boolDB struct{ v bool }

func (f *boolDB) Exec(context.Context, string, ...any) (pgconn.CommandTag, error) {
	panic("unused")
}
func (f *boolDB) QueryRow(context.Context, string, ...any) pgx.Row { return boolRow{f.v} }

func TestIdempotencyDigestKeepsBoundaries(t *testing.T) {
	if Digest("A", "ab", "c") == Digest("A", "a", "bc") {
		t.Fatal("length prefixes did not separate parts")
	}
	first, second := Digest("A", "x"), Digest("A", "x")
	if first != second {
		t.Fatal("digest is not stable")
	}
	if Digest("A", "x") == Digest("B", "x") {
		t.Fatal("digest ignores the action")
	}
}

func TestIdempotencyLookupRejectsInvalidKey(t *testing.T) {
	_, _, err := Lookup(context.Background(), nil, Command{RequestID: "not-a-key"})
	var f *faults.Fault
	if !errors.As(err, &f) || f.Kind != faults.KindInvalid {
		t.Fatalf("error: got %v, want invalid", err)
	}
}

func TestIdempotencyLookupComparesTarget(t *testing.T) {
	db := &rowDB{values: []any{"Do", "thing", "actor", "hash", `{"name":"x"}`, "target-1"}}
	c := Command{Actor: "actor", Action: "Do", RequestID: "0d1f9f7e-6a2b-4c3d-8e4f-5a6b7c8d9e0f", EntityKind: "thing", EntityID: "target-1", Digest: "hash"}
	payload, found, err := Lookup(context.Background(), db, c)
	if err != nil || !found || string(payload) != `{"name":"x"}` {
		t.Fatalf("lookup: payload %q, found %v, err %v", payload, found, err)
	}
	c.EntityID = "target-2"
	if _, _, err := Lookup(context.Background(), db, c); err == nil {
		t.Fatal("another target was accepted")
	} else {
		var f *faults.Fault
		if !errors.As(err, &f) || f.Kind != faults.KindInvalid {
			t.Fatalf("error: got %v, want invalid", err)
		}
	}
}

func TestIdempotencySaveRoutesTarget(t *testing.T) {
	for _, tc := range []struct {
		target  Target
		dedicat any
		entity  any
	}{
		{Dedicated, "target", nil},
		{Resource, nil, "target"},
	} {
		db := &execDB{}
		c := Command{Actor: "actor", Action: "Do", RequestID: "key", EntityKind: "thing", EntityID: "target", Digest: "hash"}
		if e := Save(context.Background(), db, c, tc.target, []byte(`{"name":"x"}`)); e != nil {
			t.Fatal(e)
		}
		if db.args[4] != tc.dedicat || db.args[5] != tc.entity {
			t.Fatalf("target %d: dedicated %v, entity %v", tc.target, db.args[4], db.args[5])
		}
	}
}

func TestIdempotencyLockRefusesBusyKey(t *testing.T) {
	err := Lock(context.Background(), &boolDB{v: false}, "key")
	var f *faults.Fault
	if !errors.As(err, &f) || f.Kind != faults.KindPrecondition {
		t.Fatalf("error: got %v, want a precondition", err)
	}
	if e := Lock(context.Background(), &boolDB{v: true}, "key"); e != nil {
		t.Fatal(e)
	}
}
