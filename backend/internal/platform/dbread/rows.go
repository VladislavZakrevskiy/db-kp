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

func DecodeOne[M proto.Message](ctx context.Context, db pgx.Tx, query string, args []any, m M) (M, error) {
	var b []byte
	e := db.QueryRow(ctx, query, args...).Scan(&b)
	if e == nil {
		e = protojson.Unmarshal(b, m)
	}
	return m, e
}

func ByID[M proto.Message](ctx context.Context, db pgx.Tx, sp Spec, uid string, m M) (M, error) {
	f := Filter{Where: []string{"x.id=$1"}, Args: []any{uid}}
	return DecodeOne(ctx, db, sp.Select(f), f.Args, m)
}
