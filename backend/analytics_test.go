package main

import (
	"context"
	"os"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/known/emptypb"
)

func TestAnalyticsPublication(t *testing.T) {
	ownerURL := os.Getenv("TEST_DATABASE_URL")
	if ownerURL == "" {
		t.Skip("set TEST_DATABASE_URL to an initialized test database")
	}
	ctx := t.Context()
	owner := must(pgxpool.New(ctx, ownerURL))
	defer owner.Close()
	app := must(pgxpool.New(ctx, os.Getenv("DATABASE_URL")))
	defer app.Close()
	s := &server{app: application.New(app, []byte(uuid.NewString()))}
	login := func(role string) context.Context {
		session := must(s.Login(ctx, &pb.LoginRequest{Login: role, Password: os.Getenv("DEMO_PASSWORD")}))
		return metadata.NewIncomingContext(ctx, metadata.Pairs("authorization", "Bearer "+session.Token))
	}
	r := &emptypb.Empty{}
	admin := login("admin")
	for _, user := range []string{"doctor", "registrar"} {
		c := login(user)
		_, err := s.GetAnalyticsStatus(c, r)
		expectCode(t, err, codes.PermissionDenied)
		_, err = s.RefreshAnalytics(c, r)
		expectCode(t, err, codes.PermissionDenied)
	}
	var hasSnapshot bool
	if err := owner.QueryRow(ctx, `SELECT EXISTS(SELECT FROM bi_publish.snapshot_status)`).Scan(&hasSnapshot); err != nil {
		t.Fatal(err)
	}
	before := must(s.GetAnalyticsStatus(admin, r))
	if hasSnapshot != (before.RefreshedAt != nil) {
		t.Fatal("status does not distinguish an absent publication")
	}

	holder := must(owner.Begin(ctx))
	must(holder.Exec(ctx, `SELECT pg_advisory_xact_lock(8937141)`))
	bounded, cancel := context.WithTimeout(admin, time.Second)
	_, err := s.RefreshAnalytics(bounded, r)
	cancel()
	if e := holder.Rollback(ctx); e != nil {
		t.Fatal(e)
	}
	expectCode(t, err, codes.FailedPrecondition)

	key := uuid.NewString()
	must(owner.Exec(ctx, `INSERT INTO bi_publish.capacity_monthly (month_start,current_specialty,working_minutes,completed_minutes,completed_count,refreshed_at) VALUES(current_date,$1,0,0,0,clock_timestamp())`, key))
	defer func() {
		must(owner.Exec(ctx, `DELETE FROM bi_publish.capacity_monthly WHERE current_specialty=$1`, key))
	}()
	audits := func() int {
		var n int
		if err := owner.QueryRow(ctx, `SELECT count(*) FROM audit_entry WHERE action='RefreshAnalytics' AND outcome='SUCCESS'`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	baseline := audits()
	assertSnapshot := func(hasSentinel bool, stamp string) {
		t.Helper()
		var found bool
		if err := owner.QueryRow(ctx, `SELECT EXISTS(SELECT FROM bi_publish.capacity_monthly WHERE current_specialty=$1)`, key).Scan(&found); err != nil {
			t.Fatal(err)
		}
		if found != hasSentinel || must(s.GetAnalyticsStatus(admin, r)).GetRefreshedAt() != stamp {
			t.Fatal("publication and timestamp did not change atomically")
		}
	}
	for _, fault := range []struct{ table, check string }{
		{"bi_publish.snapshot_status", "false"},
		{"audit_entry", "action <> 'RefreshAnalytics' OR outcome <> 'SUCCESS'"},
	} {
		must(owner.Exec(ctx, `ALTER TABLE `+fault.table+` ADD CONSTRAINT analytics_test_failure CHECK (`+fault.check+`) NOT VALID`))
		_, err := s.RefreshAnalytics(admin, r)
		must(owner.Exec(ctx, `ALTER TABLE `+fault.table+` DROP CONSTRAINT analytics_test_failure`))
		if err == nil {
			t.Fatal("failed publication acknowledged: " + fault.table)
		}
		assertSnapshot(true, before.GetRefreshedAt())
		if audits() != baseline {
			t.Fatal("failed publication has a success audit")
		}
	}
	after := must(s.RefreshAnalytics(admin, r)).GetRefreshedAt()
	if _, err := time.Parse(time.RFC3339Nano, after); err != nil || after == before.GetRefreshedAt() {
		t.Fatal("publication did not return a new timestamp")
	}
	assertSnapshot(false, after)
	if audits() != baseline+1 {
		t.Fatal("expected exactly one committed refresh event")
	}
	stamp, parseErr := time.Parse(time.RFC3339Nano, after)
	if parseErr != nil {
		t.Fatal(parseErr)
	}
	var rows, stamps int
	var minStamp time.Time
	if err := owner.QueryRow(ctx, `SELECT count(*),count(DISTINCT refreshed_at),min(refreshed_at) FROM bi_publish.clinic_monthly`).Scan(&rows, &stamps, &minStamp); err != nil {
		t.Fatal(err)
	}
	if rows == 0 || stamps != 1 || !minStamp.Equal(stamp) {
		t.Fatalf("clinic_monthly rows=%d stamps=%d min=%s, want non-empty and %s", rows, stamps, minStamp, after)
	}
	var consistent bool
	if err := owner.QueryRow(ctx, `SELECT
		(SELECT sum(working_minutes) FROM bi_publish.clinic_monthly)=(SELECT sum(working_minutes) FROM bi_publish.capacity_monthly)
		AND (SELECT sum(completed_minutes) FROM bi_publish.clinic_monthly)=(SELECT sum(completed_minutes) FROM bi_publish.capacity_monthly)
		AND (SELECT sum(completed_count) FROM bi_publish.clinic_monthly)=(SELECT sum(completed_count) FROM bi_publish.capacity_monthly)
		AND (SELECT sum(bookings) FROM bi_publish.clinic_monthly)=(SELECT sum(booking_count) FROM bi_publish.booking_monthly)
		AND (SELECT sum(cancelled) FROM bi_publish.clinic_monthly)=(SELECT sum(booking_count) FROM bi_publish.booking_monthly WHERE status='CANCELLED')`).Scan(&consistent); err != nil {
		t.Fatal(err)
	}
	if !consistent {
		t.Fatal("curated mart totals do not reconcile with the raw marts")
	}
	var latest time.Time
	if err := owner.QueryRow(ctx, `SELECT max(refreshed_at) FROM bi_publish.snapshot_run`).Scan(&latest); err != nil {
		t.Fatal(err)
	}
	if !latest.Equal(stamp) {
		t.Fatalf("snapshot history latest = %s, want %s", latest, after)
	}
}
