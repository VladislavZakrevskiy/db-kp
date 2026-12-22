package analytics

import (
	"context"
	"strconv"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
)

var workloadSpec = dbread.Spec{
	Table: "mv_monthly_workload", Kind: "monthlyWorkloads",
	Fields: `'staff/'||x.doctor_id doctor,to_char(x.month_start,'YYYY-MM') AS month,x.working_minutes::float8,x.completed_minutes::float8,x.completed_count,x.utilization::float8,x.delta::float8,(SELECT refreshed_at FROM bi_publish.snapshot_status) refreshed_at`,
	Order:  "x.month_start,x.doctor_id",
}

func (u *op) allow(roles ...string) error {
	for _, role := range roles {
		if role == u.role {
			return nil
		}
	}
	return denied()
}

func (s *Service) ListMonthlyWorkloads(ctx context.Context, token string, r *pb.ListMonthlyWorkloadsRequest) (*pb.ListMonthlyWorkloadsResponse, error) {
	return run(ctx, s, token, "ListMonthlyWorkloads", tx.Query, r, func(u *op, c context.Context, r *pb.ListMonthlyWorkloadsRequest) (*pb.ListMonthlyWorkloadsResponse, error) {
		if e := u.allow("admin"); e != nil {
			return nil, e
		}

		p, e := dbread.ParsePage(r.PageSize, r.PageToken, false)
		if e != nil {
			return nil, e
		}

		f := dbread.Filter{}
		if r.Month != "" {
			if _, er := time.Parse("2006-01", r.Month); er != nil {
				return nil, invalid("Месяц в формате YYYY-MM")
			}
			f.Add("x.month_start=" + f.Arg(r.Month+"-01"))
		}

		var total int32
		if e = u.db.QueryRow(c, `SELECT count(*) FROM `+workloadSpec.Table+` x`+f.SQL(), f.Args...).Scan(&total); e != nil {
			return nil, e
		}

		xs, e := dbread.Collect(c, u.db, workloadSpec.Select(f)+" LIMIT "+strconv.Itoa(p.Limit+1)+" OFFSET "+strconv.Itoa(p.Offset), f.Args, func() *pb.Workload { return new(pb.Workload) })
		if e != nil {
			return nil, e
		}
		xs, t := dbread.Trim(xs, p, nil)
		return &pb.ListMonthlyWorkloadsResponse{Items: xs, NextPageToken: t, TotalCount: total}, nil
	})
}
