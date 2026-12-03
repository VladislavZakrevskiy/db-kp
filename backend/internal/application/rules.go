package application

import (
	"fmt"
	"time"
)

func adultOn(birth, clinicDate time.Time) bool {
	b := time.Date(birth.Year()+18, birth.Month(), birth.Day(), 0, 0, 0, 0, time.UTC)
	if b.Month() != birth.Month() {
		b = b.AddDate(0, 0, -1)
	}

	d := time.Date(clinicDate.Year(), clinicDate.Month(), clinicDate.Day(), 0, 0, 0, 0, time.UTC)
	return !d.Before(b)
}

type encounterState struct {
	doctor string
	closed bool
}

func chartAccess(role string, activeBasis bool) error {
	if role != "doctor" || !activeBasis {
		return denied()
	}
	return nil
}

func (x encounterState) permitsAction(actor string, needsOpen bool) error {
	if x.doctor != actor {
		return denied()
	}

	if needsOpen && x.closed {
		return state("Приём уже завершён")
	}
	return nil
}

func startAllowed(actor, assigned, tag string, version int, status string, today bool) error {
	if actor != assigned {
		return denied()
	}

	if err := checkTag(tag, version); err != nil {
		return err
	}

	if !today || status != "BOOKED" {
		return state("Можно начать только сегодняшнюю запланированную запись")
	}
	return nil
}

func editableBooking(status string) error {
	if status != "BOOKED" {
		return state("Запись уже начата или отменена")
	}
	return nil
}

func checkTag(tag string, n int) error {
	if tag == "" {
		return invalid("Требуется etag")
	}
	if tag != fmt.Sprint(n) {
		return stale()
	}
	return nil
}
