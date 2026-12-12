package iam

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"time"
	"unicode"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"
	"google.golang.org/protobuf/types/known/emptypb"
)

func digest(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}

// PortalActor serializes commands on the account before reading the current
// session and link. A waiter must see revocations committed while it waited.
func PortalActor(ctx context.Context, db pgx.Tx, bearer string, lock bool) (accountID, patientID string, err error) {
	if bearer == "" {
		return "", "", unauth()
	}
	hash := digest(bearer)
	if lock {
		err = db.QueryRow(ctx, `SELECT a.id FROM portal_account a JOIN portal_session s ON s.account_id=a.id
			WHERE s.token_hash=$1 AND a.active AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
			FOR UPDATE OF a`, hash).Scan(&accountID)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", "", unauth()
		}
		if err != nil {
			return "", "", err
		}
	}
	err = db.QueryRow(ctx, `SELECT a.id,coalesce(l.patient_id::text,'') FROM portal_session s
		JOIN portal_account a ON a.id=s.account_id LEFT JOIN patient_account_link l ON l.account_id=a.id AND l.status='active'
		WHERE s.token_hash=$1 AND a.active AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()`, hash).Scan(&accountID, &patientID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", unauth()
	}
	if err != nil {
		return "", "", err
	}
	return accountID, patientID, nil
}

type portalOp struct {
	db               pgx.Tx
	account, patient string
}

// Attempts are reserved before acquiring a transaction connection. A failed
// command must not roll back its own rate limit or wait for a second connection.
func (s *Service) limitPortal(ctx context.Context, action, key string) error {
	return (&op{pool: s.pool}).reserveLogin(ctx, "portal:"+action+":"+digest(key), "", action == "RegisterAccount")
}

func portal[T any](ctx context.Context, s *Service, bearer, action string, fn func(*portalOp) (*T, error)) (*T, error) {
	var out *T
	runner := tx.Runner{Pool: s.pool, Action: action, Mode: tx.SignIn, Classify: s.classify,
		OnDenied: func(c context.Context, account, action string) error {
			_, err := s.pool.Exec(c, `INSERT INTO audit_entry(actor_account_id,action,entity_type,outcome) VALUES(nullif($1,'')::uuid,$2,'access','DENIED')`, account, action)
			return err
		},
	}
	err := runner.Run(ctx, func(t *tx.Op) error {
		o := &portalOp{db: t.DB}
		var err error
		switch action {
		case "RegisterAccount", "LoginAccount", "RecoverAccount":
		default:
			o.account, o.patient, err = PortalActor(ctx, t.DB, bearer, action != "GetMyProfile" && action != "ListMyProfiles")
			if err != nil {
				return err
			}
			t.Actor = o.account
		}
		out, err = fn(o)
		if err != nil {
			return err
		}
		_, err = t.DB.Exec(ctx, `INSERT INTO audit_entry(actor_account_id,action,entity_type,entity_id,outcome)
			VALUES($1,$2,'portal_account',$1,'SUCCESS')`, o.account, action)
		return err
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

func portalLogin(login string) string {
	key := strings.ToLower(strings.TrimSpace(login))
	if len(key) > loginMaxLen || strings.IndexFunc(key, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) >= 0 {
		return ""
	}
	return key
}

func (s *Service) RegisterAccount(ctx context.Context, bearer string, r *pb.RegisterAccountRequest) (*pb.PortalSession, error) {
	login := portalLogin(r.Login)
	if login == "" {
		return nil, invalid("Укажите логин без пробелов")
	}
	if err := checkPassword(r.Password); err != nil {
		return nil, err
	}
	if err := s.limitPortal(ctx, "RegisterAccount", loginIP(ctx)); err != nil {
		return nil, err
	}
	hash, err := hashPassword(r.Password)
	if err != nil {
		return nil, err
	}
	return portal(ctx, s, bearer, "RegisterAccount", func(o *portalOp) (*pb.PortalSession, error) {
		err := o.db.QueryRow(ctx, `INSERT INTO portal_account(login,password_hash) VALUES($1,$2) RETURNING id`, login, hash).Scan(&o.account)
		if err != nil {
			return nil, err
		}
		return o.session(ctx, true)
	})
}

func (s *Service) LoginAccount(ctx context.Context, bearer string, r *pb.LoginRequest) (*pb.PortalSession, error) {
	login := portalLogin(r.Login)
	if err := s.limitPortal(ctx, "LoginAccount", login); err != nil {
		return nil, err
	}
	return portal(ctx, s, bearer, "LoginAccount", func(o *portalOp) (*pb.PortalSession, error) {
		var hash string
		err := o.db.QueryRow(ctx, `SELECT id,password_hash FROM portal_account WHERE login=$1 AND active FOR SHARE`, login).Scan(&o.account, &hash)
		if errors.Is(err, pgx.ErrNoRows) {
			_ = bcrypt.CompareHashAndPassword(unknownLoginHash, []byte(r.Password))
			return nil, unauth()
		}
		if err != nil {
			return nil, err
		}
		if len(r.Password) > passwordMaxLen || bcrypt.CompareHashAndPassword([]byte(hash), []byte(r.Password)) != nil {
			return nil, unauth()
		}
		if _, err = o.db.Exec(ctx, `DELETE FROM login_attempt WHERE login=$1 AND ip IS NULL`, "portal:LoginAccount:"+digest(login)); err != nil {
			return nil, err
		}
		return o.session(ctx, false)
	})
}

func (o *portalOp) session(ctx context.Context, rotate bool) (*pb.PortalSession, error) {
	profile, err := o.profile(ctx)
	if err != nil {
		return nil, err
	}
	out := &pb.PortalSession{Token: rand.Text(), Profile: profile}
	if rotate {
		out.RecoveryCode = rand.Text()
		if _, err = o.db.Exec(ctx, `INSERT INTO portal_challenge(account_id,kind,code_hash) VALUES($1,'recovery',$2)`, o.account, digest(out.RecoveryCode)); err != nil {
			return nil, err
		}
	}
	var expires time.Time
	err = o.db.QueryRow(ctx, `INSERT INTO portal_session(account_id,token_hash,expires_at) VALUES($1,$2,clock_timestamp()+interval '1 hour') RETURNING expires_at`, o.account, digest(out.Token)).Scan(&expires)
	out.ExpiresAt = expires.UTC().Format(time.RFC3339)
	return out, err
}

func revokeSessions(ctx context.Context, db pgx.Tx, account, tokenHash string) error {
	_, err := db.Exec(ctx, `UPDATE portal_session SET revoked_at=clock_timestamp() WHERE account_id=$1 AND revoked_at IS NULL AND ($2='' OR token_hash=$2)`, account, tokenHash)
	return err
}

func (s *Service) LogoutAccount(ctx context.Context, bearer string, r *pb.LogoutAccountRequest) (*emptypb.Empty, error) {
	return portal(ctx, s, bearer, "LogoutAccount", func(o *portalOp) (*emptypb.Empty, error) {
		hash := digest(bearer)
		if r.AllSessions {
			hash = ""
		}
		return &emptypb.Empty{}, revokeSessions(ctx, o.db, o.account, hash)
	})
}

func invalidateCodes(ctx context.Context, db pgx.Tx, account, kind string) error {
	_, err := db.Exec(ctx, `UPDATE portal_challenge SET used_at=clock_timestamp() WHERE account_id=$1 AND used_at IS NULL AND ($2='' OR kind=$2)`, account, kind)
	return err
}

func (o *portalOp) changePassword(ctx context.Context, password string) (*pb.PortalSession, error) {
	hash, err := hashPassword(password)
	if err != nil {
		return nil, err
	}
	if _, err = o.db.Exec(ctx, `UPDATE portal_account SET password_hash=$2,version=version+1 WHERE id=$1`, o.account, hash); err != nil {
		return nil, err
	}
	if err = revokeSessions(ctx, o.db, o.account, ""); err != nil {
		return nil, err
	}
	if err = invalidateCodes(ctx, o.db, o.account, ""); err != nil {
		return nil, err
	}
	return o.session(ctx, true)
}

func (s *Service) RecoverAccount(ctx context.Context, bearer string, r *pb.RecoverAccountRequest) (*pb.PortalSession, error) {
	login := portalLogin(r.Login)
	if err := checkPassword(r.NewPassword); err != nil {
		return nil, err
	}
	if err := s.limitPortal(ctx, "RecoverAccount", login); err != nil {
		return nil, err
	}
	return portal(ctx, s, bearer, "RecoverAccount", func(o *portalOp) (*pb.PortalSession, error) {
		err := o.db.QueryRow(ctx, `SELECT id FROM portal_account WHERE login=$1 AND active FOR UPDATE`, login).Scan(&o.account)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, unauth()
		}
		if err != nil {
			return nil, err
		}
		result, err := o.db.Exec(ctx, `UPDATE portal_challenge SET used_at=clock_timestamp() WHERE account_id=$1 AND kind='recovery' AND code_hash=$2
			AND used_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp())`, o.account, digest(strings.TrimSpace(r.Code)))
		if err != nil {
			return nil, err
		}
		if result.RowsAffected() != 1 {
			return nil, unauth()
		}
		return o.changePassword(ctx, r.NewPassword)
	})
}

func (s *Service) ChangeAccountPassword(ctx context.Context, bearer string, r *pb.ChangeAccountPasswordRequest) (*pb.PortalSession, error) {
	if err := checkPassword(r.NewPassword); err != nil {
		return nil, err
	}
	if err := s.limitPortal(ctx, "ChangeAccountPassword", bearer); err != nil {
		return nil, err
	}
	return portal(ctx, s, bearer, "ChangeAccountPassword", func(o *portalOp) (*pb.PortalSession, error) {
		var hash string
		if err := o.db.QueryRow(ctx, `SELECT password_hash FROM portal_account WHERE id=$1`, o.account).Scan(&hash); err != nil {
			return nil, err
		}
		if len(r.CurrentPassword) > passwordMaxLen || bcrypt.CompareHashAndPassword([]byte(hash), []byte(r.CurrentPassword)) != nil {
			return nil, unauth()
		}
		return o.changePassword(ctx, r.NewPassword)
	})
}
