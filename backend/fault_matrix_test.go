package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"github.com/grpc-ecosystem/grpc-gateway/v2/runtime"
	"github.com/jackc/pgx/v5"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func renderError(t *testing.T, err error) *httptest.ResponseRecorder {
	t.Helper()
	out := httptest.NewRecorder()
	gatewayError(t.Context(), runtime.NewServeMux(), &runtime.JSONPb{}, out, httptest.NewRequest(http.MethodGet, "/v1/fault", nil), err)
	return out
}

func auditInsertGuard(t *testing.T, c *proofClinic) func() {
	t.Helper()
	ctx := context.Background()
	var runtimeRole, ownerRole string
	if e := c.pool.QueryRow(ctx, `SELECT current_user`).Scan(&runtimeRole); e != nil {
		t.Fatal(e)
	}
	if e := c.owner.QueryRow(ctx, `SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.audit_entry'::regclass`).Scan(&ownerRole); e != nil {
		t.Fatal(e)
	}
	if runtimeRole == ownerRole {
		name := "audit_guard_" + strings.ReplaceAll(c.suffix, "-", "")
		if _, e := c.owner.Exec(ctx, "ALTER TABLE public.audit_entry ADD CONSTRAINT "+name+" CHECK (false) NOT VALID"); e != nil {
			t.Fatal(e)
		}
		restore := func() {
			if _, e := c.owner.Exec(context.Background(), "ALTER TABLE public.audit_entry DROP CONSTRAINT IF EXISTS "+name); e != nil {
				t.Error(e)
			}
		}
		return restore
	}
	ident := pgx.Identifier{runtimeRole}.Sanitize()
	if _, e := c.owner.Exec(ctx, "REVOKE INSERT ON public.audit_entry FROM "+ident); e != nil {
		t.Fatal(e)
	}
	return func() {
		if _, e := c.owner.Exec(context.Background(), "GRANT INSERT ON public.audit_entry TO "+ident); e != nil {
			t.Error(e)
		}
	}
}

func auditUnavailableFault(t *testing.T, c *proofClinic) error {
	t.Helper()
	ctx := t.Context()
	const auditCount = `SELECT count(*) FROM audit_entry WHERE outcome='SUCCESS' AND action='CreatePatient' AND actor_id=(SELECT id FROM staff WHERE login=$1)`
	var baseline int
	if e := c.owner.QueryRow(ctx, auditCount, "reg"+c.suffix).Scan(&baseline); e != nil {
		t.Fatal(e)
	}
	restore := auditInsertGuard(t, c)
	defer restore()
	ref := "revoked-" + c.suffix
	t.Cleanup(func() {
		if _, e := c.owner.Exec(context.Background(), `DELETE FROM patient WHERE identity_ref=$1`, ref); e != nil {
			t.Error(e)
		}
	})
	_, err := c.api.CreatePatient(c.reg, &pb.CreatePatientRequest{Resource: &pb.Patient{FullName: "Без аудита " + c.suffix, BirthDate: "1990-01-01", IdentityRef: ref}, ConfirmDistinct: true})
	if got := status.Code(err); got != codes.Internal {
		t.Fatalf("audit failure returned %s (%v), want Internal", got, err)
	}
	var rows, after int
	if e := c.owner.QueryRow(ctx, `SELECT count(*) FROM patient WHERE identity_ref=$1`, ref).Scan(&rows); e != nil {
		t.Fatal(e)
	}
	if e := c.owner.QueryRow(ctx, auditCount, "reg"+c.suffix).Scan(&after); e != nil {
		t.Fatal(e)
	}
	if rows != 0 || after != baseline {
		t.Fatalf("failed audit left patient_rows=%d success_audits=%d (baseline %d)", rows, after, baseline)
	}
	restore()
	must(c.api.CreatePatient(c.reg, &pb.CreatePatientRequest{Resource: &pb.Patient{FullName: "Без аудита " + c.suffix, BirthDate: "1990-01-01", IdentityRef: ref}, ConfirmDistinct: true}))
	return err
}

func TestFaultMatrix(t *testing.T) {
	c := newProofClinic(t)
	ctx := t.Context()
	now := time.Now().UTC().Truncate(time.Microsecond)
	stamp := func(v time.Time) string { return v.UTC().Format(time.RFC3339Nano) }
	patient := must(c.api.CreatePatient(c.reg, &pb.CreatePatientRequest{Resource: &pb.Patient{FullName: "Матрица " + c.suffix, BirthDate: "1990-01-01", IdentityRef: c.suffix}})).Patient
	must(c.api.CreateSchedule(c.reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: c.docStaff.Name, StartsAt: stamp(now.Add(-2 * time.Hour)), EndsAt: stamp(now.Add(48 * time.Hour))}}))

	deadAPI, _ := newProofRig(t, closedProofPool(t))

	floodLogin := "flood" + c.suffix
	t.Cleanup(func() {
		if _, e := c.owner.Exec(context.Background(), `DELETE FROM login_attempt WHERE login=$1`, floodLogin); e != nil {
			t.Error(e)
		}
	})

	cases := []struct {
		name  string
		call  func(t *testing.T) error
		code  codes.Code
		http  int
		retry bool
	}{
		{"Invalid", func(t *testing.T) error {
			_, e := c.api.GetPatient(c.reg, &pb.GetPatientRequest{Name: "patients/not-a-uuid"})
			return e
		}, codes.InvalidArgument, http.StatusBadRequest, false},
		{"Precondition", func(t *testing.T) error {
			_, e := c.api.CreateSchedule(c.reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: c.docStaff.Name, StartsAt: stamp(now), EndsAt: stamp(now.Add(time.Hour))}})
			return e
		}, codes.FailedPrecondition, http.StatusBadRequest, false},
		{"Forbidden", func(t *testing.T) error {
			_, e := c.api.ListMonthlyWorkloads(c.reg, &pb.ListMonthlyWorkloadsRequest{})
			return e
		}, codes.PermissionDenied, http.StatusForbidden, false},
		{"Unauthenticated", func(t *testing.T) error {
			_, e := c.api.GetPatient(ctx, &pb.GetPatientRequest{Name: patient.Name})
			return e
		}, codes.Unauthenticated, http.StatusUnauthorized, false},
		{"Conflict", func(t *testing.T) error {
			_, e := c.api.UpdatePatient(c.reg, &pb.UpdatePatientRequest{Resource: &pb.Patient{Name: patient.Name, FullName: patient.FullName, BirthDate: patient.BirthDate, IdentityRef: c.suffix, Etag: "9"}})
			return e
		}, codes.Aborted, http.StatusConflict, false},
		{"Missing", func(t *testing.T) error {
			_, e := c.api.GetPatient(c.reg, &pb.GetPatientRequest{Name: "patients/" + uuid.NewString()})
			return e
		}, codes.NotFound, http.StatusNotFound, false},
		{"Duplicate", func(t *testing.T) error {
			_, e := c.api.CreateStaff(c.adm, &pb.CreateStaffRequest{Resource: &pb.Staff{Login: "doc" + c.suffix, FullName: "Дубликат", Role: "doctor", Specialty: "Терапия"}, Password: c.password})
			return e
		}, codes.AlreadyExists, http.StatusConflict, false},
		{"Unavailable", func(t *testing.T) error {
			_, e := deadAPI.Login(ctx, &pb.LoginRequest{Login: "nobody", Password: "nothing"})
			return e
		}, codes.Unavailable, http.StatusServiceUnavailable, false},
		{"Canceled", func(t *testing.T) error {
			cancelled, cancel := context.WithCancel(ctx)
			cancel()
			_, e := c.api.GetPatient(cancelled, &pb.GetPatientRequest{Name: patient.Name})
			return e
		}, codes.Canceled, 499, false},
		{"Deadline", func(t *testing.T) error {
			expired, cancel := context.WithTimeout(ctx, time.Nanosecond)
			defer cancel()
			_, e := c.api.GetPatient(expired, &pb.GetPatientRequest{Name: patient.Name})
			return e
		}, codes.DeadlineExceeded, http.StatusGatewayTimeout, false},
		{"Exhausted", func(t *testing.T) error {
			for range 5 {
				_, _ = c.api.Login(ctx, &pb.LoginRequest{Login: floodLogin, Password: "wrong"})
			}
			_, e := c.api.Login(ctx, &pb.LoginRequest{Login: floodLogin, Password: "wrong"})
			return e
		}, codes.ResourceExhausted, http.StatusTooManyRequests, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			expectFault(t, tc.call(t), tc.code, tc.http, tc.retry)
		})
	}
	t.Run("Internal", func(t *testing.T) {
		expectFault(t, auditUnavailableFault(t, c), codes.Internal, http.StatusInternalServerError, false)
	})
	t.Run("SQLSTATE 23505", func(t *testing.T) {
		_, e := c.owner.Exec(ctx, `INSERT INTO staff(full_name,login,password_hash,role) VALUES('Дубликат',$1,'x','registrar')`, "doc"+c.suffix)
		expectClass(t, e, faults.KindDuplicate, codes.AlreadyExists)
	})
	t.Run("SQLSTATE 23P01", func(t *testing.T) {
		conn := must(c.owner.Acquire(ctx))
		defer conn.Release()
		must(conn.Exec(ctx, `CREATE TEMP TABLE fault_probe (slot tstzrange, EXCLUDE USING gist (slot WITH &&))`))
		must(conn.Exec(ctx, `INSERT INTO fault_probe VALUES ('[2026-01-01,2026-01-02)')`))
		_, e := conn.Exec(ctx, `INSERT INTO fault_probe VALUES ('[2026-01-01 12:00,2026-01-03)')`)
		expectClass(t, e, faults.KindPrecondition, codes.FailedPrecondition)
	})
	t.Run("SQLSTATE 40001", func(t *testing.T) {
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
		expectClass(t, e, faults.KindTransient, codes.Unavailable)
		t.Logf("40001 classified as KindTransient -> %s (retriable), not ABORTED", rpcCodes[faults.KindTransient])
	})
	t.Run("denial audit failure does not mask the refusal", func(t *testing.T) {
		name := "denial_guard_" + strings.ReplaceAll(c.suffix, "-", "")
		if _, e := c.owner.Exec(ctx, "ALTER TABLE public.audit_entry ADD CONSTRAINT "+name+" CHECK (outcome <> 'DENIED') NOT VALID"); e != nil {
			t.Fatal(e)
		}
		t.Cleanup(func() {
			if _, e := c.owner.Exec(context.Background(), "ALTER TABLE public.audit_entry DROP CONSTRAINT IF EXISTS "+name); e != nil {
				t.Error(e)
			}
		})
		_, e := c.api.ListMonthlyWorkloads(c.reg, &pb.ListMonthlyWorkloadsRequest{})
		expectCode(t, e, codes.PermissionDenied)
		_, e = c.api.GetPatient(context.Background(), &pb.GetPatientRequest{Name: patient.Name})
		expectCode(t, e, codes.Unauthenticated)
	})

}

func expectFault(t *testing.T, err error, code codes.Code, httpStatus int, retry bool) {
	t.Helper()
	if err == nil {
		t.Fatal("stimulus succeeded, want a fault")
	}
	if got := status.Code(err); got != code {
		t.Fatalf("gRPC code %s (%v), want %s", got, err, code)
	}
	rec := renderError(t, err)
	if rec.Code != httpStatus {
		t.Fatalf("HTTP status %d (%s), want %d", rec.Code, rec.Body.String(), httpStatus)
	}
	retryAfter := rec.Header().Get("Retry-After")
	if retry {
		if seconds, e := strconv.Atoi(retryAfter); e != nil || seconds < 1 {
			t.Fatalf("Retry-After %q is not a positive number of seconds", retryAfter)
		}
	} else if retryAfter != "" {
		t.Fatalf("Retry-After %q on a non-retriable fault", retryAfter)
	}
	var body struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	}
	if e := json.Unmarshal(rec.Body.Bytes(), &body); e != nil {
		t.Fatalf("error body: %v (%s)", e, rec.Body.String())
	}
	if body.Code != int(code) || body.Message == "" {
		t.Fatalf("error body %+v, want code %d and a message", body, code)
	}
}

func expectClass(t *testing.T, err error, want faults.Kind, code codes.Code) {
	t.Helper()
	if err == nil {
		t.Fatal("no error, want a storage failure")
	}
	got := faults.Classify(err)
	if got.Kind != want {
		t.Fatalf("classified as %d (%v), want %d", got.Kind, got, want)
	}
	if mapped := rpcCodes[got.Kind]; mapped != code {
		t.Fatalf("kind %d maps to %s, want %s", got.Kind, mapped, code)
	}
}
