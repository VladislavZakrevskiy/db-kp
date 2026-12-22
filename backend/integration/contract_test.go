package integration

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

func TestAuthorizationHeaders(t *testing.T) {
	c := newClinic(t)
	patient := must(c.api.CreatePatient(c.reg, &pb.CreatePatientRequest{Resource: &pb.Patient{FullName: "Заголовки " + c.suffix, BirthDate: "1990-01-01", IdentityRef: c.suffix}})).Patient
	md, _ := metadata.FromOutgoingContext(c.reg)
	valid := md.Get("authorization")[0]
	path := "/v1/" + patient.Name
	lower := metadata.NewOutgoingContext(context.Background(), metadata.Pairs("authorization", "bearer "+strings.TrimPrefix(valid, "Bearer ")))
	if rec := httpRequest(t, c.mux, lower, http.MethodGet, path, ""); rec.Code != http.StatusOK {
		t.Fatalf("lowercase bearer rejected: %d %s", rec.Code, rec.Body.String())
	}
	dup := metadata.NewOutgoingContext(context.Background(), metadata.Pairs("authorization", valid, "authorization", "Bearer other"))
	if rec := httpRequest(t, c.mux, dup, http.MethodGet, path, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("duplicate Authorization headers: %d %s", rec.Code, rec.Body.String())
	}
	for _, value := range []string{"", "Basic token", "Bearer"} {
		ctx := context.Background()
		if value != "" {
			ctx = metadata.AppendToOutgoingContext(ctx, "authorization", value)
		}
		if rec := httpRequest(t, c.mux, ctx, http.MethodGet, path, ""); rec.Code != http.StatusUnauthorized {
			t.Fatalf("Authorization %q: %d %s", value, rec.Code, rec.Body.String())
		}
	}
}

func TestResourceFormats(t *testing.T) {
	c := newClinic(t)
	patient := must(c.api.CreatePatient(c.reg, &pb.CreatePatientRequest{Resource: &pb.Patient{FullName: "Формат " + c.suffix, BirthDate: "1990-01-01", IdentityRef: c.suffix}})).Patient
	expectResourceName(t, patient.Name, "patients")
	if version, e := strconv.Atoi(patient.Etag); e != nil || version != 1 {
		t.Fatalf("etag %q is not the first version", patient.Etag)
	}

	rec := httpRequest(t, c.mux, c.reg, http.MethodGet, "/v1/"+patient.Name, "")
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
	rec = httpRequest(t, c.mux, c.reg, http.MethodGet, "/v1/patients?identityRef="+c.suffix+"&pageSize=1", "")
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
