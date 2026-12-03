package main

import (
	"context"
	"errors"
	"net"
	"os"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/test/bufconn"
)

func TestTotalCount(t *testing.T) {
	ownerURL := os.Getenv("TEST_DATABASE_URL")
	if ownerURL == "" {
		t.Skip("set TEST_DATABASE_URL to an initialized test database")
	}
	ctx := t.Context()
	owner := must(pgxpool.New(ctx, ownerURL))
	defer owner.Close()
	runtimeURL := os.Getenv("DATABASE_URL")
	if runtimeURL == "" {
		runtimeURL = ownerURL
	}
	pool := must(pgxpool.New(ctx, runtimeURL))
	defer pool.Close()
	s := &server{app: application.New(pool, []byte(uuid.NewString()))}
	srv := grpc.NewServer()
	pb.RegisterMISServer(srv, s)
	listener := bufconn.Listen(1 << 20)
	go func() { _ = srv.Serve(listener) }()
	defer srv.Stop()
	cc := must(grpc.NewClient("passthrough:///total",
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return listener.Dial() })))
	defer func() {
		if err := cc.Close(); err != nil {
			t.Error("gRPC test connection close failed")
		}
	}()
	api := pb.NewMISClient(cc)

	password := uuid.NewString()
	suffix := uuid.NewString()
	registrar := "reg" + suffix
	clean := func() {
		bg := context.Background()
		tx := must(owner.Begin(bg))
		defer func() {
			if err := tx.Rollback(bg); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
				t.Logf("rollback: %v", err)
			}
		}()
		stmts := []string{
			`DELETE FROM patient WHERE identity_ref=$1`,
			`DELETE FROM audit_entry WHERE actor_id IN (SELECT id FROM staff WHERE login=$1)`,
			`DELETE FROM staff WHERE login=$1`,
		}
		for _, q := range stmts {
			if _, e := tx.Exec(bg, q, suffix); e != nil {
				t.Errorf("cleanup: %v", e)
				return
			}
		}
		if e := tx.Commit(bg); e != nil {
			t.Errorf("cleanup commit: %v", e)
		}
	}
	defer clean()
	if _, e := owner.Exec(ctx, `INSERT INTO staff(full_name,login,password_hash,role) VALUES($1,$1,crypt($2,gen_salt('bf',4)),'registrar')`, registrar, password); e != nil {
		t.Fatal(e)
	}
	session := must(api.Login(ctx, &pb.LoginRequest{Login: registrar, Password: password}))
	reg := metadata.AppendToOutgoingContext(ctx, "authorization", "Bearer "+session.Token)
	birth := time.Now().UTC().AddDate(-30, 0, 0).Format(time.DateOnly)
	names := []string{"Иван " + suffix, "Пётр " + suffix, "Анна " + suffix}
	for _, name := range names {
		must(api.CreatePatient(reg, &pb.CreatePatientRequest{Resource: &pb.Patient{FullName: name, BirthDate: birth, IdentityRef: suffix}}))
	}
	first := must(api.ListPatients(reg, &pb.ListPatientsRequest{Query: suffix, PageSize: 1}))
	if len(first.Items) != 1 || first.TotalCount != 3 || first.NextPageToken == "" {
		t.Fatalf("first page: items %d, total %d, token %q", len(first.Items), first.TotalCount, first.NextPageToken)
	}
	second := must(api.ListPatients(reg, &pb.ListPatientsRequest{Query: suffix, PageSize: 1, PageToken: first.NextPageToken}))
	if len(second.Items) != 1 || second.TotalCount != 3 {
		t.Fatalf("second page: items %d, total %d", len(second.Items), second.TotalCount)
	}
	filtered := must(api.ListPatients(reg, &pb.ListPatientsRequest{Query: "Иван " + suffix, PageSize: 1}))
	if len(filtered.Items) != 1 || filtered.TotalCount != 1 {
		t.Fatalf("filtered list: items %d, total %d", len(filtered.Items), filtered.TotalCount)
	}
	empty := must(api.ListPatients(reg, &pb.ListPatientsRequest{Query: "нет-" + suffix}))
	if len(empty.Items) != 0 || empty.TotalCount != 0 {
		t.Fatalf("empty list: items %d, total %d", len(empty.Items), empty.TotalCount)
	}
}
