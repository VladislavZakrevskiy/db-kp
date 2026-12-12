package iam

import (
	"context"
	"errors"
	"net"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/authn"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"
	"google.golang.org/grpc/metadata"
)

const (
	loginWindow      = 15 * time.Minute
	loginRetention   = 24 * time.Hour
	loginMaxFailures = 5
	loginMaxLen      = 254
	loginLockSalt    = 3
)

var unknownLoginHash = func() []byte {
	h, e := bcrypt.GenerateFromPassword([]byte("unknown-login-placeholder"), bcrypt.DefaultCost)
	if e != nil {
		panic(e)
	}
	return h
}()

func loginIP(ctx context.Context) string {
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return ""
	}
	for _, key := range []string{"x-real-ip", "x-forwarded-for"} {
		for _, value := range md.Get(key) {
			if ip := firstAddress(value); ip != "" {
				return ip
			}
		}
	}
	return ""
}

func firstAddress(value string) string {
	for _, part := range strings.Split(value, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func (s *Service) Login(ctx context.Context, r *pb.LoginRequest) (*pb.Session, error) {
	return run(ctx, s, "", "Login", tx.SignIn, r, (*op).login)
}

func (u *op) login(ctx context.Context, r *pb.LoginRequest) (*pb.Session, error) {
	key := normalizeLogin(r.Login)
	if key == "" || len(key) > loginMaxLen {
		return nil, unauth()
	}
	ip := loginIP(ctx)
	if e := u.reserveLogin(ctx, key, ip, false); e != nil {
		return nil, e
	}

	var uid, hash string
	var active bool
	e := u.db.QueryRow(ctx, `SELECT id,password_hash,active FROM staff WHERE login=$1 FOR SHARE`, key).Scan(&uid, &hash, &active)
	if errors.Is(e, pgx.ErrNoRows) {
		_ = bcrypt.CompareHashAndPassword(unknownLoginHash, []byte(r.Password))
		return nil, unauth()
	}
	if e != nil {
		return nil, e
	}

	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(r.Password)) != nil || !active {
		return nil, unauth()
	}

	if e = u.clearLogin(ctx, key, ip); e != nil {
		return nil, e
	}

	u.actor = uid
	staff, e := one(ctx, u.db, staffSpec, uid, new(pb.Staff))
	if e != nil {
		return nil, e
	}

	now := time.Now()
	token, e := authn.Sign(u.secret, uid, now, time.Hour)
	if e != nil {
		return nil, e
	}

	if e = u.journal.Success(ctx, u.db, u.actor, "Login", "staff", uid, "", "", ""); e != nil {
		return nil, e
	}
	return &pb.Session{Token: token, Staff: staff}, nil
}

func (s *Service) Authenticate(ctx context.Context, to *tx.Op, bearer string) error {
	return s.authenticate(ctx, to, bearer, false)
}

func (s *Service) AuthenticateCommand(ctx context.Context, to *tx.Op, bearer string) error {
	return s.authenticate(ctx, to, bearer, true)
}

func (s *Service) authenticate(ctx context.Context, to *tx.Op, bearer string, lock bool) error {
	subject, e := authn.Subject(s.secret, bearer)
	if e != nil {
		return unauth()
	}

	q := `SELECT role,active FROM staff WHERE id=$1`
	if lock {
		q += ` FOR SHARE`
	}
	var active bool
	e = to.DB.QueryRow(ctx, q, subject).Scan(&to.Role, &active)
	if errors.Is(e, pgx.ErrNoRows) {
		return unauth()
	}

	if e != nil {
		return e
	}

	to.Actor = subject
	if !active {
		return denied()
	}
	return nil
}

func ipAddress(ip string) any {
	if ip == "" || net.ParseIP(ip) == nil {
		return nil
	}
	return ip
}

func (u *op) reserveLogin(ctx context.Context, login, ip string, sharedIP bool) error {
	addr := ipAddress(ip)
	t, e := u.pool.Begin(ctx)
	if e != nil {
		return e
	}
	defer func() { _ = t.Rollback(ctx) }()

	if sharedIP {
		// Different people behind one NAT share the registration quota. Serialize
		// just the counter, never password hashing or account creation.
		if _, e = t.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,$2))`, login+"|"+ip, loginLockSalt); e != nil {
			return e
		}
	} else {
		var locked bool
		if e = t.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock(hashtextextended($1,$2))`, login+"|"+ip, loginLockSalt).Scan(&locked); e != nil {
			return e
		}
		if !locked {
			return exhausted(time.Second)
		}
	}

	if _, e = t.Exec(ctx, `DELETE FROM login_attempt WHERE at <= clock_timestamp()-make_interval(secs=>$1)`, loginRetention.Seconds()); e != nil {
		return e
	}

	secs := loginWindow.Seconds()
	if _, e = t.Exec(ctx, `DELETE FROM login_attempt WHERE login=$1 AND ip IS NOT DISTINCT FROM $2::inet AND at <= clock_timestamp()-make_interval(secs=>$3)`, login, addr, secs); e != nil {
		return e
	}
	var failures int
	var retry float64
	e = t.QueryRow(ctx, `SELECT count(*),coalesce(extract(epoch FROM min(at)+make_interval(secs=>$3)-clock_timestamp()),0) FROM login_attempt WHERE login=$1 AND ip IS NOT DISTINCT FROM $2::inet`, login, addr, secs).Scan(&failures, &retry)
	if e != nil {
		return e
	}

	if failures >= loginMaxFailures {
		d := time.Duration(retry * float64(time.Second))
		if d < time.Second {
			d = time.Second
		}
		return exhausted(d)
	}

	if _, e = t.Exec(ctx, `INSERT INTO login_attempt(login,ip) VALUES($1,$2::inet)`, login, addr); e != nil {
		return e
	}

	return t.Commit(ctx)
}

func (u *op) clearLogin(ctx context.Context, login, ip string) error {
	_, e := u.pool.Exec(ctx, `DELETE FROM login_attempt WHERE login=$1 AND ip IS NOT DISTINCT FROM $2::inet`, login, ipAddress(ip))
	return e
}
