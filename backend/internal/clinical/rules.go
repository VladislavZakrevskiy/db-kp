package clinical

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
)

func (u *operation) allow(roles ...string) error {
	if slices.Contains(roles, u.role) {
		return nil
	}
	return denied()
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

func checkTag(tag string, n int) error {
	if tag == "" {
		return invalid("Требуется etag")
	}
	if tag != fmt.Sprint(n) {
		return stale()
	}
	return nil
}

func validUUID(v string) bool {
	u, e := uuid.Parse(v)
	return e == nil && len(v) == 36 && u != uuid.Nil
}

func id(name, kind string) (string, error) {
	v, ok := strings.CutPrefix(name, kind+"/")
	if !ok || !validUUID(v) {
		return "", invalid("Некорректное имя ресурса: " + kind)
	}
	return strings.ToLower(v), nil
}

func present(v string) bool { return strings.TrimSpace(v) != "" }

func parsedTime(v string) (time.Time, error) {
	t, e := time.Parse(time.RFC3339Nano, v)
	if e != nil || t.Nanosecond()%1000 != 0 {
		return time.Time{}, invalid("Требуется RFC3339 с точностью до микросекунд")
	}
	return t.UTC(), nil
}

func saved[M proto.Message](ctx context.Context, u *operation, sp dbread.Spec, uid string, out M) (M, error) {
	if e := audit(ctx, u, sp.Table, uid, "", "", ""); e != nil {
		return out, e
	}
	return dbread.ByID(ctx, u.db, sp, uid, out)
}
