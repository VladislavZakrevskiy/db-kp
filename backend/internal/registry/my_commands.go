package registry

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/idempotency"
	"github.com/jackc/pgx/v5"
)

type myCommand struct {
	Recipient
	action, key, digest, name, tag string
}

type booking struct {
	id, doctor, patient, status string
	start                       time.Time
	version                     int
}

func (cmd myCommand) lockBooking(ctx context.Context, db pgx.Tx, b *booking) error {
	var step bool
	if err := db.QueryRow(ctx, `SELECT procedure_step_id IS NOT NULL FROM appointment x WHERE x.id=$3 AND `+visitScopeSQL,
		cmd.owner(), cmd.Patient, b.id).Scan(&step); err != nil {
		return err
	}
	if step {
		if err := lockVisitCourse(ctx, db, b.id); err != nil {
			return err
		}
	}
	return db.QueryRow(ctx, `SELECT doctor_id,coalesce(patient_id::text,''),status,starts_at,version
		FROM appointment x WHERE x.id=$3 AND `+visitScopeSQL+` FOR UPDATE`,
		cmd.owner(), cmd.Patient, b.id).Scan(&b.doctor, &b.patient, &b.status, &b.start, &b.version)
}

// BookingRefusal means that only the denial audit remains to be committed.
type BookingRefusal struct{ *faults.Fault }

func (e BookingRefusal) Unwrap() error { return e.Fault }

// A savepoint lets the caller commit a DENIED audit even after GiST rejected
// a conflicting interval. No failed mutation or receipt survives the rollback.
func (cmd *myCommand) run(ctx context.Context, db pgx.Tx, apply func(*op, booking) (string, error)) (string, error) {
	cmd.key = strings.ToLower(cmd.key)
	if cmd.Representation != "" {
		cmd.action = strings.Replace(cmd.action, "My", "Profile", 1)
		cmd.digest = commandDigest(cmd.action, cmd.digest, cmd.Patient, cmd.Representation, cmd.Version)
	}
	var uid string
	var replay bool
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		var err error
		uid, replay, err = cmd.execute(ctx, tx, apply)
		return err
	})
	if replay && err == nil {
		return uid, nil
	}
	outcome := "SUCCESS"
	if err != nil {
		switch faults.Classify(err).Kind {
		case faults.KindInvalid, faults.KindPrecondition, faults.KindConflict, faults.KindMissing, faults.KindForbidden:
			outcome = "DENIED"
		default:
			return "", err
		}
	}
	_, auditErr := db.Exec(ctx, `INSERT INTO audit_entry(actor_account_id,action,entity_type,entity_id,outcome,representation_id,recipient_id)
		VALUES($1,$2,'appointment',NULLIF($3,'')::uuid,$4,NULLIF($5,'')::uuid,NULLIF($6,'')::uuid)`,
		cmd.Account, cmd.action, uid, outcome, cmd.Representation, cmd.Patient)
	if auditErr != nil {
		return "", auditErr
	}
	if err != nil {
		return "", BookingRefusal{faults.Classify(err)}
	}
	return uid, nil
}

func (cmd myCommand) execute(ctx context.Context, db pgx.Tx, apply func(*op, booking) (string, error)) (string, bool, error) {
	var b booking
	create := cmd.action == "BookMyAppointment" || cmd.action == "BookProfileAppointment"
	permission := "MANAGE"
	if create {
		permission = "BOOK"
	}
	if err := cmd.validate(ctx, db, permission); err != nil {
		return "", false, err
	}
	if !create {
		var err error
		b.id, err = id(cmd.name, "appointments")
		if err != nil {
			return "", false, err
		}
		if err = cmd.lockBooking(ctx, db, &b); err != nil {
			return "", false, err
		}
	}
	if !validUUID(cmd.key) {
		return b.id, false, invalid("Требуется request_id UUID")
	}
	if err := idempotency.Lock(ctx, db, cmd.key); err != nil {
		return b.id, false, err
	}
	// Never deserialize a staff snapshot. Only return a currently accessible
	// UUID; the caller builds the current patient projection, also on replay.
	var target string
	var matches bool
	err := db.QueryRow(ctx, `SELECT coalesce(appointment_id::text,''),
		actor_account_id IS NOT DISTINCT FROM $2::uuid AND action=$3 AND entity_kind='appointment' AND request_hash=$4
		FROM appointment_command WHERE request_id=$1`, cmd.key, cmd.Account, cmd.action, cmd.digest).Scan(&target, &matches)
	if err == nil {
		if !matches || target == "" || (b.id != "" && b.id != target) {
			return b.id, false, invalid("request_id принадлежит другой команде")
		}
		if b.id == "" {
			b.id = target
			if err = cmd.lockBooking(ctx, db, &b); err != nil {
				return "", false, err
			}
		}
		return b.id, true, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return b.id, false, err
	}
	o := &op{db: db}
	if err = o.foreignRequestKey(ctx, cmd.key); err != nil {
		return b.id, false, err
	}
	if b.id != "" {
		if err = checkTag(cmd.tag, b.version); err != nil {
			return b.id, false, err
		}
		if err = editableBooking(b.status); err != nil {
			return b.id, false, err
		}
	}
	if _, err = db.Exec(ctx, `SELECT set_config('mis.actor_account_id',$1,true),set_config('mis.representation_id',$2,true)`, cmd.Account, cmd.Representation); err != nil {
		return b.id, false, err
	}
	uid, err := apply(o, b)
	if err != nil {
		return b.id, false, err
	}
	_, err = db.Exec(ctx, `INSERT INTO appointment_command(request_id,action,actor_account_id,appointment_id,request_hash,result,
		representation_id,recipient_id,representation_version)
		VALUES($1,$2,$3,$4,$5,jsonb_build_object('id',$4::uuid),NULLIF($6,'')::uuid,NULLIF($7,'')::uuid,NULLIF($8,''))`,
		cmd.key, cmd.action, cmd.Account, uid, cmd.digest, cmd.Representation, cmd.Patient, cmd.Version)
	return uid, false, err
}
