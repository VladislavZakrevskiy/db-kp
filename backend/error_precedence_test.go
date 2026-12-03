package main

import (
	"errors"
	"testing"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
)

func TestErrorPrecedence(t *testing.T) {
	const version = 3
	kindOf := func(t *testing.T, err error) (faults.Kind, bool) {
		t.Helper()
		if err == nil {
			return 0, true
		}
		var f *faults.Fault
		if !errors.As(err, &f) {
			t.Fatalf("refusal %v is not a *faults.Fault", err)
		}
		if f.Message == "" {
			t.Fatalf("kind %d has no message", f.Kind)
		}
		return f.Kind, false
	}
	t.Run("reschedule: etag, slot, booking state", func(t *testing.T) {
		cases := []struct {
			name     string
			tag      string
			slotFree bool
			booked   bool
			want     faults.Kind
		}{
			{"empty etag beats a taken slot and a closed booking", "", false, false, faults.KindInvalid},
			{"stale etag beats a taken slot and a closed booking", "2", false, false, faults.KindConflict},
			{"taken slot beats the booking state", "3", false, false, faults.KindPrecondition},
			{"free slot and booked appointment pass", "3", true, true, 0},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				status := "CANCELLED"
				if tc.booked {
					status = "BOOKED"
				}
				err := application.RescheduleOrder(tc.tag, version, status, func() (bool, error) {
					return tc.slotFree, nil
				})
				got, ok := kindOf(t, err)
				if tc.want == 0 {
					if !ok {
						t.Fatalf("unexpected refusal: %v", err)
					}
					return
				}
				if ok || got != tc.want {
					t.Fatalf("kind = %d (nil %t), want %d", got, ok, tc.want)
				}
			})
		}
	})
	t.Run("complete: permission, etag, closed state", func(t *testing.T) {
		cases := []struct {
			name        string
			tag         string
			responsible bool
			closed      bool
			want        faults.Kind
		}{
			{"empty etag beats a closed encounter", "", true, true, faults.KindInvalid},
			{"stale etag beats a closed encounter", "2", true, true, faults.KindConflict},
			{"closed encounter loses to the etag but not to nothing", "3", true, true, faults.KindPrecondition},
			{"open encounter passes", "3", true, false, 0},
			{"wrong doctor refuses before the etag", "2", false, false, faults.KindForbidden},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				err := application.CompleteOrder(tc.tag, version, tc.responsible, tc.closed)
				got, ok := kindOf(t, err)
				if tc.want == 0 {
					if !ok {
						t.Fatalf("unexpected refusal: %v", err)
					}
					return
				}
				if ok || got != tc.want {
					t.Fatalf("kind = %d (nil %t), want %d", got, ok, tc.want)
				}
			})
		}
	})
	t.Run("transfer: etag, recipient fit, owner state", func(t *testing.T) {
		const old = "staff/11111111-1111-1111-1111-111111111111"
		const owner = old
		cases := []struct {
			name  string
			tag   string
			owner string
			same  bool
			live  bool
			want  faults.Kind
		}{
			{"empty etag beats an unsuitable recipient and a foreign owner", "", old, false, false, faults.KindInvalid},
			{"stale etag beats an unsuitable recipient and a foreign owner", "2", "staff/22222222-2222-2222-2222-222222222222", false, false, faults.KindConflict},
			{"specialty mismatch beats inactivity and the owner", "3", "staff/22222222-2222-2222-2222-222222222222", false, false, faults.KindPrecondition},
			{"inactive recipient beats the owner", "3", "staff/22222222-2222-2222-2222-222222222222", true, false, faults.KindPrecondition},
			{"foreign owner after the etag", "3", "staff/22222222-2222-2222-2222-222222222222", true, true, faults.KindConflict},
			{"suitable recipient and the expected owner pass", "3", owner, true, true, 0},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				err := application.TransferOrder(tc.tag, version, old, tc.owner, func() (string, bool, bool, error) {
					return "Терапия", tc.same, tc.live, nil
				})
				got, ok := kindOf(t, err)
				if tc.want == 0 {
					if !ok {
						t.Fatalf("unexpected refusal: %v", err)
					}
					return
				}
				if ok || got != tc.want {
					t.Fatalf("kind = %d (nil %t), want %d", got, ok, tc.want)
				}
			})
		}
	})
}
