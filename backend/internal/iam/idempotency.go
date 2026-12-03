package iam

import (
	"context"
	"encoding/json"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/idempotency"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func commandDigest(action string, parts ...string) string {
	return idempotency.Digest(action, parts...)
}

func (o *op) begin(ctx context.Context, action, requestID, entityKind, digest string) (bool, json.RawMessage, error) {
	if requestID == "" {
		return false, nil, nil
	}
	payload, found, e := idempotency.Replay(ctx, o.db, idempotency.Command{Actor: o.actor, Action: action, RequestID: requestID, EntityKind: entityKind, Digest: digest})
	if e != nil {
		return false, nil, e
	}
	if !found {
		return false, nil, nil
	}
	return true, json.RawMessage(payload), nil
}

func (o *op) finish(ctx context.Context, action, requestID, entityKind, entityID, digest string, out proto.Message) error {
	if requestID == "" {
		return nil
	}
	b, e := protojson.Marshal(out)
	if e != nil {
		return e
	}
	return idempotency.Save(ctx, o.db, idempotency.Command{Actor: o.actor, Action: action, RequestID: requestID, EntityKind: entityKind, EntityID: entityID, Digest: digest}, idempotency.Resource, b)
}

func replayResponse(raw []byte, m proto.Message) error {
	return (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(raw, m)
}
