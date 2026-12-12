package iam

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"strconv"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/emptypb"
)

// Only a keyed fingerprint goes into the issuance journal. Its primary key
// also becomes the challenge ID so one ticket cannot authorize two issuances.
func ticketID(secret []byte, ticket string) uuid.UUID {
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte("portal-link:" + ticket))
	return uuid.UUID(mac.Sum(nil)[:16])
}

func parseTicket(secret []byte, ticket string) (uuid.UUID, int, error) {
	ticket = strings.ToUpper(strings.TrimSpace(ticket))
	key, suffix, ok := strings.Cut(ticket, "-")
	version, err := strconv.Atoi(suffix)
	if !ok || len(key) != 12 || err != nil || version < 1 || version > 2147483647 {
		return uuid.Nil, 0, invalid("Неверный номер сверки")
	}
	return ticketID(secret, ticket), version, nil
}

func (s *Service) BeginChartLink(ctx context.Context, bearer string, r *emptypb.Empty) (*pb.LinkTicket, error) {
	if err := s.limitPortal(ctx, "BeginChartLink", bearer); err != nil {
		return nil, err
	}
	return portal(ctx, s, bearer, "BeginChartLink", func(o *portalOp) (*pb.LinkTicket, error) {
		if o.patient != "" {
			return nil, state("Карта уже подключена")
		}
		var session string
		var version int
		var expires time.Time
		err := o.db.QueryRow(ctx, `SELECT s.id,a.version,s.expires_at
			FROM portal_session s JOIN portal_account a ON a.id=s.account_id WHERE s.token_hash=$1
			AND NOT EXISTS (SELECT FROM patient_account_link WHERE account_id=a.id AND status='suspended')`, digest(bearer)).Scan(&session, &version, &expires)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, state("Связь приостановлена. Обратитесь в регистратуру")
		}
		if err != nil {
			return nil, err
		}
		return o.issueTicket(ctx, s.secret, "CreateLinkTicket", session, version, expires)
	})
}

func (o *portalOp) issueTicket(ctx context.Context, secret []byte, action, session string, version int, expires time.Time) (*pb.LinkTicket, error) {
	ticket := rand.Text()[:12] + "-" + strconv.Itoa(version)
	err := o.db.QueryRow(ctx, `INSERT INTO audit_entry(id,actor_account_id,action,entity_type,entity_id,outcome,event_at)
		VALUES($1,$2,$5,'portal_session',$3,'SUCCESS',clock_timestamp())
		RETURNING least($4::timestamptz,event_at+interval '10 minutes')`, ticketID(secret, ticket), o.account, session, expires, action).Scan(&expires)
	if err != nil {
		return nil, err
	}
	return &pb.LinkTicket{Ticket: ticket, ExpiresAt: expires.UTC().Format(time.RFC3339)}, nil
}

// Call with the account locked. Serialize competing accounts on the chart and
// bind the challenge to both versions so edits require a fresh verification.
func linkVersions(ctx context.Context, db pgx.Tx, account, patient string) (string, error) {
	var versions string
	var eligible bool
	err := db.QueryRow(ctx, `SELECT a.version::text||':'||p.version::text,
		(p.birth_date+interval '18 years')::date<=(now() AT TIME ZONE 'Europe/Moscow')::date
		AND (a.birth_date IS NULL OR a.birth_date=p.birth_date)
		FROM patient p CROSS JOIN portal_account a WHERE p.id=$1 AND a.id=$2 FOR UPDATE OF p`, patient, account).Scan(&versions, &eligible)
	if err != nil {
		return "", err
	}
	var blocked bool
	err = db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM patient_account_link WHERE (account_id=$1 OR patient_id=$2) AND status IN ('active','suspended'))`, account, patient).Scan(&blocked)
	if err != nil {
		return "", err
	}
	if blocked || !eligible {
		return "", state("Подключение невозможно. Требуется сверка в регистратуре")
	}
	return versions, nil
}

func (s *Service) ConfirmChartLink(ctx context.Context, bearer string, r *pb.ConfirmChartLinkRequest) (*pb.PortalProfile, error) {
	if err := s.limitPortal(ctx, "ConfirmChartLink", bearer); err != nil {
		return nil, err
	}
	return portal(ctx, s, bearer, "ConfirmChartLink", func(o *portalOp) (*pb.PortalProfile, error) {
		var challenge, patient, registrar string
		// 022 stores the verifier on the final link only. The issuance audit
		// identifies the employee who verified this exact challenge in person.
		err := o.db.QueryRow(ctx, `SELECT c.id,c.patient_id,s.id FROM portal_challenge c
			JOIN audit_entry e ON e.entity_id=c.id AND e.entity_type='portal_challenge' AND e.action='IssuePortalCode' AND e.outcome='SUCCESS'
			JOIN staff s ON s.id=e.actor_id AND s.active AND s.role='registrar'
			WHERE c.account_id=$1 AND c.kind='link' AND c.used_at IS NULL AND c.expires_at>clock_timestamp() FOR SHARE OF s`, o.account).Scan(&challenge, &patient, &registrar)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, denied()
		}
		if err != nil {
			return nil, err
		}
		// Match registry.slot.prepare: appointment before chart. A past BOOKED
		// row can still be moved into the future by the registrar.
		if _, err = o.db.Exec(ctx, `SELECT id FROM appointment WHERE account_id=$1
			AND status='BOOKED' ORDER BY id FOR UPDATE`, o.account); err != nil {
			return nil, err
		}
		versions, err := linkVersions(ctx, o.db, o.account, patient)
		if err != nil {
			return nil, err
		}
		code := strings.ToUpper(strings.TrimSpace(r.Code))
		result, err := o.db.Exec(ctx, `UPDATE portal_challenge SET used_at=clock_timestamp() WHERE id=$1 AND code_hash=$2 AND used_at IS NULL AND expires_at>clock_timestamp()`, challenge, digest(versions+":"+code))
		if err != nil {
			return nil, err
		}
		if result.RowsAffected() != 1 {
			return nil, denied()
		}
		if err = o.checkBookings(ctx, patient); err != nil {
			return nil, err
		}
		var link string
		err = o.db.QueryRow(ctx, `INSERT INTO patient_account_link(account_id,patient_id,verified_by) VALUES($1,$2,$3) RETURNING id`, o.account, patient, registrar).Scan(&link)
		if err != nil {
			return nil, err
		}
		if _, err = o.db.Exec(ctx, `UPDATE portal_account SET version=version+1 WHERE id=$1`, o.account); err != nil {
			return nil, err
		}
		if _, err = o.db.Exec(ctx, `INSERT INTO audit_entry(actor_account_id,action,entity_type,entity_id,outcome) VALUES($1,'ActivateChartLink','patient_account_link',$2,'SUCCESS')`, o.account, link); err != nil {
			return nil, err
		}
		return o.profile(ctx)
	})
}

// Only the registrar may assign a chart (appointment_identity_guard). Never
// infer a recipient from authorship or turn a disputed booking into chart access.
func (o *portalOp) checkBookings(ctx context.Context, patient string) error {
	var conflict, unverified bool
	err := o.db.QueryRow(ctx, `WITH bookings AS MATERIALIZED (
		SELECT id,patient_id,starts_at,ends_at FROM appointment WHERE account_id=$1 AND status='BOOKED'
		AND ends_at>statement_timestamp())
		SELECT EXISTS(SELECT FROM bookings b JOIN appointment a ON a.patient_id=$2 AND a.id<>b.id AND a.status<>'CANCELLED'
		 AND tstzrange(a.starts_at,a.ends_at,'[)') && tstzrange(b.starts_at,b.ends_at,'[)')),
		 EXISTS(SELECT FROM bookings WHERE patient_id IS DISTINCT FROM $2::uuid)`, o.account, patient).Scan(&conflict, &unverified)
	if err != nil {
		return err
	}
	if conflict {
		return state("Записи пересекаются. Согласуйте перенос или отмену в регистратуре")
	}
	if unverified {
		return state("Сначала сверьте карту будущей записи в регистратуре")
	}
	return nil
}
