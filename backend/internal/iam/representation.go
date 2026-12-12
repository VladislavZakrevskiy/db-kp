package iam

import (
	"context"
	"errors"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/emptypb"
)

func (s *Service) BeginRepresentation(ctx context.Context, token string, r *emptypb.Empty) (*pb.LinkTicket, error) {
	if err := s.limitPortal(ctx, "BeginRepresentation", token); err != nil {
		return nil, err
	}
	return portal(ctx, s, token, "BeginRepresentation", func(o *portalOp) (*pb.LinkTicket, error) {
		var session string
		var version int
		var expires time.Time
		err := o.db.QueryRow(ctx, `SELECT s.id,a.version,s.expires_at FROM portal_session s JOIN portal_account a ON a.id=s.account_id
			WHERE s.token_hash=$1 AND `+adultAccount, digest(token)).Scan(&session, &version, &expires)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, state("Укажите дату рождения совершеннолетнего представителя")
		}
		if err != nil {
			return nil, err
		}
		return o.issueTicket(ctx, s.secret, "CreateRepresentationTicket", session, version, expires)
	})
}

func representationPeriod(r *pb.GrantRepresentationRequest) (time.Time, time.Time, error) {
	start, e1 := time.Parse(time.RFC3339Nano, r.ValidFrom)
	end, e2 := time.Parse(time.RFC3339Nano, r.ValidUntil)
	if e1 != nil || e2 != nil || start.Nanosecond()%1000 != 0 || end.Nanosecond()%1000 != 0 || !start.Before(end) {
		return start, end, invalid("Укажите период полномочий в RFC3339 с точностью до микросекунд")
	}
	return start, end, nil
}

func validPermissions(permissions []string) bool {
	if len(permissions) == 0 || len(permissions) > 3 {
		return false
	}
	seen := map[string]bool{}
	for _, p := range permissions {
		if seen[p] || (p != "BOOK" && p != "MANAGE" && p != "MEDICAL") {
			return false
		}
		seen[p] = true
	}
	return true
}

func (s *Service) GrantRepresentation(ctx context.Context, token string, r *pb.GrantRepresentationRequest) (*pb.Representation, error) {
	return run(ctx, s, token, "GrantRepresentation", tx.Command, r, (*op).grantRepresentation)
}

func (o *op) grantRepresentation(ctx context.Context, r *pb.GrantRepresentationRequest) (*pb.Representation, error) {
	out := new(pb.Representation)
	replay, err := o.familyCommand(ctx, r.RequestId, "patient_representative", r, out, func() (string, error) {
		patient, err := id(r.Patient, "patients")
		if err != nil {
			return "", err
		}
		if !present(r.BasisRef) || !validPermissions(r.Permissions) {
			return "", invalid("Укажите основание и неповторяющиеся права BOOK, MANAGE или MEDICAL")
		}
		start, end, err := representationPeriod(r)
		if err != nil {
			return "", err
		}
		key, version, err := parseTicket(o.secret, r.Ticket)
		if err != nil {
			return "", err
		}
		var account string
		err = o.db.QueryRow(ctx, `SELECT a.id FROM audit_entry e JOIN portal_session s ON s.id=e.entity_id AND s.account_id=e.actor_account_id
			JOIN portal_account a ON a.id=s.account_id WHERE e.id=$1 AND e.action='CreateRepresentationTicket'
			AND e.entity_type='portal_session' AND e.outcome='SUCCESS' AND a.version=$2 AND `+adultAccount+` FOR UPDATE OF a`, key, version).Scan(&account)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", state("Запросите новый номер представителя")
		}
		if err != nil {
			return "", err
		}
		var eligible bool
		err = o.db.QueryRow(ctx, `SELECT `+minorChart+` AND $2::timestamptz < ((p.birth_date+interval '18 years') AT TIME ZONE 'Europe/Moscow')
			FROM patient p WHERE p.id=$1 FOR UPDATE`, patient, start).Scan(&eligible)
		if err != nil {
			return "", err
		}
		if !eligible {
			return "", state("Требуется проверенная карта несовершеннолетнего")
		}
		// Validate the session and both deadlines after waiting for the chart.
		var uid string
		err = o.db.QueryRow(ctx, `INSERT INTO patient_representative(account_id,patient_id,ticket_id,basis_ref,verified_by,valid_from,valid_until)
			SELECT $1,$2,e.id,$4,$5,$6,$7 FROM audit_entry e JOIN portal_session s ON s.id=e.entity_id
			WHERE e.id=$3 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
			AND e.event_at+interval '10 minutes'>clock_timestamp() AND $7::timestamptz>clock_timestamp()
			ON CONFLICT DO NOTHING RETURNING id`, account, patient, key, strings.TrimSpace(r.BasisRef), o.actor, start, end).Scan(&uid)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", state("Проверьте срок, номер и действующие полномочия этой пары")
		}
		if err != nil {
			return "", err
		}
		if _, err = o.db.Exec(ctx, `INSERT INTO representation_permission(representation_id,permission) SELECT $1,unnest($2::text[])`, uid, r.Permissions); err != nil {
			return "", err
		}
		return uid, o.readRepresentation(ctx, uid, out)
	})
	if err != nil {
		return nil, err
	}
	if replay {
		// A receipt is not evidence that a previous grant is still in force.
		uid, err := id(out.Name, "representations")
		if err != nil {
			return nil, err
		}
		var active bool
		err = o.db.QueryRow(ctx, `SELECT `+usableAuthority+` FROM patient_representative r JOIN patient p ON p.id=r.patient_id
			JOIN portal_account a ON a.id=r.account_id WHERE r.id=$1 FOR SHARE OF r`, uid).Scan(&active)
		if err != nil {
			return nil, err
		}
		if !active {
			return nil, state("Основание больше не действует")
		}
	}
	return out, nil
}

func (s *Service) ChangeRepresentation(ctx context.Context, token string, r *pb.ChangeRepresentationRequest) (*pb.Representation, error) {
	return run(ctx, s, token, "ChangeRepresentation", tx.Command, r, (*op).changeRepresentation)
}

func (o *op) changeRepresentation(ctx context.Context, r *pb.ChangeRepresentationRequest) (*pb.Representation, error) {
	out := new(pb.Representation)
	replay, err := o.familyCommand(ctx, r.RequestId, "patient_representative", r, out, func() (string, error) {
		uid, err := id(r.Name, "representations")
		if err != nil {
			return "", err
		}
		if !present(r.Reason) || (r.Status != "SUSPENDED" && r.Status != "REVOKED") {
			return "", invalid("Укажите причину и статус SUSPENDED или REVOKED")
		}
		var version int
		var status string
		if err = o.db.QueryRow(ctx, `SELECT version,status FROM patient_representative WHERE id=$1 FOR UPDATE`, uid).Scan(&version, &status); err != nil {
			return "", err
		}
		if err = checkTag(r.Etag, version); err != nil {
			return "", err
		}
		if status == "REVOKED" || status == r.Status {
			return "", state("Недопустимое изменение основания")
		}
		_, err = o.db.Exec(ctx, `UPDATE patient_representative SET status=$2,version=version+1,changed_by=$3,changed_at=clock_timestamp(),reason=$4 WHERE id=$1`, uid, r.Status, o.actor, strings.TrimSpace(r.Reason))
		if err != nil {
			return "", err
		}
		return uid, o.readRepresentation(ctx, uid, out)
	})
	if err == nil && replay {
		uid, e := id(r.Name, "representations")
		if e != nil {
			return nil, e
		}
		err = o.readRepresentation(ctx, uid, out)
	}
	return out, err
}

const representationSelect = `SELECT 'representations/'||r.id,'patients/'||r.patient_id,p.full_name,r.basis_ref,
 r.valid_from,r.valid_until,` + permissionList + `,r.status,r.version::text
 FROM patient_representative r JOIN patient p ON p.id=r.patient_id `

func scanRepresentation(row pgx.Row, out *pb.Representation) error {
	var start, end time.Time
	if err := row.Scan(&out.Name, &out.Patient, &out.DisplayName, &out.BasisRef, &start, &end, &out.Permissions, &out.Status, &out.Etag); err != nil {
		return err
	}
	out.ValidFrom = start.UTC().Format(time.RFC3339Nano)
	out.ValidUntil = end.UTC().Format(time.RFC3339Nano)
	return nil
}

func (o *op) readRepresentation(ctx context.Context, uid string, out *pb.Representation) error {
	return scanRepresentation(o.db.QueryRow(ctx, representationSelect+`WHERE r.id=$1`, uid), out)
}

func (s *Service) ListRepresentations(ctx context.Context, token string, r *pb.ListRepresentationsRequest) (*pb.ListRepresentationsResponse, error) {
	return run(ctx, s, token, "ListRepresentations", tx.Query, r, (*op).listRepresentations)
}

func (o *op) listRepresentations(ctx context.Context, r *pb.ListRepresentationsRequest) (*pb.ListRepresentationsResponse, error) {
	patient, err := o.registrarPatient(r.Patient)
	if err != nil {
		return nil, err
	}
	rows, err := o.db.Query(ctx, representationSelect+`WHERE r.patient_id=$1 ORDER BY r.valid_from DESC,r.id`, patient)
	if err != nil {
		return nil, err
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (*pb.Representation, error) {
		out := new(pb.Representation)
		return out, scanRepresentation(row, out)
	})
	if err != nil {
		return nil, err
	}
	return &pb.ListRepresentationsResponse{Items: items}, o.journal.Success(ctx, o.db, o.actor, o.method, "patient", patient, "", "", "")
}
