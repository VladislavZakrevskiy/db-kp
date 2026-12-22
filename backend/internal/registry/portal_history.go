package registry

import (
	"context"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

// A verified chart includes telephone bookings. Assigning a chart to a single
// online booking does not grant access to the rest of that chart.
const visitScopeSQL = `(x.patient_id = nullif($2,'')::uuid OR
  (x.account_id = $1 AND (x.patient_id IS NULL OR
     ($2 = '' AND NOT EXISTS (
         SELECT 1 FROM patient_account_link l
         WHERE l.account_id = $1 AND l.patient_id = x.patient_id
           AND l.status IN ('revoked','suspended'))))))`

const myAppointmentsSQL = `
SELECT x.id::text, d.public_key::text, d.full_name, coalesce(d.specialty,''),
       x.starts_at, x.ends_at, x.status, x.version::text, x.patient_id IS NULL,
       CASE WHEN $8 THEN NULL
            WHEN $7 THEN ` + bookedServiceSQL + `
            WHEN x.account_id=$1 AND NOT EXISTS (
              SELECT FROM appointment a WHERE a.id=x.id AND a.procedure_step_id IS NOT NULL
            ) THEN x.service
            ELSE x.service - ARRAY['code','display_name','version'] END,
       CASE WHEN $7 AND NOT $8 AND x.patient_id=nullif($2,'')::uuid THEN
         (SELECT performed_at FROM service_performance WHERE appointment_id=x.id ORDER BY version DESC LIMIT 1) END
FROM v_appointment_register x JOIN staff d ON d.id=x.doctor_id
WHERE ` + visitScopeSQL + `
  AND ($3::uuid IS NULL OR x.id = $3)
  AND (NOT $8 OR EXISTS (
    SELECT FROM encounter e
    WHERE e.appointment_id=x.id AND e.closed_at IS NOT NULL AND (
      EXISTS (SELECT FROM record_version v JOIN patient_publication p ON p.record_id=v.id
              WHERE v.encounter_id=e.id AND p.patient_id=x.patient_id)
      OR EXISTS (SELECT FROM procedure_course c JOIN patient_publication p ON p.course_id=c.id
                 WHERE c.encounter_id=e.id AND c.patient_id=x.patient_id AND p.patient_id=x.patient_id)
    )
  ))
  AND ($4::timestamptz IS NULL OR (x.starts_at,x.id) > ($4,$5::uuid))
ORDER BY x.starts_at,x.id LIMIT $6`

func VisitID(name string) (string, error) {
	return id(name, "appointments")
}

// Recipient is resolved and authorized by the caller in the same transaction.
type Recipient struct {
	Account, Patient, Representation, Version string
	Medical, MedicalOnly                      bool
}

func (r Recipient) owner() any {
	if r.Representation != "" {
		return nil
	}
	return r.Account
}

func (r Recipient) validate(ctx context.Context, db pgx.Tx, permission string) error {
	if r.MedicalOnly && (!r.Medical || r.Representation == "" || permission != "") {
		return denied()
	}
	if r.Representation == "" {
		return nil
	}
	if !validUUID(r.Patient) || !validUUID(r.Representation) || !present(r.Version) {
		return denied()
	}
	// The caller locks the authority. Recheck its lifetime and action before
	// serving a stored receipt or disclosing the performed time.
	var allowed bool
	err := db.QueryRow(ctx, `SELECT EXISTS (
		SELECT FROM patient_representative r JOIN patient p ON p.id=r.patient_id
		WHERE r.id=$1 AND r.account_id=$2 AND r.patient_id=$3 AND r.version::text=$4 AND r.status='ACTIVE'
		AND r.valid_from<=clock_timestamp() AND r.valid_until>clock_timestamp()
		AND p.birth_date+interval '18 years' > (clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date
		AND EXISTS (SELECT FROM representation_permission WHERE representation_id=r.id
			AND (permission=$5 OR ($5='' AND ($7 OR permission IN ('BOOK','MANAGE')))))
		AND (NOT $6 OR EXISTS (SELECT FROM representation_permission WHERE representation_id=r.id AND permission='MEDICAL'))
	)`, r.Representation, r.Account, r.Patient, r.Version, permission, r.Medical, r.MedicalOnly).Scan(&allowed)
	if err != nil {
		return err
	}
	if !allowed {
		return denied()
	}
	return nil
}

func MyAppointments(ctx context.Context, db pgx.Tx, recipient Recipient, uid string, page *pb.ListMyAppointmentsRequest) (*pb.ListMyAppointmentsResponse, error) {
	if err := recipient.validate(ctx, db, ""); err != nil {
		return nil, err
	}
	p, err := dbread.ParsePage(page.GetPageSize(), page.GetPageToken(), true)
	if err != nil {
		return nil, err
	}
	var one, after, key any
	if uid != "" {
		one = uid
	}
	if p.ID != "" {
		after, key = p.Time, p.ID
	}
	rows, err := db.Query(ctx, myAppointmentsSQL, recipient.owner(), recipient.Patient, one, after, key,
		p.Limit+1, recipient.Medical, recipient.MedicalOnly)
	if err != nil {
		return nil, err
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (*pb.MyAppointment, error) {
		var a pb.MyAppointment
		var start, end time.Time
		var service []byte
		var performed *time.Time
		if err := row.Scan(&a.Name, &a.PublicKey, &a.DoctorFullName, &a.Specialty,
			&start, &end, &a.Status, &a.Etag, &a.NeedsVerification, &service, &performed); err != nil {
			return nil, err
		}
		if service != nil {
			a.Service = new(pb.BookedService)
			if err := protojson.Unmarshal(service, a.Service); err != nil {
				return nil, err
			}
		}
		a.PerformedAt = performedAt(performed)
		a.Name = "appointments/" + a.Name
		a.StartsAt, a.EndsAt = start.UTC().Format(time.RFC3339Nano), end.UTC().Format(time.RFC3339Nano)
		return &a, nil
	})
	if err != nil {
		return nil, err
	}
	if uid != "" && len(items) == 0 {
		return nil, denied()
	}
	items, next := dbread.Trim(items, p, func(m proto.Message) (string, string) {
		a := m.(*pb.MyAppointment)
		return a.StartsAt, strings.TrimPrefix(a.Name, "appointments/")
	})
	return &pb.ListMyAppointmentsResponse{Items: items, NextPageToken: next}, nil
}

// Only load events for appointments already selected in the same snapshot.
func VisitEvents(ctx context.Context, db pgx.Tx, account string, ids []string, visits map[string]*pb.MyAppointment) error {
	rows, err := db.Query(ctx, `SELECT e.appointment_id::text, e.event, e.at,
		coalesce(e.actor_account_id=$1,false),e.old_starts_at,e.new_starts_at
		FROM appointment_event e JOIN appointment a ON a.id=e.appointment_id
		WHERE e.appointment_id=ANY($2::text[]::uuid[]) AND (
			a.account_id=$1 OR EXISTS (SELECT FROM patient_account_link l
				WHERE l.patient_id=a.patient_id AND l.account_id=$1 AND l.status='active')
			OR EXISTS (SELECT FROM patient_representative r JOIN representation_permission p ON p.representation_id=r.id
				WHERE r.account_id=$1 AND r.patient_id=a.patient_id AND r.status='ACTIVE'
				AND r.valid_from<=clock_timestamp() AND r.valid_until>clock_timestamp() AND p.permission IN ('BOOK','MANAGE')))
		ORDER BY e.appointment_id,e.at,e.id`, account, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var uid string
		var at time.Time
		var old, start *time.Time
		e := &pb.VisitEvent{}
		if err := rows.Scan(&uid, &e.Action, &at, &e.ByMe, &old, &start); err != nil {
			return err
		}
		e.OccurredAt = at.UTC().Format(time.RFC3339Nano)
		if old != nil && e.Action == "RESCHEDULED" {
			e.PreviousStartsAt = old.UTC().Format(time.RFC3339Nano)
		}
		if start != nil {
			e.StartsAt = start.UTC().Format(time.RFC3339Nano)
		}
		a := visits[uid]
		a.Events = append(a.Events, e)
		a.UpdatedAt = e.OccurredAt
	}
	return rows.Err()
}
