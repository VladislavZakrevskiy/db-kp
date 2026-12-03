package main

import (
	"context"
	"encoding/json"
	"go/parser"
	"go/token"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/google/uuid"
	"github.com/grpc-ecosystem/grpc-gateway/v2/runtime"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/encoding/protojson"
)

func TestContractBoundaries(t *testing.T) {
	type row struct {
		kind  application.Kind
		code  codes.Code
		http  int
		retry string
	}
	want := []row{
		{application.Invalid, codes.InvalidArgument, http.StatusBadRequest, ""},
		{application.Precondition, codes.FailedPrecondition, http.StatusBadRequest, ""},
		{application.Forbidden, codes.PermissionDenied, http.StatusForbidden, ""},
		{application.Unauthenticated, codes.Unauthenticated, http.StatusUnauthorized, ""},
		{application.Conflict, codes.Aborted, http.StatusConflict, ""},
		{application.Missing, codes.NotFound, http.StatusNotFound, ""},
		{application.Duplicate, codes.AlreadyExists, http.StatusConflict, ""},
		{application.Internal, codes.Internal, http.StatusInternalServerError, ""},
		{application.Unavailable, codes.Unavailable, http.StatusServiceUnavailable, ""},
		{application.Canceled, codes.Canceled, 499, ""},
		{application.Deadline, codes.DeadlineExceeded, http.StatusGatewayTimeout, ""},
		{application.Exhausted, codes.ResourceExhausted, http.StatusTooManyRequests, "1"},
		{application.KindTransient, codes.Unavailable, http.StatusServiceUnavailable, "1"},
	}
	if len(rpcCodes) != len(want) {
		t.Fatalf("rpcCodes has %d rows, contract lists %d", len(rpcCodes), len(want))
	}
	for _, tc := range want {
		if got, ok := rpcCodes[tc.kind]; !ok || got != tc.code {
			t.Fatalf("kind %d maps to %s (present=%v), want %s", tc.kind, got, ok, tc.code)
		}
	}
	for _, tc := range want {
		t.Run("kind_"+strconv.Itoa(int(tc.kind)), func(t *testing.T) {
			fault := &application.Fault{Kind: tc.kind, Message: "сообщение класса"}
			if tc.retry != "" {
				fault.RetryAfter = time.Second
			}
			_, err := response[int](nil, fault)
			if got := status.Code(err); got != tc.code {
				t.Fatalf("gRPC code %s, want %s", got, tc.code)
			}
			if got := status.Convert(err).Message(); got != "сообщение класса" {
				t.Fatalf("message %q kept no domain text", got)
			}
			rec := renderError(t, err)
			if rec.Code != tc.http {
				t.Fatalf("HTTP status %d, want %d (%s)", rec.Code, tc.http, rec.Body.String())
			}
			if got := rec.Header().Get("Retry-After"); got != tc.retry {
				t.Fatalf("Retry-After %q, want %q", got, tc.retry)
			}
			var body struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			}
			if e := json.Unmarshal(rec.Body.Bytes(), &body); e != nil {
				t.Fatalf("error body: %v (%s)", e, rec.Body.String())
			}
			if body.Code != int(tc.code) || body.Message != "сообщение класса" {
				t.Fatalf("error body %+v", body)
			}
		})
	}
}

func TestContractBoundariesHTTP(t *testing.T) {
	t.Run("unknown JSON field", func(t *testing.T) {
		_, mux := newProofRig(t, closedProofPool(t))
		body := `{"login":"probe","password":"wrong","unexpectedField":1}`
		rec := proofRequest(t, mux, context.Background(), http.MethodPost, "/v1/sessions:login", body)
		if rec.Code == http.StatusBadRequest {
			t.Fatalf("gateway now rejects unknown fields; replace this gap probe with the 400 assertion (%s)", rec.Body.String())
		}
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("status %d (%s), want the decoded request to reach the handler (503)", rec.Code, rec.Body.String())
		}
		var request pb.LoginRequest
		decoder := runtime.JSONPb{UnmarshalOptions: protojson.UnmarshalOptions{DiscardUnknown: false}}
		if e := decoder.Unmarshal([]byte(body), &request); e == nil {
			t.Fatal("strict protojson accepts an unknown field")
		}
	})
	t.Run("bearer parsing", func(t *testing.T) {
		incoming := func(values ...string) context.Context {
			return metadata.NewIncomingContext(context.Background(), metadata.Pairs(values...))
		}
		if got := bearer(incoming("authorization", "bearer token")); got != "token" {
			t.Fatalf("lowercase scheme parsed as %q", got)
		}
		if got := bearer(incoming("authorization", "Bearer token")); got != "token" {
			t.Fatalf("canonical scheme parsed as %q", got)
		}
		if got := bearer(incoming("authorization", "Bearer one", "authorization", "Bearer two")); got != "" {
			t.Fatalf("two headers accepted as %q", got)
		}
		if got := bearer(incoming("authorization", "Basic token")); got != "" {
			t.Fatalf("foreign scheme accepted as %q", got)
		}
		if got := bearer(incoming("authorization", "Bearer")); got != "" {
			t.Fatalf("missing token accepted as %q", got)
		}
	})
	t.Run("HTTP auth headers", func(t *testing.T) {
		c := newProofClinic(t)
		patient := must(c.api.CreatePatient(c.reg, &pb.CreatePatientRequest{Resource: &pb.Patient{FullName: "Заголовки " + c.suffix, BirthDate: "1990-01-01", IdentityRef: c.suffix}})).Patient
		md, _ := metadata.FromOutgoingContext(c.reg)
		valid := md.Get("authorization")[0]
		path := "/v1/" + patient.Name
		lower := metadata.NewOutgoingContext(context.Background(), metadata.Pairs("authorization", "bearer "+strings.TrimPrefix(valid, "Bearer ")))
		if rec := proofRequest(t, c.mux, lower, http.MethodGet, path, ""); rec.Code != http.StatusOK {
			t.Fatalf("lowercase bearer rejected: %d %s", rec.Code, rec.Body.String())
		}
		dup := metadata.NewOutgoingContext(context.Background(), metadata.Pairs("authorization", valid, "authorization", "Bearer other"))
		if rec := proofRequest(t, c.mux, dup, http.MethodGet, path, ""); rec.Code != http.StatusUnauthorized {
			t.Fatalf("duplicate Authorization headers: %d %s", rec.Code, rec.Body.String())
		}
		if rec := proofRequest(t, c.mux, context.Background(), http.MethodGet, path, ""); rec.Code != http.StatusUnauthorized {
			t.Fatalf("missing Authorization: %d %s", rec.Code, rec.Body.String())
		}
	})
}

func TestContractBoundariesFormats(t *testing.T) {
	c := newProofClinic(t)
	patient := must(c.api.CreatePatient(c.reg, &pb.CreatePatientRequest{Resource: &pb.Patient{FullName: "Формат " + c.suffix, BirthDate: "1990-01-01", IdentityRef: c.suffix}})).Patient
	expectResourceName(t, patient.Name, "patients")
	if version, e := strconv.Atoi(patient.Etag); e != nil || version != 1 {
		t.Fatalf("etag %q is not the first version", patient.Etag)
	}

	rec := proofRequest(t, c.mux, c.reg, http.MethodGet, "/v1/"+patient.Name, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("patient JSON: %d %s", rec.Code, rec.Body.String())
	}
	var document map[string]any
	if e := json.Unmarshal(rec.Body.Bytes(), &document); e != nil {
		t.Fatal(e)
	}
	for _, key := range []string{"name", "fullName", "birthDate", "identityRef", "etag"} {
		if _, ok := document[key]; !ok {
			t.Fatalf("patient JSON lost %q: %v", key, document)
		}
	}
	for key := range document {
		if strings.Contains(key, "_") {
			t.Fatalf("snake_case key %q reached the client", key)
		}
	}
	rec = proofRequest(t, c.mux, c.reg, http.MethodGet, "/v1/patients?identityRef="+c.suffix+"&pageSize=1", "")
	var page map[string]any
	if e := json.Unmarshal(rec.Body.Bytes(), &page); e != nil {
		t.Fatalf("list JSON: %v (%s)", e, rec.Body.String())
	}
	for _, key := range []string{"items", "nextPageToken", "totalCount"} {
		if _, ok := page[key]; !ok {
			t.Fatalf("list JSON lost %q: %v", key, page)
		}
	}

	if _, e := c.api.ListPatients(c.reg, &pb.ListPatientsRequest{IdentityRef: c.suffix, PageSize: 101}); status.Code(e) != codes.InvalidArgument {
		t.Fatalf("page_size 101: %v", e)
	}
	if _, e := c.api.ListPatients(c.reg, &pb.ListPatientsRequest{IdentityRef: c.suffix, PageToken: "%%%"}); status.Code(e) != codes.InvalidArgument {
		t.Fatalf("broken page_token: %v", e)
	}
	if one := must(c.api.ListPatients(c.reg, &pb.ListPatientsRequest{IdentityRef: c.suffix, PageSize: 1})); len(one.Items) != 1 {
		t.Fatalf("page_size 1 returned %d items", len(one.Items))
	}
	if all := must(c.api.ListPatients(c.reg, &pb.ListPatientsRequest{IdentityRef: c.suffix, PageSize: 0})); all.TotalCount < 1 {
		t.Fatalf("default page lost the total count: %d", all.TotalCount)
	}

	offset := must(c.api.CreateSchedule(c.reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: c.docStaff.Name, StartsAt: "2026-06-01T04:00:00+04:00", EndsAt: "2026-06-01T05:00:00+04:00"}}))
	if got, want := parseStamp(t, offset.StartsAt), time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("+04:00 start stored as %s, want %s", got, want)
	}
	moscow := must(time.LoadLocation("Europe/Moscow"))
	midnight := must(c.api.CreateSchedule(c.reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: c.docStaff.Name, StartsAt: "2026-06-03T00:00:00+03:00", EndsAt: "2026-06-03T01:00:00+03:00"}}))
	if local := parseStamp(t, midnight.StartsAt).In(moscow); local.Day() != 3 || local.Hour() != 0 {
		t.Fatalf("00:00 MSK stored as %s", local)
	}
	if _, e := c.api.CreateSchedule(c.reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: c.docStaff.Name, StartsAt: "2026-06-05T00:00:00.000000001Z", EndsAt: "2026-06-05T01:00:00Z"}}); status.Code(e) != codes.InvalidArgument {
		t.Fatalf("nanosecond stamp: %v", e)
	}
	if _, e := c.api.CreateSchedule(c.reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{Doctor: c.docStaff.Name, StartsAt: "2026-06-05T00:00:00Z", EndsAt: "2026-06-05T00:00:00Z"}}); status.Code(e) != codes.InvalidArgument {
		t.Fatalf("startsAt==endsAt: %v", e)
	}
	if _, e := c.api.CreateStaff(c.adm, &pb.CreateStaffRequest{Resource: &pb.Staff{FullName: "   ", Login: "blank" + c.suffix, Role: "registrar"}, Password: c.password}); status.Code(e) != codes.InvalidArgument {
		t.Fatalf("blank name: %v", e)
	}
	if _, e := c.api.UpdatePatient(c.reg, &pb.UpdatePatientRequest{Resource: &pb.Patient{Name: patient.Name, FullName: patient.FullName, BirthDate: patient.BirthDate, IdentityRef: c.suffix, Etag: ""}}); status.Code(e) != codes.InvalidArgument {
		t.Fatalf("empty etag: %v", e)
	}
	for _, name := range []string{"staff/" + uuid.NewString(), "patients/00000000-0000-0000-0000-000000000000", "patients/not-a-uuid"} {
		if _, e := c.api.GetPatient(c.reg, &pb.GetPatientRequest{Name: name}); status.Code(e) != codes.InvalidArgument {
			t.Fatalf("name %q: %v", name, e)
		}
	}
}

func TestContractBoundariesMoscow(t *testing.T) {
	moscow := must(time.LoadLocation("Europe/Moscow"))
	midnight := time.Date(2026, 6, 1, 0, 0, 0, 0, moscow)
	if midnight.Hour() != 0 || midnight.Day() != 1 {
		t.Fatalf("midnight constructed as %s", midnight)
	}
	if want := time.Date(2026, 5, 31, 21, 0, 0, 0, time.UTC); !midnight.Equal(want) {
		t.Fatalf("00:00 MSK = %s, want %s", midnight.UTC(), want)
	}
	for _, day := range []time.Time{
		time.Date(2026, 1, 15, 12, 0, 0, 0, moscow),
		time.Date(2026, 3, 29, 12, 0, 0, 0, moscow),
		time.Date(2026, 7, 1, 12, 0, 0, 0, moscow),
		time.Date(2026, 10, 25, 12, 0, 0, 0, moscow),
	} {
		if _, offset := day.Zone(); offset != 3*60*60 {
			t.Fatalf("%s uses offset %d, want a constant +03:00", day.Format(time.DateOnly), offset)
		}
	}

	sources := productionSources(t)
	for path, body := range sources {
		if strings.Contains(body, "time.Local") {
			t.Fatalf("%s fixes the host zone via time.Local", path)
		}
	}
	zone := 0
	for _, body := range sources {
		zone += strings.Count(body, "AT TIME ZONE 'Europe/Moscow'")
	}
	if zone < 3 {
		t.Fatalf("only %d clinic-day SQL fragments use Europe/Moscow", zone)
	}
	auth := sources["internal/iam/auth.go"]
	if auth == "" {
		t.Fatal("internal/iam/auth.go is missing from the production sources")
	}
	if !strings.Contains(auth, "make_interval(secs=>") || strings.Contains(auth, "date_trunc") || strings.Contains(auth, "::date") {
		t.Fatal("the login window is not a sliding duration: calendar bucketing would reset at midnight")
	}
	if !regexp.MustCompile(`loginWindow\s*=\s*15 \* time\.Minute`).MatchString(auth) {
		t.Fatal("the login window is no longer 15 minutes")
	}

	t.Run("PostgreSQL resolves the same instant", func(t *testing.T) {
		_, pool := proofPools(t)
		for _, probe := range []string{"2026-03-29 00:00:00", "2026-10-25 00:00:00"} {
			var got time.Time
			if e := pool.QueryRow(t.Context(), `SELECT $1::timestamp AT TIME ZONE 'Europe/Moscow'`, probe).Scan(&got); e != nil {
				t.Fatal(e)
			}
			day := must(time.Parse("2006-01-02 15:04:05", probe))
			want := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, moscow)
			if !got.Equal(want) {
				t.Fatalf("%s resolved as %s, want %s", probe, got.UTC(), want.UTC())
			}
		}
	})
}

func TestContractBoundariesIsolation(t *testing.T) {
	root := filepath.Join("internal", "platform")
	scanned := 0
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() || !strings.HasSuffix(path, ".go") {
			return nil
		}
		scanned++
		file, e := parser.ParseFile(token.NewFileSet(), path, nil, parser.ImportsOnly)
		if e != nil {
			return e
		}
		for _, spec := range file.Imports {
			importPath, e := strconv.Unquote(spec.Path.Value)
			if e != nil {
				return e
			}
			if strings.Contains(importPath, "/gen/") {
				t.Fatalf("%s imports generated types: %s", path, importPath)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if scanned == 0 {
		t.Fatal("no platform sources were scanned")
	}
}

func productionSources(t *testing.T) map[string]string {
	t.Helper()
	out := map[string]string{}
	err := filepath.WalkDir(".", func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			switch entry.Name() {
			case ".git", "gen", "queries", "testdata", "node_modules":
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		body, e := os.ReadFile(path)
		if e != nil {
			return e
		}
		out[strings.TrimPrefix(path, "./")] = string(body)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func expectResourceName(t *testing.T, name, collection string) string {
	t.Helper()
	value, ok := strings.CutPrefix(name, collection+"/")
	parsed, e := uuid.Parse(value)
	if !ok || e != nil || parsed == uuid.Nil || len(value) != 36 || value != strings.ToLower(value) {
		t.Fatalf("%q is not %s/<lowercase UUID>", name, collection)
	}
	return value
}

func parseStamp(t *testing.T, value string) time.Time {
	t.Helper()
	stamp, e := time.Parse(time.RFC3339Nano, value)
	if e != nil {
		t.Fatalf("stamp %q: %v", value, e)
	}
	return stamp
}
