package faults

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestClassifySQLStates(t *testing.T) {
	cases := []struct {
		code string
		kind Kind
	}{
		{"23P01", KindPrecondition},
		{"23503", KindPrecondition},
		{"23505", KindDuplicate},
		{"23514", KindInvalid},
		{"23502", KindInvalid},
		{"22007", KindInvalid},
		{"22008", KindInvalid},
		{"22P02", KindInvalid},
		{"40001", KindTransient},
		{"40P01", KindTransient},
		{"42501", KindInternal},
		{"42601", KindInternal},
		{"53300", KindInternal},
	}
	for _, tc := range cases {
		t.Run(tc.code, func(t *testing.T) {
			got := Classify(&pgconn.PgError{Code: tc.code})
			if got.Kind != tc.kind {
				t.Fatalf("kind = %d, want %d", got.Kind, tc.kind)
			}
			if got.Message == "" {
				t.Fatal("classified fault has no message")
			}
			if retriable := tc.kind == KindTransient || tc.kind == KindExhausted; retriable != (got.RetryAfter > 0) {
				t.Fatalf("retry hint = %s, retriable = %t", got.RetryAfter, retriable)
			}
		})
	}
	t.Run("wrapped pg error", func(t *testing.T) {
		err := fmt.Errorf("commit: %w", &pgconn.PgError{Code: "23P01"})
		if got := Classify(err); got.Kind != KindPrecondition {
			t.Fatalf("kind = %d, want %d", got.Kind, KindPrecondition)
		}
	})
}

func TestClassifyGenericErrors(t *testing.T) {
	cases := []struct {
		name string
		err  error
		kind Kind
	}{
		{"no rows", pgx.ErrNoRows, KindMissing},
		{"wrapped no rows", fmt.Errorf("scan: %w", pgx.ErrNoRows), KindMissing},
		{"canceled", context.Canceled, KindCanceled},
		{"deadline", context.DeadlineExceeded, KindDeadline},
		{"network", errors.New("dial tcp: refused"), KindUnavailable},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := Classify(tc.err); got.Kind != tc.kind || got.Message == "" {
				t.Fatalf("classify(%v) = %+v, want kind %d", tc.err, got, tc.kind)
			}
		})
	}
	t.Run("existing fault is returned unchanged", func(t *testing.T) {
		f := State("Интервал занят")
		if got := Classify(fmt.Errorf("usecase: %w", f)); got != f {
			t.Fatalf("classify returned %+v, want original %+v", got, f)
		}
	})
}
