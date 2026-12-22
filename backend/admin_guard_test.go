package main

import (
	"context"
	"errors"
	"os"
	"strconv"
	"strings"
	"testing"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
)

func dropStaff(t *testing.T, owner *pgxpool.Pool, id, login string) {
	t.Helper()
	t.Cleanup(func() {
		bg := context.Background()
		_, _ = owner.Exec(bg, `DELETE FROM audit_entry WHERE actor_id=$1`, id)
		_, _ = owner.Exec(bg, `DELETE FROM login_attempt WHERE login=$1`, login)
		_, _ = owner.Exec(bg, `DELETE FROM staff WHERE id=$1`, id)
	})
}

func guardAdmin(t *testing.T, api pb.MISClient, owner *pgxpool.Pool) (context.Context, string, string, string) {
	t.Helper()
	login, password := "adm"+uuid.NewString(), uuid.NewString()
	var id string
	if err := owner.QueryRow(t.Context(), `INSERT INTO staff(full_name,login,password_hash,role)
		VALUES($1,$1,crypt($2,gen_salt('bf',10)),'admin') RETURNING id::text`, login, password).Scan(&id); err != nil {
		t.Fatal(err)
	}
	dropStaff(t, owner, id, login)
	session := must(api.Login(t.Context(), &pb.LoginRequest{Login: login, Password: password}))
	return metadata.AppendToOutgoingContext(t.Context(), "authorization", "Bearer "+session.Token), "staff/" + id, login, password
}

func TestAdminGuards(t *testing.T) {
	api, owner := loginTestAPI(t)
	ctx, adminName, _, _ := guardAdmin(t, api, owner)
	adminID := strings.TrimPrefix(adminName, "staff/")
	version := func() string {
		var v int
		if err := owner.QueryRow(t.Context(), `SELECT version FROM staff WHERE id=$1`, adminID).Scan(&v); err != nil {
			t.Fatal(err)
		}
		return strconv.Itoa(v)
	}
	state := func() (string, bool) {
		var role string
		var active bool
		if err := owner.QueryRow(t.Context(), `SELECT role,active FROM staff WHERE id=$1`, adminID).Scan(&role, &active); err != nil {
			t.Fatal(err)
		}
		return role, active
	}
	var deactivated []string
	if err := owner.QueryRow(t.Context(), `SELECT coalesce(array_agg(id::text),'{}') FROM staff WHERE active AND role='admin' AND id<>$1`, adminID).Scan(&deactivated); err != nil {
		t.Fatal(err)
	}
	for _, id := range deactivated {
		must(owner.Exec(t.Context(), `UPDATE staff SET active=false WHERE id=$1`, id))
	}
	t.Cleanup(func() {
		bg := context.Background()
		for _, id := range deactivated {
			_, _ = owner.Exec(bg, `UPDATE staff SET active=true WHERE id=$1`, id)
		}
	})

	t.Run("self disable refused", func(t *testing.T) {
		before := version()
		_, err := api.DisableStaff(ctx, &pb.DisableStaffRequest{Name: adminName, Etag: before})
		expectCode(t, err, codes.FailedPrecondition)
		if role, active := state(); role != "admin" || !active || version() != before {
			t.Fatalf("refused self disable changed the row: %s/%t/%s", role, active, version())
		}
		if got := must(api.GetStaff(ctx, &pb.GetStaffRequest{Name: adminName})); got.GetName() != adminName {
			t.Fatalf("admin lost access to its own record: %v", got)
		}
	})
	t.Run("last admin demotion refused", func(t *testing.T) {
		before := version()
		_, err := api.UpdateStaff(ctx, &pb.UpdateStaffRequest{Resource: &pb.Staff{
			Name: adminName, FullName: "Последний администратор", Login: "last-admin", Role: "registrar", Etag: before,
		}})
		expectCode(t, err, codes.FailedPrecondition)
		if role, active := state(); role != "admin" || !active || version() != before {
			t.Fatalf("refused demotion changed the row: %s/%t/%s", role, active, version())
		}
	})
	t.Run("denial audit failure keeps the refusal", func(t *testing.T) {
		regLogin, password := "reg"+uuid.NewString(), uuid.NewString()
		created := must(api.CreateStaff(ctx, &pb.CreateStaffRequest{
			Resource: &pb.Staff{FullName: "Регистратор", Login: regLogin, Role: "registrar"}, Password: password,
		}))
		regID := strings.TrimPrefix(created.Name, "staff/")
		dropStaff(t, owner, regID, regLogin)
		reg := metadata.AppendToOutgoingContext(t.Context(), "authorization", "Bearer "+
			must(api.Login(t.Context(), &pb.LoginRequest{Login: regLogin, Password: password})).Token)
		must(owner.Exec(t.Context(), `REVOKE INSERT ON audit_entry FROM mis_app`))
		defer func() { must(owner.Exec(context.Background(), `GRANT INSERT ON audit_entry TO mis_app`)) }()
		_, err := api.CreateStaff(reg, &pb.CreateStaffRequest{
			Resource: &pb.Staff{FullName: "Незаконный", Login: "illegal" + uuid.NewString(), Role: "registrar"},
			Password: uuid.NewString(),
		})
		expectCode(t, err, codes.PermissionDenied)
	})
}

func TestPasswordPolicy(t *testing.T) {
	api, owner := loginTestAPI(t)
	ctx, _, _, _ := guardAdmin(t, api, owner)
	request := func(password string) *pb.CreateStaffRequest {
		return &pb.CreateStaffRequest{
			Resource: &pb.Staff{FullName: "Проверка пароля", Login: "pw" + uuid.NewString(), Role: "registrar"},
			Password: password,
		}
	}
	for name, password := range map[string]string{
		"eight characters":    strings.Repeat("a", 8),
		"seventy three bytes": strings.Repeat("a", 73),
	} {
		t.Run(name, func(t *testing.T) {
			_, err := api.CreateStaff(ctx, request(password))
			expectCode(t, err, codes.InvalidArgument)
		})
	}
	t.Run("twelve characters accepted", func(t *testing.T) {
		created := must(api.CreateStaff(ctx, request(strings.Repeat("a", 12))))
		dropStaff(t, owner, strings.TrimPrefix(created.Name, "staff/"), created.Login)
	})
}

func faultKind(t *testing.T, err error) faults.Kind {
	t.Helper()
	var f *faults.Fault
	if !errors.As(err, &f) {
		t.Fatalf("%v is not a domain fault", err)
	}
	return f.Kind
}

func quotaService(t *testing.T) (*application.Service, *pgxpool.Pool) {
	t.Helper()
	ownerURL := os.Getenv("TEST_DATABASE_URL")
	if ownerURL == "" {
		t.Skip("set TEST_DATABASE_URL to an initialized test database")
	}
	ctx := t.Context()
	owner := must(pgxpool.New(ctx, ownerURL))
	t.Cleanup(owner.Close)
	runtimeURL := os.Getenv("DATABASE_URL")
	if runtimeURL == "" {
		runtimeURL = ownerURL
	}
	pool := must(pgxpool.New(ctx, runtimeURL))
	t.Cleanup(pool.Close)
	return application.New(pool, []byte(uuid.NewString())), owner
}

func TestLoginQuotaPerIP(t *testing.T) {
	app, owner := quotaService(t)
	login, password := "quota"+uuid.NewString(), uuid.NewString()
	var id string
	if err := owner.QueryRow(t.Context(), `INSERT INTO staff(full_name,login,password_hash,role)
		VALUES($1,$1,crypt($2,gen_salt('bf',10)),'registrar') RETURNING id::text`, login, password).Scan(&id); err != nil {
		t.Fatal(err)
	}
	dropStaff(t, owner, id, login)
	caller := func(pairs ...string) context.Context {
		return metadata.NewIncomingContext(t.Context(), metadata.Pairs(pairs...))
	}
	attempt := func(ctx context.Context, password string) error {
		_, err := app.IAM.Login(ctx, &pb.LoginRequest{Login: login, Password: password})
		return err
	}
	wrong := uuid.NewString()
	for range 5 {
		if kind := faultKind(t, attempt(caller("x-real-ip", "203.0.113.7"), wrong)); kind != faults.KindUnauthenticated {
			t.Fatalf("failure kind = %d, want unauthenticated", kind)
		}
	}
	if kind := faultKind(t, attempt(caller("x-real-ip", "203.0.113.7"), wrong)); kind != faults.KindExhausted {
		t.Fatalf("sixth attempt kind = %d, want exhausted", kind)
	}
	if kind := faultKind(t, attempt(caller("x-real-ip", "198.51.100.9"), wrong)); kind != faults.KindUnauthenticated {
		t.Fatalf("other address kind = %d, want unauthenticated", kind)
	}
	if kind := faultKind(t, attempt(caller("x-real-ip", "203.0.113.7"), password)); kind != faults.KindExhausted {
		t.Fatalf("valid password from throttled address kind = %d, want exhausted", kind)
	}
	rows := func(where string) int {
		var n int
		if err := owner.QueryRow(t.Context(), `SELECT count(*) FROM login_attempt WHERE login=$1 AND `+where, login).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := rows(`ip='203.0.113.7'::inet`); n != 5 {
		t.Fatalf("charged failures for the address = %d, want 5", n)
	}
	session, err := app.IAM.Login(caller("x-real-ip", "198.51.100.9"), &pb.LoginRequest{Login: login, Password: password})
	if err != nil || session.Token == "" {
		t.Fatalf("valid login from a clean address failed: %v", err)
	}
	if n := rows(`ip='198.51.100.9'::inet`); n != 0 {
		t.Fatalf("successful login left %d failures for its address", n)
	}
	if kind := faultKind(t, attempt(caller("x-forwarded-for", "192.0.2.10, 10.0.0.1"), wrong)); kind != faults.KindUnauthenticated {
		t.Fatalf("forwarded address kind = %d, want unauthenticated", kind)
	}
	if n := rows(`ip='192.0.2.10'::inet`); n != 1 {
		t.Fatalf("forwarded address rows = %d, want 1", n)
	}
	if kind := faultKind(t, attempt(caller("x-real-ip", "not-an-address"), wrong)); kind != faults.KindUnauthenticated {
		t.Fatalf("malformed address kind = %d, want unauthenticated", kind)
	}
	if n := rows(`ip IS NULL`); n != 1 {
		t.Fatalf("login-only key rows = %d, want 1", n)
	}
}
