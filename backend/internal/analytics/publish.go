package analytics

import (
	"context"
	"errors"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/emptypb"
)

func status(at time.Time) *pb.AnalyticsStatus {
	stamp := at.UTC().Format(time.RFC3339Nano)
	return &pb.AnalyticsStatus{RefreshedAt: &stamp}
}

func (s *Service) GetAnalyticsStatus(ctx context.Context, token string, r *emptypb.Empty) (*pb.AnalyticsStatus, error) {
	return run(ctx, s, token, "GetAnalyticsStatus", tx.Query, r, func(u *op, c context.Context, _ *emptypb.Empty) (*pb.AnalyticsStatus, error) {
		if e := u.allow("admin"); e != nil {
			return nil, e
		}

		var at time.Time
		e := u.db.QueryRow(c, `SELECT refreshed_at FROM bi_publish.snapshot_status`).Scan(&at)
		if errors.Is(e, pgx.ErrNoRows) {
			return &pb.AnalyticsStatus{}, nil
		}
		if e != nil {
			return nil, e
		}
		return status(at), nil
	})
}

func (s *Service) RefreshAnalytics(ctx context.Context, token string, r *emptypb.Empty) (*pb.AnalyticsStatus, error) {
	return run(ctx, s, token, "RefreshAnalytics", tx.Command, r, func(u *op, c context.Context, _ *emptypb.Empty) (*pb.AnalyticsStatus, error) {
		if e := u.allow("admin"); e != nil {
			return nil, e
		}

		if _, e := u.db.Exec(c, `SET LOCAL statement_timeout='120s'`); e != nil {
			return nil, e
		}

		var locked bool
		if e := u.db.QueryRow(c, `SELECT pg_try_advisory_xact_lock(8937141)`).Scan(&locked); e != nil {
			return nil, e
		}
		if !locked {
			return nil, state("Витрины уже обновляются")
		}
		var at time.Time
		if e := u.db.QueryRow(c, `SELECT bi_publish.refresh_snapshot()`).Scan(&at); e != nil {
			return nil, e
		}

		if e := u.journal.Success(c, u.db, u.actor, u.method, "analytics", "", "", "", ""); e != nil {
			return nil, e
		}
		return status(at), nil
	})
}
