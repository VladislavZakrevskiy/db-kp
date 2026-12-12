package idempotency

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const foreignKey = "request_id принадлежит другой команде"

type DB interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type Command struct {
	Actor      string
	Action     string
	RequestID  string
	EntityKind string
	EntityID   string
	Digest     string
}

func Digest(action string, parts ...string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "%d:%s", len(action), action)
	for _, p := range parts {
		fmt.Fprintf(&b, "|%d:%s", len(p), p)
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(b.String())))
}

func Lock(ctx context.Context, db DB, requestID string) error {
	var locked bool
	if e := db.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock(hashtextextended($1,2))`, requestID).Scan(&locked); e != nil {
		return e
	}
	if !locked {
		return faults.State("Команда уже выполняется. Повторите запрос")
	}
	return nil
}

func Lookup(ctx context.Context, db DB, c Command) ([]byte, bool, error) {
	if !validKey(c.RequestID) {
		return nil, false, faults.Invalid("Требуется request_id UUID")
	}

	var action, kind, actor, hash, result, target string
	e := db.QueryRow(ctx, `SELECT action,entity_kind,coalesce(actor_id::text,''),request_hash,result::text,coalesce(entity_id,appointment_id)::text FROM appointment_command WHERE request_id=$1`, c.RequestID).
		Scan(&action, &kind, &actor, &hash, &result, &target)

	if errors.Is(e, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if e != nil {
		return nil, false, e
	}
	if actor == "" || action != c.Action || kind != c.EntityKind || actor != c.Actor || hash != c.Digest || (c.EntityID != "" && target != c.EntityID) {
		return nil, false, faults.Invalid(foreignKey)
	}
	return []byte(result), true, nil
}

func validKey(s string) bool {
	u, e := uuid.Parse(s)
	return e == nil && len(s) == 36 && u != uuid.Nil
}

func Replay(ctx context.Context, db DB, c Command) ([]byte, bool, error) {
	if !validKey(c.RequestID) {
		return nil, false, faults.Invalid("Требуется request_id UUID")
	}

	if e := Lock(ctx, db, c.RequestID); e != nil {
		return nil, false, e
	}
	return Lookup(ctx, db, c)
}

type Target uint8

const (
	Resource Target = iota
	Dedicated
)

func Save(ctx context.Context, db DB, c Command, target Target, payload []byte) error {
	var dedicated, entity any
	if target == Dedicated {
		dedicated = c.EntityID
	} else {
		entity = c.EntityID
	}

	_, e := db.Exec(ctx, `INSERT INTO appointment_command(request_id,action,entity_kind,actor_id,appointment_id,entity_id,request_hash,result) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
		c.RequestID, c.Action, c.EntityKind, c.Actor, dedicated, entity, c.Digest, string(payload))
	return e
}
