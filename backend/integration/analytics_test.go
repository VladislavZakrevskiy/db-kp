package integration

import (
	"context"
	"os"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/transport"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/known/emptypb"
)

func TestAnalyticsPublication(t *testing.T) {
	ctx := t.Context()
	owner, pool := testPools(t)
	s := transport.New(application.New(pool, []byte(uuid.NewString())))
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

	snapshot := func() (runs, rows int) {
		t.Helper()
		if err := owner.QueryRow(ctx, `SELECT count(*), (SELECT count(*) FROM bi_publish.mart_monthly)
			FROM bi_publish.snapshot_run`).Scan(&runs, &rows); err != nil {
			t.Fatal(err)
		}
		return runs, rows
	}
	baseline, initialRows := snapshot()
	for _, table := range []string{"bi_publish.snapshot_status", "bi_publish.snapshot_run"} {
		must(owner.Exec(ctx, `ALTER TABLE `+table+` ADD CONSTRAINT analytics_test_failure CHECK (false) NOT VALID`))
		_, err := s.RefreshAnalytics(admin, r)
		must(owner.Exec(ctx, `ALTER TABLE `+table+` DROP CONSTRAINT analytics_test_failure`))
		if err == nil {
			t.Fatal("failed publication acknowledged: " + table)
		}
		runs, rows := snapshot()
		if runs != baseline || rows != initialRows || must(s.GetAnalyticsStatus(admin, r)).GetRefreshedAt() != before.GetRefreshedAt() {
			t.Fatal("failed publication changed the snapshot")
		}
	}
	after := must(s.RefreshAnalytics(admin, r)).GetRefreshedAt()
	stamp, err := time.Parse(time.RFC3339Nano, after)
	if err != nil || after == before.GetRefreshedAt() || must(s.GetAnalyticsStatus(admin, r)).GetRefreshedAt() != after {
		t.Fatal("publication did not return a new timestamp")
	}
	if runs, rows := snapshot(); runs != baseline+1 || rows <= initialRows {
		t.Fatal("expected one new snapshot with monthly data")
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
		(SELECT ROW(sum(working_minutes),sum(completed_minutes),sum(completed_count),sum(bookings),sum(cancelled))
		 FROM bi_publish.clinic_monthly) =
		(SELECT ROW(sum(working_minutes),sum(completed_minutes),sum(completed_started_count),sum(bookings),sum(cancelled))
		 FROM bi_publish.mart_monthly WHERE is_doctor AND snapshot_id=(SELECT snapshot_id FROM bi_publish.snapshot_status))`).Scan(&consistent); err != nil {
		t.Fatal(err)
	}
	if !consistent {
		t.Fatal("clinic totals differ from the published snapshot")
	}
}
