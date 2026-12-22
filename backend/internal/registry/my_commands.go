package registry

import (
	"context"
	"errors"
	"strings"
	"time"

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

func (cmd *myCommand) run(ctx context.Context, db pgx.Tx, apply func(*op, booking) (string, error)) (string, error) {
	cmd.key = strings.ToLower(cmd.key)
	if cmd.Representation != "" {
		cmd.action = strings.Replace(cmd.action, "My", "Profile", 1)
		cmd.digest = commandDigest(cmd.action, cmd.digest, cmd.Patient, cmd.Representation, cmd.Version)
	}
	var uid string
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		var err error
		uid, err = cmd.execute(ctx, tx, apply)
		return err
	})
	return uid, err
}

func (cmd myCommand) execute(ctx context.Context, db pgx.Tx, apply func(*op, booking) (string, error)) (string, error) {
	var b booking
	create := cmd.action == "BookMyAppointment" || cmd.action == "BookProfileAppointment"
	permission := "MANAGE"
	if create {
		permission = "BOOK"
	}
	if err := cmd.validate(ctx, db, permission); err != nil {
		return "", err
	}
	if !create {
		var err error
		b.id, err = id(cmd.name, "appointments")
		if err != nil {
			return "", err
		}
		if err = cmd.lockBooking(ctx, db, &b); err != nil {
			return "", err
		}
	}
	if !validUUID(cmd.key) {
		return b.id, invalid("Требуется request_id UUID")
	}
	if err := idempotency.Lock(ctx, db, cmd.key); err != nil {
		return b.id, err
	}
	var target string
	var matches bool
	err := db.QueryRow(ctx, `SELECT coalesce(appointment_id::text,''),
		actor_account_id IS NOT DISTINCT FROM $2::uuid AND action=$3 AND entity_kind='appointment' AND request_hash=$4
		FROM appointment_command WHERE request_id=$1`, cmd.key, cmd.Account, cmd.action, cmd.digest).Scan(&target, &matches)
	if err == nil {
		if !matches || target == "" || (b.id != "" && b.id != target) {
			return b.id, invalid("request_id принадлежит другой команде")
		}
		if b.id == "" {
			b.id = target
			if err = cmd.lockBooking(ctx, db, &b); err != nil {
				return "", err
			}
		}
		return b.id, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return b.id, err
	}
	o := &op{db: db}
	if err = o.foreignRequestKey(ctx, cmd.key); err != nil {
		return b.id, err
	}
	if b.id != "" {
		if err = checkTag(cmd.tag, b.version); err != nil {
			return b.id, err
		}
		if err = editableBooking(b.status); err != nil {
			return b.id, err
		}
	}
	if _, err = db.Exec(ctx, `SELECT set_config('mis.actor_account_id',$1,true),set_config('mis.representation_id',$2,true)`, cmd.Account, cmd.Representation); err != nil {
		return b.id, err
	}
	uid, err := apply(o, b)
	if err != nil {
		return b.id, err
	}
	_, err = db.Exec(ctx, `INSERT INTO appointment_command(request_id,action,actor_account_id,appointment_id,request_hash,result,
		representation_id,recipient_id,representation_version)
		VALUES($1,$2,$3,$4,$5,jsonb_build_object('id',$4::uuid),NULLIF($6,'')::uuid,NULLIF($7,'')::uuid,NULLIF($8,''))`,
		cmd.key, cmd.action, cmd.Account, uid, cmd.digest, cmd.Representation, cmd.Patient, cmd.Version)
	return uid, err
}
