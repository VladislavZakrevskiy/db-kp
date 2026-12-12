package iam

import (
	"context"
	"crypto/rand"
	"errors"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/emptypb"
)

func (o *op) registrarPatient(name string) (string, error) {
	if err := o.allow("registrar"); err != nil {
		return "", err
	}
	return id(name, "patients")
}

func (s *Service) GetChartLink(ctx context.Context, bearer string, r *pb.GetChartLinkRequest) (*pb.ChartLink, error) {
	return run(ctx, s, bearer, "GetChartLink", tx.Query, r, func(o *op, c context.Context, r *pb.GetChartLinkRequest) (*pb.ChartLink, error) {
		patient, err := o.registrarPatient(r.Name)
		if err != nil {
			return nil, err
		}
		link := new(pb.ChartLink)
		err = o.db.QueryRow(c, `SELECT coalesce(a.login,''),coalesce(l.status,''),coalesce(l.id::text||':'||l.status,'')
			FROM patient p LEFT JOIN patient_account_link l ON l.patient_id=p.id AND l.status IN ('active','suspended')
			LEFT JOIN portal_account a ON a.id=l.account_id WHERE p.id=$1`, patient).Scan(&link.Login, &link.Status, &link.Etag)
		if err != nil {
			return nil, err
		}
		return link, o.journal.Success(c, o.db, o.actor, o.method, "patient", patient, "", "", "")
	})
}

func (s *Service) IssuePortalCode(ctx context.Context, bearer string, r *pb.IssuePortalCodeRequest) (*pb.PortalCode, error) {
	if err := s.limitPortal(ctx, "IssuePortalCode", bearer+":"+r.Name); err != nil {
		return nil, err
	}
	return run(ctx, s, bearer, "IssuePortalCode", tx.Command, r, (*op).issuePortalCode)
}

func (o *op) issuePortalCode(ctx context.Context, r *pb.IssuePortalCodeRequest) (*pb.PortalCode, error) {
	patient, err := o.registrarPatient(r.Name)
	if err != nil {
		return nil, err
	}
	var account, login, hash string
	var chart any
	var ticket *uuid.UUID
	code := rand.Text()
	kind := "link"
	if r.Recovery {
		if r.Ticket != "" {
			return nil, invalid("Для восстановления номер сверки не нужен")
		}
		kind = "recovery"
		err = o.db.QueryRow(ctx, `SELECT a.id,a.login FROM patient_account_link l JOIN portal_account a ON a.id=l.account_id
			WHERE l.patient_id=$1 AND l.status='active' AND a.active FOR UPDATE OF a,l`, patient).Scan(&account, &login)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, state("Восстановление требует действующей связи с картой")
		}
		if err != nil {
			return nil, err
		}
		hash = digest(code)
	} else {
		key, version, err := parseTicket(o.secret, r.Ticket)
		if err != nil {
			return nil, err
		}
		ticket = &key
		err = o.db.QueryRow(ctx, `SELECT a.id,a.login FROM audit_entry e
			JOIN portal_session s ON s.id=e.entity_id AND s.account_id=e.actor_account_id
			JOIN portal_account a ON a.id=s.account_id
			WHERE e.id=$1 AND e.action='CreateLinkTicket' AND e.entity_type='portal_session' AND e.outcome='SUCCESS'
			AND a.active AND a.version=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
			AND e.event_at+interval '10 minutes'>clock_timestamp() FOR UPDATE OF a,s`, key, version).Scan(&account, &login)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, state("Запросите новый номер сверки")
		}
		if err != nil {
			return nil, err
		}
		versions, err := linkVersions(ctx, o.db, account, patient)
		if err != nil {
			return nil, err
		}
		chart = patient
		code = code[:12]
		hash = digest(versions + ":" + code)
		// A second verification of this chart also supersedes any code
		// mistakenly handed out for a different account.
		if _, err = o.db.Exec(ctx, `UPDATE portal_challenge SET used_at=clock_timestamp() WHERE patient_id=$1 AND kind='link' AND used_at IS NULL`, patient); err != nil {
			return nil, err
		}
	}
	if err = invalidateCodes(ctx, o.db, account, kind); err != nil {
		return nil, err
	}
	var challenge string
	var until time.Time
	// Recheck expiry after any lock waits. A replay rolls back invalidation of
	// the previous code, including when two registrars submit the same ticket.
	err = o.db.QueryRow(ctx, `INSERT INTO portal_challenge(id,account_id,kind,code_hash,patient_id,expires_at)
		SELECT coalesce($5::uuid,gen_random_uuid()),$1,$2,$3,$4,clock_timestamp()+interval '10 minutes'
		WHERE $5 IS NULL OR EXISTS (SELECT FROM audit_entry e JOIN portal_session s ON s.id=e.entity_id
			WHERE e.id=$5 AND e.event_at+interval '10 minutes'>clock_timestamp()
			AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp())
		ON CONFLICT (id) DO NOTHING RETURNING id,expires_at`, account, kind, hash, chart, ticket).Scan(&challenge, &until)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, state("Запросите новый номер сверки")
	}
	if err != nil {
		return nil, err
	}
	if err = o.journal.Success(ctx, o.db, o.actor, o.method, "portal_challenge", challenge, "", "", ""); err != nil {
		return nil, err
	}
	return &pb.PortalCode{Code: code, ExpiresAt: until.UTC().Format(time.RFC3339), Login: login}, nil
}

func (s *Service) RevokeChartLink(ctx context.Context, bearer string, r *pb.RevokeChartLinkRequest) (*emptypb.Empty, error) {
	return run(ctx, s, bearer, "RevokeChartLink", tx.Command, r, (*op).revokeChartLink)
}

func (o *op) revokeChartLink(ctx context.Context, r *pb.RevokeChartLinkRequest) (*emptypb.Empty, error) {
	patient, err := o.registrarPatient(r.Name)
	if err != nil {
		return nil, err
	}
	if !present(r.Reason) || !present(r.Etag) {
		return nil, invalid("Укажите причину и etag связи")
	}
	var link, account, status string
	err = o.db.QueryRow(ctx, `SELECT l.id,a.id,l.status FROM patient_account_link l JOIN portal_account a ON a.id=l.account_id
		WHERE l.patient_id=$1 AND l.status IN ('active','suspended') FOR UPDATE OF a,l`, patient).Scan(&link, &account, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, stale()
	}
	if err != nil {
		return nil, err
	}
	if r.Etag != link+":"+status {
		return nil, stale()
	}
	next := "revoked"
	if r.Suspend {
		if status != "active" {
			return nil, state("Связь уже приостановлена")
		}
		next = "suspended"
	}
	if _, err = o.db.Exec(ctx, `UPDATE patient_account_link SET status=$2 WHERE id=$1`, link, next); err != nil {
		return nil, err
	}
	if _, err = o.db.Exec(ctx, `UPDATE portal_account SET version=version+1 WHERE id=$1`, account); err != nil {
		return nil, err
	}
	if err = revokeSessions(ctx, o.db, account, ""); err != nil {
		return nil, err
	}
	// A recovery through a mistaken link may already have rotated the
	// permanent code. Neither that code nor a pending challenge is trusted.
	if err = invalidateCodes(ctx, o.db, account, ""); err != nil {
		return nil, err
	}
	if err = o.journal.Success(ctx, o.db, o.actor, o.method, "patient_account_link", link, "", "", strings.TrimSpace(r.Reason)); err != nil {
		return nil, err
	}
	return &emptypb.Empty{}, nil
}
