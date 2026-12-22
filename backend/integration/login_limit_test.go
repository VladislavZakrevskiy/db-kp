package integration

import (
	"context"
	"testing"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestLoginRateLimit(t *testing.T) {
	api, owner := testClient(t)
	ctx := t.Context()
	login := "nobody" + uuid.NewString()
	password := uuid.NewString()
	t.Cleanup(func() {
		if _, err := owner.Exec(context.Background(), `DELETE FROM login_attempt WHERE login=$1`, login); err != nil {
			t.Error(err)
		}
	})
	for range 5 {
		_, err := api.Login(ctx, &pb.LoginRequest{Login: login, Password: password})
		expectCode(t, err, codes.Unauthenticated)
	}
	_, err := api.Login(ctx, &pb.LoginRequest{Login: login, Password: password})
	expectCode(t, err, codes.ResourceExhausted)
	details := status.Convert(err).Details()
	retry := false
	for _, detail := range details {
		if info, ok := detail.(*errdetails.RetryInfo); ok && info.GetRetryDelay().AsDuration() > 0 {
			retry = true
		}
	}
	if !retry {
		t.Fatalf("missing RetryInfo with a positive delay in %v", details)
	}
}

func TestLoginLimitWindow(t *testing.T) {
	api, owner := testClient(t)
	ctx := t.Context()
	login := "window" + uuid.NewString()
	password := uuid.NewString()
	var staffID string
	if err := owner.QueryRow(ctx, `INSERT INTO staff(full_name,login,password_hash,role)
		VALUES($1,$1,crypt($2,gen_salt('bf',4)),'registrar') RETURNING id::text`, login, password).Scan(&staffID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		bg := context.Background()
		for _, q := range []struct {
			sql  string
			args []any
		}{
			{`DELETE FROM login_attempt WHERE login=$1`, []any{login}},
			{`DELETE FROM staff WHERE id=$1`, []any{staffID}},
		} {
			if _, err := owner.Exec(bg, q.sql, q.args...); err != nil {
				t.Error(err)
			}
		}
	})
	attempts := func() int {
		var n int
		if err := owner.QueryRow(ctx, `SELECT count(*) FROM login_attempt WHERE login=$1`, login).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	insertAttempt := func(age string) {
		t.Helper()
		if _, err := owner.Exec(ctx, `INSERT INTO login_attempt(login,at) VALUES($1,clock_timestamp()-$2::interval)`, login, age); err != nil {
			t.Fatal(err)
		}
	}
	loginOK := func() *pb.Session {
		t.Helper()
		session, err := api.Login(ctx, &pb.LoginRequest{Login: login, Password: password})
		if err != nil {
			t.Fatalf("valid login rejected: %v", err)
		}
		return session
	}
	loginFail := func(want codes.Code) error {
		t.Helper()
		_, err := api.Login(ctx, &pb.LoginRequest{Login: login, Password: "wrong-" + uuid.NewString()})
		expectCode(t, err, want)
		return err
	}

	for range 5 {
		insertAttempt("16 minutes")
	}
	if session := loginOK(); session.Token == "" || session.Staff == nil {
		t.Fatal("valid login returned no session")
	}
	if n := attempts(); n != 0 {
		t.Fatalf("successful login left %d failure rows", n)
	}

	for range 3 {
		insertAttempt("1 minute")
	}
	loginFail(codes.Unauthenticated)
	loginOK()
	if n := attempts(); n != 0 {
		t.Fatalf("successful login did not clear %d recent failures", n)
	}

	for range 5 {
		insertAttempt("1 minute")
	}
	loginFail(codes.ResourceExhausted)
	loginFail(codes.ResourceExhausted)
	if _, err := owner.Exec(ctx, `UPDATE login_attempt SET at=at-interval '16 minutes' WHERE login=$1`, login); err != nil {
		t.Fatal(err)
	}
	loginOK()
	if n := attempts(); n != 0 {
		t.Fatalf("expired failures were not pruned: %d", n)
	}
}
