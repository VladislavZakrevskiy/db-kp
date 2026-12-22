package analytics

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
)

type spec struct{ table, kind, fields, order string }

var workloadSpec = spec{"mv_monthly_workload", "monthlyWorkloads", `'staff/'||x.doctor_id doctor,to_char(x.month_start,'YYYY-MM') AS month,x.working_minutes::float8,x.completed_minutes::float8,x.completed_count,x.utilization::float8,x.delta::float8,(SELECT refreshed_at FROM bi_publish.snapshot_status) refreshed_at`, "x.month_start,x.doctor_id"}

type filter struct {
	where []string
	args  []any
}

func (f *filter) arg(v any) string {
	f.args = append(f.args, v)
	return fmt.Sprintf("$%d", len(f.args))
}

func (f *filter) add(q string) { f.where = append(f.where, q) }

func (f *filter) sql() string {
	if len(f.where) == 0 {
		return ""
	}
	return " WHERE " + strings.Join(f.where, " AND ")
}

func selection(sp spec, f filter) string {
	return "SELECT row_to_json(o) FROM (SELECT " + sp.fields + " FROM " + sp.table + " x" + f.sql() + " ORDER BY " + sp.order + ") o"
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

		f := filter{}
		if r.Month != "" {
			if _, er := time.Parse("2006-01", r.Month); er != nil {
				return nil, invalid("Месяц в формате YYYY-MM")
			}
			f.add("x.month_start=" + f.arg(r.Month+"-01"))
		}

		var total int32
		if e = u.db.QueryRow(c, `SELECT count(*) FROM `+workloadSpec.table+` x`+f.sql(), f.args...).Scan(&total); e != nil {
			return nil, e
		}

		xs, e := dbread.Collect(c, u.db, selection(workloadSpec, f)+" LIMIT "+strconv.Itoa(p.Limit+1)+" OFFSET "+strconv.Itoa(p.Offset), f.args, func() *pb.Workload { return new(pb.Workload) })
		if e != nil {
			return nil, e
		}
		xs, t := dbread.Trim(xs, p, nil)
		return &pb.ListMonthlyWorkloadsResponse{Items: xs, NextPageToken: t, TotalCount: total}, nil
	})
}
