package integration

import (
	"context"
	"net/http"
	"testing"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
)

func TestServiceErrors(t *testing.T) {
	c := newClinic(t)
	_, err := c.api.GetPatient(c.reg, &pb.GetPatientRequest{Name: "patients/" + uuid.NewString()})
	expectCode(t, err, codes.NotFound)
	_, err = c.api.CreateStaff(c.adm, &pb.CreateStaffRequest{Resource: &pb.Staff{Login: "doc" + c.suffix, FullName: "Дубликат", Role: "doctor", Specialty: "Терапия"}, Password: c.password})
	expectCode(t, err, codes.AlreadyExists)
}

func TestUnavailableDatabase(t *testing.T) {
	pool := must(pgxpool.New(t.Context(), "postgresql://mis_app@127.0.0.1:1/mis?connect_timeout=1&sslmode=disable"))
	t.Cleanup(pool.Close)
	_, mux := newAPI(t, pool)
	rec := httpRequest(t, mux, t.Context(), http.MethodPost, "/v1/sessions:login", `{"login":"probe","password":"wrong"}`)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("HTTP %d: %s", rec.Code, rec.Body.String())
	}
}

func TestSerializationFailure(t *testing.T) {
	c := newClinic(t)
	ctx := t.Context()
	first := must(c.owner.Acquire(ctx))
	defer first.Release()
	second := must(c.owner.Acquire(ctx))
	defer second.Release()
	tx := must(first.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead}))
	defer func() { _ = tx.Rollback(context.Background()) }()
	var name string
	if e := tx.QueryRow(ctx, `SELECT full_name FROM staff WHERE login=$1`, "doc"+c.suffix).Scan(&name); e != nil {
		t.Fatal(e)
	}
	if _, e := second.Exec(ctx, `UPDATE staff SET full_name='Конкурент' WHERE login=$1`, "doc"+c.suffix); e != nil {
		t.Fatal(e)
	}
	_, e := tx.Exec(ctx, `UPDATE staff SET full_name='Сериализация' WHERE login=$1`, "doc"+c.suffix)
	if got := faults.Classify(e); got == nil || got.Kind != faults.KindTransient {
		t.Fatalf("serialization error: %v", e)
	}
}
