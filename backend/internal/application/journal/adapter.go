package journal

import (
	"context"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/audit"
	"github.com/jackc/pgx/v5"
)

// Adapter records successes in the command transaction. Denials use a separate
// executor so they survive a rollback of the rejected command.
type Adapter struct{ Denials audit.Execer }

func (Adapter) Success(ctx context.Context, db pgx.Tx, actor, action, kind, id, old, next, why string) error {
	return audit.PG{}.Success(ctx, db, audit.Event{
		Actor: actor, Action: action, EntityType: kind, EntityID: id,
		OldDoctor: old, NewDoctor: next, Reason: why,
	})
}

func (j Adapter) Denied(ctx context.Context, actor, action string) error {
	return audit.PG{}.Denied(ctx, j.Denials, audit.Event{Actor: actor, Action: action})
}
