package clinical

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/idempotency"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func commandDigest(action string, parts ...string) string {
	return idempotency.Digest(action, parts...)
}

func (u *operation) begin(ctx context.Context, action, requestID, entityKind, digest string) (bool, json.RawMessage, error) {
	if requestID == "" {
		return false, nil, nil
	}
	payload, found, e := idempotency.Replay(ctx, u.db, idempotency.Command{Actor: u.actor, Action: action, RequestID: requestID, EntityKind: entityKind, Digest: digest})
	if e != nil {
		return false, nil, e
	}
	if !found {
		if e := u.foreignRequestKey(ctx, requestID); e != nil {
			return false, nil, e
		}
		return false, nil, nil
	}
	return true, json.RawMessage(payload), nil
}

func (u *operation) finish(ctx context.Context, action, requestID, entityKind, entityID, digest string, out proto.Message) error {
	if requestID == "" {
		return nil
	}
	b, e := protojson.Marshal(out)
	if e != nil {
		return e
	}
	target := idempotency.Resource
	if entityKind == "appointment" {
		target = idempotency.Dedicated
	}
	return idempotency.Save(ctx, u.db, idempotency.Command{Actor: u.actor, Action: action, RequestID: requestID, EntityKind: entityKind, EntityID: entityID, Digest: digest}, target, b)
}

func (u *operation) foreignRequestKey(ctx context.Context, requestID string) error {
	var other string
	e := u.db.QueryRow(ctx, `SELECT id::text FROM appointment WHERE request_id=$1`, requestID).Scan(&other)
	if e == nil {
		return invalid("request_id принадлежит другой команде")
	}
	if errors.Is(e, pgx.ErrNoRows) {
		return nil
	}
	return e
}

func replayResponse[M interface {
	proto.Message
	GetName() string
}](ctx context.Context, u *operation, sp dbread.Spec, raw []byte, m M) (M, error) {
	var zero M
	if err := (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(raw, m); err != nil {
		return zero, err
	}
	f, err := resourceFilter(ctx, u, sp, m.GetName())
	if err != nil {
		return zero, err
	}
	var allowed bool
	if err := u.db.QueryRow(ctx, "SELECT EXISTS(SELECT FROM "+sp.Table+" x"+f.SQL()+")", f.Args...).Scan(&allowed); err != nil {
		return zero, err
	}
	if !allowed {
		return zero, denied()
	}
	return m, nil
}
