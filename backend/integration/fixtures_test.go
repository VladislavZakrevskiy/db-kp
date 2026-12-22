package integration

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/transport"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

func must[T any](v T, e error) T {
	if e != nil {
		panic(e)
	}
	return v
}

func expectCode(t *testing.T, e error, c codes.Code) {
	t.Helper()
	if status.Code(e) != c {
		t.Fatalf("got %v, want %s", e, c)
	}
}

func testPools(t *testing.T) (*pgxpool.Pool, *pgxpool.Pool) {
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
	return owner, pool
}

func newAPI(t *testing.T, pool *pgxpool.Pool) (pb.MISClient, http.Handler) {
	t.Helper()
	srv := grpc.NewServer()
	pb.RegisterMISServer(srv, transport.New(application.New(pool, []byte(uuid.NewString()))))
	listener := bufconn.Listen(1 << 20)
	go func() { _ = srv.Serve(listener) }()
	t.Cleanup(srv.Stop)
	cc := must(grpc.NewClient("passthrough:///clinic",
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return listener.Dial() }),
	))
	t.Cleanup(func() {
		if err := cc.Close(); err != nil {
			t.Error("gRPC test connection close failed")
		}
	})
	mux := transport.NewGateway()
	if e := pb.RegisterMISHandler(t.Context(), mux, cc); e != nil {
		t.Fatal(e)
	}
	return pb.NewMISClient(cc), transport.Handler(pool, mux, slog.New(slog.DiscardHandler))
}

func httpRequest(t *testing.T, mux http.Handler, c context.Context, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	var req *http.Request
	if body == "" {
		req = httptest.NewRequest(method, path, nil)
	} else {
		req = httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
	}
	if md, ok := metadata.FromOutgoingContext(c); ok {
		for _, v := range md.Get("authorization") {
			req.Header.Add("Authorization", v)
		}
	}
	out := httptest.NewRecorder()
	mux.ServeHTTP(out, req)
	return out
}

func cleanupClinic(t *testing.T, owner *pgxpool.Pool, suffix string) {
	t.Helper()
	ctx := context.Background()
	tx := must(owner.Begin(ctx))
	defer func() {
		if err := tx.Rollback(ctx); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
			t.Error("fixture cleanup rollback failed")
		}
	}()
	stmts := []string{
		`DELETE FROM result_review WHERE doctor_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM result_version WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM referral WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM prescription WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM record_version WHERE author_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM appointment_command WHERE appointment_id IN (SELECT id FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1))`,
		`DELETE FROM encounter WHERE appointment_id IN (SELECT id FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1))`,
		`DELETE FROM appointment WHERE created_by IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM schedule WHERE doctor_id IN (SELECT id FROM staff WHERE right(login,36)=$1)`,
		`DELETE FROM patient WHERE identity_ref=$1`,
		`DELETE FROM login_attempt WHERE right(login,36)=$1`,
		`DELETE FROM staff WHERE right(login,36)=$1`,
	}
	for _, q := range stmts {
		if _, e := tx.Exec(ctx, q, suffix); e != nil {
			t.Errorf("fixture cleanup: %v", e)
			return
		}
	}
	if e := tx.Commit(ctx); e != nil {
		t.Error(e)
	}
}

type clinic struct {
	api                          pb.MISClient
	mux                          http.Handler
	owner, pool                  *pgxpool.Pool
	suffix, password             string
	reg, adm, doc                context.Context
	regStaff, admStaff, docStaff *pb.Staff
}

func newClinic(t *testing.T) *clinic {
	t.Helper()
	owner, pool := testPools(t)
	api, mux := newAPI(t, pool)
	c := &clinic{api: api, mux: mux, owner: owner, pool: pool, suffix: uuid.NewString(), password: uuid.NewString()}
	t.Cleanup(func() { cleanupClinic(t, owner, c.suffix) })
	ctx := t.Context()
	for _, account := range []struct{ login, name, role, specialty string }{
		{"reg" + c.suffix, "Регистратор " + c.suffix, "registrar", ""},
		{"adm" + c.suffix, "Администратор " + c.suffix, "admin", ""},
		{"doc" + c.suffix, "Врач " + c.suffix, "doctor", "Терапия"},
	} {
		if _, e := owner.Exec(ctx, `INSERT INTO staff(full_name,specialty,login,password_hash,role) VALUES($1,NULLIF($2,''),$3,crypt($4,gen_salt('bf',4)),$5)`, account.name, account.specialty, account.login, c.password, account.role); e != nil {
			t.Fatal(e)
		}
	}
	login := func(user string) (context.Context, *pb.Staff) {
		r := must(api.Login(ctx, &pb.LoginRequest{Login: user, Password: c.password}))
		return metadata.AppendToOutgoingContext(ctx, "authorization", "Bearer "+r.Token), r.Staff
	}
	c.reg, c.regStaff = login("reg" + c.suffix)
	c.adm, c.admStaff = login("adm" + c.suffix)
	c.doc, c.docStaff = login("doc" + c.suffix)
	return c
}

func testClient(t *testing.T) (pb.MISClient, *pgxpool.Pool) {
	t.Helper()
	owner, pool := testPools(t)
	api, _ := newAPI(t, pool)
	return api, owner
}
