package audit

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

type Event struct {
	Actor, Action, EntityType, EntityID, OldDoctor, NewDoctor, Reason string
}

type Execer interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

type Writer interface {
	Success(ctx context.Context, db Execer, e Event) error
	Denied(ctx context.Context, db Execer, e Event) error
}

var ErrEntity = errors.New("audit entry rejected")

const insert = `INSERT INTO audit_entry(actor_id,event_at,action,entity_type,entity_id,outcome,old_doctor_id,new_doctor_id,reason) VALUES($1,now(),$2,$3,NULLIF($4,'')::uuid,$5,NULLIF($6,'')::uuid,NULLIF($7,'')::uuid,NULLIF($8,''))`

type PG struct{}

func (PG) Success(ctx context.Context, db Execer, e Event) error {
	return write(ctx, db, e, e.EntityType, "SUCCESS")
}

func (PG) Denied(ctx context.Context, db Execer, e Event) error {
	ac, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	return write(ac, db, Event{Actor: e.Actor, Action: e.Action}, "access", "DENIED")
}

func write(ctx context.Context, db Execer, e Event, kind, outcome string) error {
	_, err := db.Exec(ctx, insert, e.Actor, e.Action, kind, e.EntityID, outcome, e.OldDoctor, e.NewDoctor, e.Reason)

	var p *pgconn.PgError
	if errors.As(err, &p) && p.TableName == "audit_entry" {
		return fmt.Errorf("%w: %v", ErrEntity, err)
	}
	return err
}
