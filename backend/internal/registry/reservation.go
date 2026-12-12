package registry

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

func publicSlot(doctor, start string) (slot, error) {
	a, err := parsedTime(start)
	if err != nil || !strings.HasSuffix(start, "Z") {
		return slot{}, invalid("Требуется время начала в UTC (RFC3339 Z)")
	}
	return slot{doctor: doctor, start: a, end: a.Add(30 * time.Minute)}, nil
}

// Both channels lock the appointment (for changes), doctors in ID order, then
// the known chart. GiST checks all three recipients of the interval on write.
func (v *slot) prepare(ctx context.Context, o *op, old string, recipient Recipient, moving string) error {
	if err := lockDoctors(ctx, o, old, v.doctor); err != nil {
		return err
	}
	if patient := recipient.Patient; patient != "" {
		var uid string
		if err := o.db.QueryRow(ctx, `SELECT id FROM patient WHERE id=$1 FOR UPDATE`, patient).Scan(&uid); err != nil {
			return err
		}
	}
	if err := v.resolveTerms(ctx, o.db, recipient, moving); err != nil {
		return err
	}
	// Only staff specify a shift. Public starts use the original grid even
	// when the displayed shift is clipped at Moscow midnight.
	err := o.db.QueryRow(ctx, `SELECT id FROM schedule
		WHERE doctor_id=$1 AND starts_at <= $2 AND ends_at >= $3 AND $2 > clock_timestamp()
		AND CASE WHEN $4::text <> '' THEN id=nullif($4,'')::uuid ELSE
			($2 AT TIME ZONE 'Europe/Moscow')::date BETWEEN
				(clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date AND
				(clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date + 7
		END
		AND (($4 <> '' AND NOT $5::boolean) OR (
			date_bin(CASE WHEN $5 THEN interval '15 minutes' ELSE interval '30 minutes' END,$2,starts_at)=$2
			AND ($3 AT TIME ZONE 'Europe/Moscow') <= ($2 AT TIME ZONE 'Europe/Moscow')::date + 1
		))`, v.doctor, v.start, v.end, v.schedule, v.service != nil).Scan(&v.schedule)
	if errors.Is(err, pgx.ErrNoRows) {
		return state("Запись в прошлом или вне рабочего интервала врача")
	}
	return err
}

func (v slot) create(ctx context.Context, o *op, recipient Recipient, requestID, digest string) (string, error) {
	if err := validateOption(v.option, recipient.Representation != ""); err != nil {
		return "", err
	}
	if err := v.lockStep(ctx, o.db, recipient.Patient); err != nil {
		return "", err
	}
	if err := v.prepare(ctx, o, v.doctor, recipient, ""); err != nil {
		return "", err
	}
	var uid string
	err := o.db.QueryRow(ctx, `INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,
		created_by,account_id,created_by_account_id,request_id,request_hash,representation_id,
		service_id,service_code,service_version,service_name,price_kopecks,currency,duration_minutes,procedure_step_id)
		VALUES(NULLIF($1,'')::uuid,$2,$3,$4,$5,'BOOKED',NULLIF($6,'')::uuid,
			CASE WHEN $10='' THEN NULLIF($7,'')::uuid END,NULLIF($7,'')::uuid,$8,$9,NULLIF($10,'')::uuid,
			(SELECT id FROM medical_service WHERE code=$11),NULLIF($11,''),NULLIF($12,''),NULLIF($13,''),
			CASE WHEN $11<>'' THEN $14::bigint END,NULLIF($15,''),NULLIF($16::int,0),NULLIF($17,'')::uuid)
		RETURNING id`, recipient.Patient, v.doctor, v.schedule, v.start, v.end, o.actor, recipient.Account, requestID, digest,
		recipient.Representation, v.service.GetCode(), v.service.GetVersion(), v.service.GetDisplayName(),
		v.service.GetPriceKopecks(), v.service.GetCurrency(), v.service.GetDurationMinutes(), v.step).Scan(&uid)
	if err == nil && v.step != "" {
		err = advanceStep(ctx, o.db, uid)
	}
	return uid, err
}

func (v slot) move(ctx context.Context, o *op, uid, old, patient, status string) error {
	public := v.schedule == ""
	if err := v.prepare(ctx, o, old, Recipient{Patient: patient}, uid); err != nil {
		return err
	}
	if err := editableBooking(status); err != nil {
		return err
	}
	tag, err := o.db.Exec(ctx, `UPDATE appointment SET doctor_id=$2,schedule_id=$3,starts_at=$4,ends_at=$5,version=version+1
		WHERE id=$1 AND (NOT $6 OR starts_at > clock_timestamp())`, uid, v.doctor, v.schedule, v.start, v.end, public)
	if err == nil && tag.RowsAffected() == 0 {
		return state("Время записи уже наступило")
	}
	if err == nil && v.step != "" {
		err = advanceStep(ctx, o.db, uid)
	}
	return err
}

func cancelBooking(ctx context.Context, db pgx.Tx, uid, reason string, public bool) error {
	var step bool
	err := db.QueryRow(ctx, `UPDATE appointment SET status='CANCELLED',cancel_reason=$2,version=version+1
		WHERE id=$1 AND (NOT $3 OR starts_at > clock_timestamp()) RETURNING procedure_step_id IS NOT NULL`, uid, reason, public).Scan(&step)
	if errors.Is(err, pgx.ErrNoRows) {
		return state("Время записи уже наступило")
	}
	if err == nil && step {
		return advanceStep(ctx, db, uid)
	}
	return err
}
