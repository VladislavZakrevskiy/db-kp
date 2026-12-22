package registry

import (
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
)

func id(name, kind string) (string, error) {
	v, ok := strings.CutPrefix(name, kind+"/")
	if !ok || !validUUID(v) {
		return "", invalid("Некорректное имя ресурса: " + kind)
	}
	return strings.ToLower(v), nil
}

func validUUID(v string) bool {
	u, e := uuid.Parse(v)
	return e == nil && len(v) == 36 && u != uuid.Nil
}

func present(v string) bool { return strings.TrimSpace(v) != "" }

func checkTag(tag string, n int) error {
	if tag == "" {
		return invalid("Требуется etag")
	}
	if tag != strconv.Itoa(n) {
		return stale()
	}
	return nil
}

func verifyTag(ctx context.Context, o *op, table, uid, tag string) error {
	var v int
	if e := o.db.QueryRow(ctx, "SELECT version FROM "+table+" WHERE id=$1 FOR UPDATE", uid).Scan(&v); e != nil {
		return e
	}
	return checkTag(tag, v)
}

func parsedTime(v string) (time.Time, error) {
	t, e := time.Parse(time.RFC3339Nano, v)
	if e != nil || t.Nanosecond()%1000 != 0 {
		return time.Time{}, invalid("Требуется RFC3339 с точностью до микросекунд")
	}
	return t.UTC(), nil
}

func adultOn(birth, clinicDate time.Time) bool {
	b := time.Date(birth.Year()+18, birth.Month(), birth.Day(), 0, 0, 0, 0, time.UTC)
	if b.Month() != birth.Month() {
		b = b.AddDate(0, 0, -1)
	}
	d := time.Date(clinicDate.Year(), clinicDate.Month(), clinicDate.Day(), 0, 0, 0, 0, time.UTC)
	return !d.Before(b)
}

func editableBooking(status string) error {
	if status != "BOOKED" {
		return state("Запись уже начата или отменена")
	}
	return nil
}

func (o *op) allow(roles ...string) error {
	for _, role := range roles {
		if role == o.role {
			return nil
		}
	}
	return denied()
}

func (o *op) saved(ctx context.Context, sp dbread.Spec, uid string, out proto.Message) error {
	if e := o.journal.Success(ctx, o.db, o.actor, o.method, sp.Table, uid, "", "", ""); e != nil {
		return e
	}
	_, e := dbread.ByID(ctx, o.db, sp, uid, out)
	return e
}
