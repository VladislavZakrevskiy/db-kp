package main

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestPublicAvailability(t *testing.T) {
	owner, pool := proofPools(t)
	_, mux := newProofRig(t, pool)
	ctx := t.Context()
	suffix := uuid.NewString()
	defer proofCleanup(t, owner, suffix)

	var now time.Time
	if err := owner.QueryRow(ctx, `SELECT statement_timestamp()`).Scan(&now); err != nil {
		t.Fatal(err)
	}
	moscow := must(time.LoadLocation("Europe/Moscow"))
	y, m, d := now.In(moscow).Date()
	day := time.Date(y, m, d+1, 0, 0, 0, 0, moscow)
	end := day.AddDate(0, 0, 1)
	base := day.Add(15 * time.Minute)
	at := func(minutes int) time.Time { return base.Add(time.Duration(minutes) * time.Minute) }
	stamp := func(v time.Time) string { return v.UTC().Format(time.RFC3339Nano) }

	keys := make(map[string]string)
	staff := func(label, role string, active bool) string {
		t.Helper()
		var id, key string
		err := owner.QueryRow(ctx, `INSERT INTO staff(full_name,login,password_hash,specialty,role,active)
			VALUES($1,$2,'unused','Терапия',$3,$4) RETURNING id, public_key`, label+suffix, "login-"+label+suffix, role, active).Scan(&id, &key)
		if err != nil {
			t.Fatal(err)
		}
		if key == id || uuid.Validate(key) != nil {
			t.Fatal("invalid public doctor key")
		}
		keys[id] = key
		return id
	}
	reg := staff("Registrar", "registrar", true)
	doc := staff("Z", "doctor", true)
	late := staff("B", "doctor", true)
	if _, err := owner.Exec(ctx, `UPDATE staff SET full_name=$1 WHERE id=$2`, "Z"+suffix, late); err != nil {
		t.Fatal(err)
	}
	busy := staff("A", "doctor", true)
	outside := staff("Outside", "doctor", true)
	staff("NoShift", "doctor", true)
	disabled := staff("Disabled", "doctor", false)
	var patient string
	if err := owner.QueryRow(ctx, `INSERT INTO patient(full_name,birth_date,identity_ref) VALUES($1,'1990-01-01',$2) RETURNING id`, "Patient"+suffix, suffix).Scan(&patient); err != nil {
		t.Fatal(err)
	}
	shift := func(doctor string, start, stop time.Time) string {
		t.Helper()
		var id string
		if err := owner.QueryRow(ctx, `INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES($1,$2,$3) RETURNING id`, doctor, start, stop).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	first := shift(doc, at(-60), at(179))
	shift(doc, at(212), at(242))
	shift(disabled, at(0), at(60))
	full := shift(busy, at(300), at(330))
	shift(outside, day.Add(-time.Hour), day)
	shift(outside, end, end.Add(time.Hour))
	// One grid ends exactly at midnight, the other would straddle it.
	shift(doc, end.Add(-45*time.Minute), end.Add(45*time.Minute))
	shift(late, end.Add(-30*time.Minute), end.Add(30*time.Minute))
	shift(late, end.Add(time.Hour), end.AddDate(5, 0, 0))
	book := func(doctor, schedule string, start, stop int, status string) {
		t.Helper()
		_, err := owner.Exec(ctx, `INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash,cancel_reason)
			VALUES($1,$2,$3,$4,$5,$6,$7,gen_random_uuid(),'test',CASE WHEN $6='CANCELLED' THEN 'private reason' END)`,
			patient, doctor, schedule, at(start), at(stop), status, reg)
		if err != nil {
			t.Fatal(err)
		}
	}
	book(doc, first, 0, 30, "CANCELLED")
	book(doc, first, 30, 60, "BOOKED")
	book(doc, first, 85, 120, "IN_PROGRESS")
	book(busy, full, 300, 330, "BOOKED")

	path := "/v1/public/availability?date=" + day.Format(time.DateOnly)
	res := proofRequest(t, mux, ctx, http.MethodGet, path, "")
	if res.Code != http.StatusOK {
		t.Fatalf("anonymous availability: HTTP %d: %s", res.Code, res.Body)
	}
	for _, private := range []string{patient, doc, reg, first, "Patient" + suffix, "login-Z" + suffix, "private reason"} {
		if strings.Contains(res.Body.String(), private) {
			t.Fatal("public response contains private fixture data")
		}
	}
	// Independent allowlist: adding private fields to the proto must fail this test.
	type publicShift struct {
		StartsAt string `json:"startsAt"`
		EndsAt   string `json:"endsAt"`
	}
	type doctor struct {
		PublicKey string        `json:"publicKey"`
		FullName  string        `json:"fullName"`
		Specialty string        `json:"specialty"`
		StartsAt  []string      `json:"startsAt"`
		Shifts    []publicShift `json:"shifts"`
	}
	var got struct {
		AsOf  string   `json:"asOf"`
		Items []doctor `json:"items"`
	}
	dec := json.NewDecoder(res.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&got); err != nil {
		t.Fatal(err)
	}
	parse := func(value string) time.Time {
		t.Helper()
		v, err := time.Parse(time.RFC3339Nano, value)
		if err != nil || !strings.HasSuffix(value, "Z") {
			t.Fatalf("expected RFC3339 UTC: %q", value)
		}
		return v
	}
	asOf := parse(got.AsOf)
	var after time.Time
	if err := owner.QueryRow(ctx, `SELECT statement_timestamp()`).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if asOf.Before(now) || asOf.After(after) {
		t.Fatalf("asOf %v outside request window [%v,%v]", asOf, now, after)
	}
	var fixtures []doctor
	var previous time.Time
	empty := false
	for _, d := range got.Items {
		if strings.HasSuffix(d.FullName, suffix) {
			fixtures = append(fixtures, d)
		}
		if len(d.Shifts) == 0 {
			t.Fatalf("doctor without a shift: %s", d.FullName)
		}
		lastEnd := day
		for _, s := range d.Shifts {
			start, stop := parse(s.StartsAt), parse(s.EndsAt)
			if start.Before(lastEnd) || !start.Before(stop) || !stop.After(asOf) || stop.After(end) {
				t.Fatalf("invalid or unordered shift: %+v", s)
			}
			lastEnd = stop
		}
		if len(d.StartsAt) == 0 {
			empty = true
			continue
		}
		nearest := parse(d.StartsAt[0])
		if empty || nearest.Before(previous) {
			t.Fatalf("doctor out of order: %s", d.FullName)
		}
		previous = nearest
		var last time.Time
		for _, value := range d.StartsAt {
			start := parse(value)
			if !start.After(last) || start.Before(day) || start.Before(asOf) || start.Add(30*time.Minute).After(end) {
				t.Fatalf("duplicate, unordered or out-of-range slot: %s", value)
			}
			last = start
		}
	}
	lastZ := end.Add(-45 * time.Minute)
	lastB := end.Add(-30 * time.Minute)
	want := []doctor{
		{keys[doc], "Z" + suffix, "Терапия", []string{stamp(at(0)), stamp(at(120)), stamp(at(212)), stamp(lastZ)}, []publicShift{
			{stamp(day), stamp(at(179))}, {stamp(at(212)), stamp(at(242))}, {stamp(lastZ), stamp(end)},
		}},
		{keys[late], "Z" + suffix, "Терапия", []string{stamp(lastB)}, []publicShift{{stamp(lastB), stamp(end)}}},
		{keys[busy], "A" + suffix, "Терапия", nil, []publicShift{{stamp(at(300)), stamp(at(330))}}},
	}
	if !slices.EqualFunc(fixtures, want, func(a, b doctor) bool {
		return a.PublicKey == b.PublicKey && a.FullName == b.FullName && a.Specialty == b.Specialty &&
			slices.Equal(a.StartsAt, b.StartsAt) && slices.Equal(a.Shifts, b.Shifts)
	}) {
		t.Fatalf("public doctors: got %+v, want %+v", fixtures, want)
	}
	for _, invalidDate := range []string{"2026-04-31", day.AddDate(0, 0, -2).Format(time.DateOnly), day.AddDate(0, 0, 7).Format(time.DateOnly)} {
		r := proofRequest(t, mux, ctx, http.MethodGet, "/v1/public/availability?date="+invalidDate, "")
		if r.Code != http.StatusBadRequest {
			t.Errorf("date %q: HTTP %d, want 400", invalidDate, r.Code)
		}
	}
	for _, req := range []struct{ method, path, body string }{
		{http.MethodGet, "/v1/schedules", ""},
		{http.MethodGet, "/v1/appointments", ""},
		{http.MethodPost, "/v1/appointments", "{}"},
	} {
		if r := proofRequest(t, mux, ctx, req.method, req.path, req.body); r.Code != http.StatusUnauthorized {
			t.Errorf("anonymous %s %s: got HTTP %d, want 401", req.method, req.path, r.Code)
		}
	}
}
