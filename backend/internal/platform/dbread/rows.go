package dbread

import (
	"context"

	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func Collect[M proto.Message](ctx context.Context, db pgx.Tx, query string, args []any, makeMessage func() M) ([]M, error) {
	rows, err := db.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (M, error) {
		var raw []byte
		m := makeMessage()
		if err := row.Scan(&raw); err != nil {
			return m, err
		}
		return m, protojson.Unmarshal(raw, m)
	})
}
