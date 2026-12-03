package audit

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

type fakeExecer struct {
	sql  string
	args []any
	err  error
}

func (f *fakeExecer) Exec(_ context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	f.sql, f.args = sql, args
	return pgconn.CommandTag{}, f.err
}

func TestAuditSuccessAppendsOutcome(t *testing.T) {
	db := &fakeExecer{}
	e := Event{Actor: "actor", Action: "Create", EntityType: "kind", EntityID: "uid", OldDoctor: "old", NewDoctor: "new", Reason: "why"}
	if err := (PG{}).Success(context.Background(), db, e); err != nil {
		t.Fatal(err)
	}
	if db.sql != insert {
		t.Fatalf("sql: %s", db.sql)
	}
	want := []any{"actor", "Create", "kind", "uid", "SUCCESS", "old", "new", "why"}
	if len(db.args) != len(want) {
		t.Fatalf("args: got %d, want %d", len(db.args), len(want))
	}
	for i := range want {
		if db.args[i] != want[i] {
			t.Fatalf("arg %d: got %v, want %v", i, db.args[i], want[i])
		}
	}
}

func TestAuditDeniedCarriesNoReason(t *testing.T) {
	db := &fakeExecer{}
	if err := (PG{}).Denied(context.Background(), db, Event{Actor: "actor", Action: "Do", Reason: "private"}); err != nil {
		t.Fatal(err)
	}
	if len(db.args) != 8 || db.args[0] != "actor" || db.args[1] != "Do" || db.args[2] != "access" || db.args[4] != "DENIED" {
		t.Fatalf("denial args: %v", db.args)
	}
	if db.args[7] != "" {
		t.Fatalf("denial event leaked the reason: %v", db.args[7])
	}
}

func TestAuditEntityRejectionIsMarked(t *testing.T) {
	db := &fakeExecer{err: &pgconn.PgError{Code: "23503", TableName: "audit_entry"}}
	if err := (PG{}).Success(context.Background(), db, Event{}); !errors.Is(err, ErrEntity) {
		t.Fatalf("error: got %v, want ErrEntity", err)
	}
}

func TestAuditStoreErrorPassesThrough(t *testing.T) {
	db := &fakeExecer{err: &pgconn.PgError{Code: "53300"}}
	if err := (PG{}).Success(context.Background(), db, Event{}); err == nil || errors.Is(err, ErrEntity) {
		t.Fatalf("error: got %v, want a plain store error", err)
	}
}
