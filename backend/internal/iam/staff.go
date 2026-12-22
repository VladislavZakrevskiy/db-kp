package iam

import (
	"context"
	"errors"
	"strconv"
	"strings"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/proto"
)

const staffGuardKey = "staff_state_guard"

var (
	staffSpec = dbread.Spec{
		Table: "staff", Kind: "staff",
		Fields: `'staff/'||x.id name,x.full_name,x.specialty,x.login,x.role,x.active,x.version::text etag`,
		Order:  "x.full_name,x.id",
	}
	staffDirectorySpec = dbread.Spec{
		Table: "staff", Kind: "staff",
		Fields: `'staff/'||x.id name,x.full_name,x.specialty,x.role,x.active,x.version::text etag`,
		Order:  "x.full_name,x.id",
	}
)

func staffProjection(role string) dbread.Spec {
	if role == "admin" {
		return staffSpec
	}
	return staffDirectorySpec
}

func (o *op) allow(roles ...string) error {
	for _, role := range roles {
		if role == o.role {
			return nil
		}
	}
	return denied()
}

func (o *op) saved(ctx context.Context, sp dbread.Spec, uid string, out proto.Message) error {
	if e := o.journal.Success(ctx, o.db, o.actor, o.method, sp.Kind, uid, "", "", ""); e != nil {
		return e
	}
	_, e := dbread.ByID(ctx, o.db, sp, uid, out)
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
		p, e := dbread.ParsePage(r.PageSize, r.PageToken, false)
		if e != nil {
			return nil, e
		}
		sp := staffProjection(o.role)
		f := dbread.Filter{}
		if o.role != "admin" {
			f.Add("x.role='doctor' AND x.active")
		}
		if r.Role != "" {
			f.Add("x.role=" + f.Arg(r.Role))
		}
		if r.ActiveOnly {
			f.Add("x.active")
		}
		var total int32
		if e = o.db.QueryRow(c, `SELECT count(*) FROM `+sp.Table+` x`+f.SQL(), f.Args...).Scan(&total); e != nil {
			return nil, e
		}
		xs, e := dbread.Collect(c, o.db, sp.Select(f)+" LIMIT "+strconv.Itoa(p.Limit+1)+" OFFSET "+strconv.Itoa(p.Offset), f.Args, func() *pb.Staff { return new(pb.Staff) })
		if e != nil {
			return nil, e
		}
		xs, t := dbread.Trim(xs, p, nil)
		return &pb.ListStaffResponse{Items: xs, NextPageToken: t, TotalCount: total}, nil
	})
}

func (s *Service) GetStaff(ctx context.Context, token string, r *pb.GetStaffRequest) (*pb.Staff, error) {
	return run(ctx, s, token, "GetStaff", tx.Query, r, func(o *op, c context.Context, r *pb.GetStaffRequest) (*pb.Staff, error) {
		uid, e := id(r.Name, "staff")
		if e != nil {
			return nil, e
		}
		f := dbread.Filter{}
		if o.role != "admin" {
			f.Add("x.role='doctor' AND x.active")
		}
		f.Add("x.id=" + f.Arg(uid))
		out := new(pb.Staff)
		if _, e := dbread.DecodeOne(c, o.db, staffProjection(o.role).Select(f), f.Args, out); e != nil {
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
