package iam

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"strconv"
	"strings"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

const (
	defaultPageSize = 50
	maxPageSize     = 100
	staffGuardKey   = "staff_state_guard"
)

type spec struct{ table, kind, fields, order string }

var (
	staffSpec = spec{"staff", "staff", `'staff/'||x.id name,x.full_name,x.specialty,x.login,x.role,x.active,x.version::text etag`, "x.full_name,x.id"}
	staffDirectorySpec = spec{"staff", "staff", `'staff/'||x.id name,x.full_name,x.specialty,x.role,x.active,x.version::text etag`, "x.full_name,x.id"}
)

func staffProjection(role string) spec {
	if role == "admin" {
		return staffSpec
	}
	return staffDirectorySpec
}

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

func one[M proto.Message](ctx context.Context, db pgx.Tx, sp spec, uid string, m M) (M, error) {
	f := filter{[]string{"x.id=$1"}, []any{uid}}
	var b []byte
	e := db.QueryRow(ctx, selection(sp, f), uid).Scan(&b)
	if e == nil {
		e = protojson.Unmarshal(b, m)
	}
	return m, e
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

func (o *op) allow(roles ...string) error {
	for _, role := range roles {
		if role == o.role {
			return nil
		}
	}
	return denied()
}

func (o *op) saved(ctx context.Context, sp spec, uid string, out proto.Message) error {
	if e := o.journal.Success(ctx, o.db, o.actor, o.method, sp.kind, uid, "", "", ""); e != nil {
		return e
	}
	_, e := one(ctx, o.db, sp, uid, out)
	return e
}

func validStaff(r *pb.Staff) error {
	if r == nil || !present(r.FullName) || !present(r.Login) {
		return invalid("Укажите ФИО и логин")
	}
	switch r.Role {
	case "admin", "registrar":
	case "doctor":
		if !present(r.Specialty) {
			return invalid("Укажите специальность")
		}
	default:
		return invalid("Неизвестная роль")
	}
	return nil
}

func staffState(ctx context.Context, o *op, uid string) (string, bool, error) {
	if _, e := o.db.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,5))`, staffGuardKey); e != nil {
		return "", false, e
	}
	var role string
	var active bool
	e := o.db.QueryRow(ctx, `SELECT role,active FROM staff WHERE id=$1`, uid).Scan(&role, &active)
	return role, active, e
}

func lastAdmin(ctx context.Context, o *op, uid, role string, active bool, nextRole string, nextActive bool) error {
	if role != "admin" || !active || (nextRole == "admin" && nextActive) {
		return nil
	}
	var single bool
	if e := o.db.QueryRow(ctx, `SELECT NOT EXISTS(SELECT 1 FROM staff WHERE active AND role='admin' AND id<>$1)`, uid).Scan(&single); e != nil {
		return e
	}
	if single {
		return state("Нельзя снять последнего активного администратора")
	}
	return nil
}

func (s *Service) CreateStaff(ctx context.Context, token string, r *pb.CreateStaffRequest) (*pb.Staff, error) {
	return run(ctx, s, token, "CreateStaff", tx.Command, r, func(o *op, c context.Context, r *pb.CreateStaffRequest) (*pb.Staff, error) {
		if e := o.allow("admin"); e != nil {
			return nil, e
		}

		p := r.Resource
		if e := validStaff(p); e != nil {
			return nil, e
		}
		if e := checkPassword(r.Password); e != nil {
			return nil, e
		}

		digest := commandDigest("CreateStaff", p.FullName, p.Specialty, p.Login, p.Role, r.Password)
		replayed, raw, e := o.begin(c, "CreateStaff", r.RequestId, "staff", digest)
		if e != nil {
			return nil, e
		}
		if replayed {
			out := new(pb.Staff)
			return out, replayResponse(raw, out)
		}

		h, e := hashPassword(r.Password)
		if e != nil {
			return nil, e
		}

		var uid string
		e = o.db.QueryRow(c, `INSERT INTO staff(full_name,specialty,login,password_hash,role,active) VALUES($1,NULLIF($2,''),$3,$4,$5,true) RETURNING id`, p.FullName, p.Specialty, p.Login, h, p.Role).Scan(&uid)
		if e != nil {
			return nil, e
		}

		out := new(pb.Staff)
		if e := o.saved(c, staffSpec, uid, out); e != nil {
			return nil, e
		}
		if e := o.finish(c, "CreateStaff", r.RequestId, "staff", uid, digest, out); e != nil {
			return nil, e
		}
		return out, nil
	})
}

func (s *Service) UpdateStaff(ctx context.Context, token string, r *pb.UpdateStaffRequest) (*pb.Staff, error) {
	return run(ctx, s, token, "UpdateStaff", tx.Command, r, func(o *op, c context.Context, r *pb.UpdateStaffRequest) (*pb.Staff, error) {
		if e := o.allow("admin"); e != nil {
			return nil, e
		}

		p := r.Resource
		if e := validStaff(p); e != nil {
			return nil, e
		}

		uid, e := id(p.Name, "staff")
		if e != nil {
			return nil, e
		}
		if e = verifyTag(c, o, uid, p.Etag); e != nil {
			return nil, e
		}

		role, active, e := staffState(c, o, uid)
		if e != nil {
			return nil, e
		}

		if uid == o.actor && p.Role != role {
			return nil, state("Нельзя изменить собственную роль")
		}
		if e = lastAdmin(c, o, uid, role, active, p.Role, active); e != nil {
			return nil, e
		}

		if _, e = o.db.Exec(c, `UPDATE staff SET full_name=$2,specialty=coalesce(NULLIF($3,''),specialty),login=$4 WHERE id=$1`, uid, p.FullName, p.Specialty, p.Login); e != nil {
			return nil, e
		}
		if _, e = o.db.Exec(c, `SELECT set_staff_state(id,$2,active,$3) FROM staff WHERE id=$1`, uid, p.Role, o.actor); e != nil {
			return nil, e
		}

		out := new(pb.Staff)
		if e := o.saved(c, staffSpec, uid, out); e != nil {
			return nil, e
		}
		return out, nil
	})
}

func (s *Service) DisableStaff(ctx context.Context, token string, r *pb.DisableStaffRequest) (*pb.Staff, error) {
	return run(ctx, s, token, "DisableStaff", tx.Command, r, func(o *op, c context.Context, r *pb.DisableStaffRequest) (*pb.Staff, error) {
		if e := o.allow("admin"); e != nil {
			return nil, e
		}

		uid, e := id(r.Name, "staff")
		if e != nil {
			return nil, e
		}
		if e = verifyTag(c, o, uid, r.Etag); e != nil {
			return nil, e
		}

		role, active, e := staffState(c, o, uid)
		if e != nil {
			return nil, e
		}

		if uid == o.actor {
			return nil, state("Нельзя отключить собственную учётную запись")
		}
		if e = lastAdmin(c, o, uid, role, active, role, false); e != nil {
			return nil, e
		}

		if _, e = o.db.Exec(c, `SELECT set_staff_state(id,role,false,$2) FROM staff WHERE id=$1`, uid, o.actor); e != nil {
			return nil, e
		}

		out := new(pb.Staff)
		if e := o.saved(c, staffSpec, uid, out); e != nil {
			return nil, e
		}
		return out, nil
	})
}

func (s *Service) ListStaff(ctx context.Context, token string, r *pb.ListStaffRequest) (*pb.ListStaffResponse, error) {
	return run(ctx, s, token, "ListStaff", tx.Query, r, func(o *op, c context.Context, r *pb.ListStaffRequest) (*pb.ListStaffResponse, error) {
		size, off, e := paging(r.PageSize, r.PageToken)
		if e != nil {
			return nil, e
		}
		sp := staffProjection(o.role)
		f := filter{}
		if o.role != "admin" {
			f.add("x.role='doctor' AND x.active")
		}
		if r.Role != "" {
			f.add("x.role=" + f.arg(r.Role))
		}
		if r.ActiveOnly {
			f.add("x.active")
		}
		var total int32
		if e = o.db.QueryRow(c, `SELECT count(*) FROM `+sp.table+` x`+f.sql(), f.args...).Scan(&total); e != nil {
			return nil, e
		}
		xs, e := collect(c, o.db, selection(sp, f)+" LIMIT "+strconv.Itoa(size+1)+" OFFSET "+strconv.Itoa(off), f.args, func() *pb.Staff { return new(pb.Staff) })
		if e != nil {
			return nil, e
		}
		xs, t, e := pageEnd(xs, size, off)
		return &pb.ListStaffResponse{Items: xs, NextPageToken: t, TotalCount: total}, e
	})
}

func (s *Service) GetStaff(ctx context.Context, token string, r *pb.GetStaffRequest) (*pb.Staff, error) {
	return run(ctx, s, token, "GetStaff", tx.Query, r, func(o *op, c context.Context, r *pb.GetStaffRequest) (*pb.Staff, error) {
		uid, e := id(r.Name, "staff")
		if e != nil {
			return nil, e
		}
		f := filter{}
		if o.role != "admin" {
			f.add("x.role='doctor' AND x.active")
		}
		f.add("x.id=" + f.arg(uid))
		out := new(pb.Staff)
		if _, e := getInto(c, o.db, selection(staffProjection(o.role), f), f.args, out); e != nil {
			if errors.Is(e, pgx.ErrNoRows) && o.role == "doctor" {
				return nil, denied()
			}
			return nil, e
		}
		return out, nil
	})
}

func id(name, kind string) (string, error) {
	v, ok := strings.CutPrefix(name, kind+"/")
	if !ok || !validUUID(v) {
		return "", invalid("Неверный идентификатор")
	}
	return strings.ToLower(v), nil
}

func validUUID(v string) bool {
	u, e := uuid.Parse(v)
	return e == nil && len(v) == 36 && u != uuid.Nil
}

func checkTag(tag string, n int) error {
	if tag == "" {
		return invalid("Требуется etag")
	}
	if tag != strconv.Itoa(n) {
		return stale()
	}
	return nil
}

func verifyTag(ctx context.Context, o *op, uid, tag string) error {
	var v int
	if e := o.db.QueryRow(ctx, "SELECT version FROM staff WHERE id=$1 FOR UPDATE", uid).Scan(&v); e != nil {
		return e
	}
	return checkTag(tag, v)
}

func present(v string) bool { return strings.TrimSpace(v) != "" }

func getInto[M proto.Message](ctx context.Context, db pgx.Tx, query string, args []any, m M) (M, error) {
	var b []byte
	e := db.QueryRow(ctx, query, args...).Scan(&b)
	if e == nil {
		e = protojson.Unmarshal(b, m)
	}
	return m, e
}
