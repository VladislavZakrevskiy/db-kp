package application

import (
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/clinical"
)

func slotAllowed(free bool) error {
	if !free {
		return state("Запись в прошлом или вне рабочего интервала врача")
	}
	return nil
}

func RescheduleOrder(tag string, version int, status string, slotFree func() (bool, error)) error {
	if e := checkTag(tag, version); e != nil {
		return e
	}

	free, e := slotFree()
	if e != nil {
		return e
	}
	if e = slotAllowed(free); e != nil {
		return e
	}

	return editableBooking(status)
}

func CompleteOrder(tag string, version int, responsible, closed bool) error {
	return clinical.CompleteOrder(tag, version, responsible, closed)
}

func TransferOrder(tag string, version int, old, owner string, fit func() (string, bool, bool, error)) error {
	return clinical.TransferOrder(tag, version, old, owner, fit)
}
