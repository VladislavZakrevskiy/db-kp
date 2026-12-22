package dbread

import (
	"encoding/base64"
	"strconv"
	"strings"
	"time"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
)

type Page struct {
	Limit, Offset int
	Time          time.Time
	ID            string
}

func ParsePage(size int32, token string, keyed bool) (Page, error) {
	if size < 0 || size > 100 {
		return Page{}, faults.Invalid("Некорректный page_size")
	}
	if size == 0 {
		size = 50
	}
	p := Page{Limit: int(size)}
	if token == "" {
		return p, nil
	}

	raw, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil {
		return Page{}, faults.Invalid("Некорректный page_token")
	}
	if !keyed {
		offset, err := strconv.Atoi(string(raw))
		if err != nil || offset < 0 || offset > 1<<30 {
			return Page{}, faults.Invalid("Некорректный page_token")
		}
		p.Offset = offset
		return p, nil
	}

	key, id, ok := strings.Cut(string(raw), "|")
	uid, err := uuid.Parse(id)
	if !ok || err != nil || len(id) != 36 || uid == uuid.Nil {
		return Page{}, faults.Invalid("Некорректный page_token")
	}
	t, err := time.Parse(time.RFC3339Nano, key)
	if err != nil || t.Nanosecond()%1000 != 0 {
		return Page{}, faults.Invalid("Некорректный page_token")
	}
	p.Time, p.ID = t.UTC(), strings.ToLower(id)
	return p, nil
}

// Queries fetch one extra row to determine whether there is another page.
func Trim[M proto.Message](rows []M, p Page, mark func(proto.Message) (string, string)) ([]M, string) {
	if len(rows) <= p.Limit {
		return rows, ""
	}
	token := strconv.Itoa(p.Offset + p.Limit)
	if mark != nil {
		key, id := mark(rows[p.Limit-1])
		token = key + "|" + id
	}
	return rows[:p.Limit], base64.RawURLEncoding.EncodeToString([]byte(token))
}
