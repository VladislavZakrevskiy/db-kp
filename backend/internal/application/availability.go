package application

import (
	"context"
	"sync"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
)

const publicDays = 8

var clinicLocation = func() *time.Location {
	loc, err := time.LoadLocation("Europe/Moscow")
	if err != nil {
		panic(err)
	}
	return loc
}()

type availabilityEntry struct {
	mu      sync.Mutex
	day     time.Time
	expires time.Time
	result  *pb.PublicAvailability
	version uint64
}

func (s *Service) calendarChanged(err error) {
	if err == nil {
		s.calendarVersion.Add(1)
	}
}

func publicDate(date string, now time.Time) (time.Time, error) {
	y, m, d := now.In(clinicLocation).Date()
	today := time.Date(y, m, d, 0, 0, 0, 0, clinicLocation)
	if date == "" {
		return today, nil
	}
	day, err := time.ParseInLocation(time.DateOnly, date, clinicLocation)
	if err != nil || day.Before(today) || !day.Before(today.AddDate(0, 0, publicDays)) {
		return time.Time{}, faults.Invalid("Укажите дату в формате ГГГГ-ММ-ДД от сегодня до семи дней вперёд по Москве")
	}
	return day, nil
}

func (s *Service) GetPublicAvailability(ctx context.Context, date string) (*pb.PublicAvailability, error) {
	day, err := publicDate(date, time.Now())
	if err != nil {
		return nil, err
	}
	entry := &s.public[(day.Unix()/86400)%publicDays]
	entry.mu.Lock()
	defer entry.mu.Unlock()
	now := time.Now()
	version := s.calendarVersion.Load()
	if entry.version == version && entry.day.Equal(day) && now.Before(entry.expires) {
		return entry.result, nil
	}
	result, err := s.Registry.GetPublicAvailability(ctx, day)
	if err != nil {
		return nil, err
	}
	entry.day, entry.result, entry.version = day, result, version
	entry.expires = now.Add(5 * time.Second)
	return result, nil
}
