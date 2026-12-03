package registry

import (
	"context"
	"encoding/json"
	"errors"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/idempotency"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func commandDigest(action string, parts ...string) string {
	return idempotency.Digest(action, parts...)
}

func (o *op) lockRequest(ctx context.Context, requestID string) error {
	return idempotency.Lock(ctx, o.db, requestID)
}

func (o *op) replayCommand(ctx context.Context, action, requestID, appointmentID, digest string) (*pb.Appointment, bool, error) {
	payload, found, e := idempotency.Replay(ctx, o.db, idempotency.Command{Actor: o.actor, Action: action, RequestID: requestID, EntityKind: "appointment", EntityID: appointmentID, Digest: digest})
	if e != nil {
		return nil, false, e
	}

	if !found {
		if e := o.foreignRequestKey(ctx, requestID); e != nil {
			return nil, false, e
		}
		return nil, false, nil
	}
	out := new(pb.Appointment)
	if e := replayResponse(payload, out); e != nil {
		return nil, false, e
	}
	return out, true, nil
}

func (o *op) replayCreate(ctx context.Context, requestID, digest string) (*pb.Appointment, bool, error) {
	payload, found, e := idempotency.Lookup(ctx, o.db, idempotency.Command{Actor: o.actor, Action: "CreateAppointment", RequestID: requestID, EntityKind: "appointment", Digest: digest})
	if e != nil {
		return nil, false, e
	}

	if !found {
		return nil, false, nil
	}
	out := new(pb.Appointment)
	if e := replayResponse(payload, out); e != nil {
		return nil, false, e
	}
	return out, true, nil
}

func (o *op) saveCommand(ctx context.Context, action, requestID, appointmentID, digest string, out *pb.Appointment) error {
	b, e := protojson.Marshal(out)
	if e != nil {
		return e
	}
	return idempotency.Save(ctx, o.db, idempotency.Command{Actor: o.actor, Action: action, RequestID: requestID, EntityKind: "appointment", EntityID: appointmentID, Digest: digest}, idempotency.Dedicated, b)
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
		if e := o.foreignRequestKey(ctx, requestID); e != nil {
			return false, nil, e
		}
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
	target := idempotency.Resource
	if entityKind == "appointment" {
		target = idempotency.Dedicated
	}
	return idempotency.Save(ctx, o.db, idempotency.Command{Actor: o.actor, Action: action, RequestID: requestID, EntityKind: entityKind, EntityID: entityID, Digest: digest}, target, b)
}

func (o *op) foreignRequestKey(ctx context.Context, requestID string) error {
	var other string
	e := o.db.QueryRow(ctx, `SELECT id::text FROM appointment WHERE request_id=$1`, requestID).Scan(&other)
	if e == nil {
		return invalid("request_id принадлежит другой команде")
	}
	if errors.Is(e, pgx.ErrNoRows) {
		return nil
	}
	return e
}

func replayResponse(raw []byte, m proto.Message) error {
	return (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(raw, m)
}
