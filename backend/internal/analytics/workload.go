package analytics

import (
	"context"
	"encoding/base64"
	"fmt"
	"strconv"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

const (
	defaultPageSize = 50
	maxPageSize     = 100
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

func collect[M proto.Message](ctx context.Context, db pgx.Tx, query string, args []any, mk func() M) ([]M, error) {
	rows, e := db.Query(ctx, query, args...)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	var out []M
	for rows.Next() {
		var b []byte
		if e = rows.Scan(&b); e != nil {
			return nil, e
		}
		m := mk()
		if e = protojson.Unmarshal(b, m); e != nil {
			return nil, e
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func paging(size int32, token string) (int, int, error) {
	if size < 0 || size > maxPageSize {
		return 0, 0, invalid("Некорректный page_size")
	}
	if size == 0 {
		size = defaultPageSize
	}
	if token == "" {
		return int(size), 0, nil
	}
	b, e := base64.RawURLEncoding.DecodeString(token)
	if e != nil {
		return 0, 0, invalid("Некорректный page_token")
	}
	off, e := strconv.Atoi(string(b))
	if e != nil || off < 0 || off > 1<<30 {
		return 0, 0, invalid("Некорректный page_token")
	}
	return int(size), off, nil
}

func pageEnd[M proto.Message](xs []M, size, off int) ([]M, string, error) {
	if len(xs) <= size {
		return xs, "", nil
	}
	return xs[:size], base64.RawURLEncoding.EncodeToString([]byte(strconv.Itoa(off + size))), nil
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

		size, off, e := paging(r.PageSize, r.PageToken)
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

		xs, e := collect(c, u.db, selection(workloadSpec, f)+" LIMIT "+strconv.Itoa(size+1)+" OFFSET "+strconv.Itoa(off), f.args, func() *pb.Workload { return new(pb.Workload) })
		if e != nil {
			return nil, e
		}
		xs, t, e := pageEnd(xs, size, off)
		return &pb.ListMonthlyWorkloadsResponse{Items: xs, NextPageToken: t, TotalCount: total}, e
	})
}
