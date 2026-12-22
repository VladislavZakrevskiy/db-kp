package clinical

import (
	"context"
	"strings"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	regsql "github.com/VladislavZakrevskiy/db-kp/backend/internal/clinical/sql"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"google.golang.org/protobuf/proto"
)

func (u *operation) listResultQueue(ctx context.Context, r *pb.ListResultQueueRequest) (*pb.ListResultQueueResponse, error) {
	if e := u.allow("doctor"); e != nil {
		return nil, e
	}

	p, e := dbread.ParsePage(r.PageSize, r.PageToken, false)
	if e != nil {
		return nil, e
	}

	xs, e := dbread.Collect(ctx, u.db, resultSpec.Project(regsql.PendingResults, "x.referral_id"), []any{u.actor, p.Limit + 1, p.Offset}, func() *pb.Result { return new(pb.Result) })
	if e != nil {
		return nil, e
	}
	xs, t := dbread.Trim(xs, p, nil)

	var total int32
	if e := u.db.QueryRow(ctx, `SELECT count(*) FROM (`+strings.SplitN(regsql.PendingResults, "ORDER BY", 2)[0]+`) c`, u.actor).Scan(&total); e != nil {
		return nil, e
	}
	return &pb.ListResultQueueResponse{Items: xs, NextPageToken: t, TotalCount: total}, nil
}

func chartRows[M proto.Message](ctx context.Context, u *operation, sp dbread.Spec, p string, mk func() M) ([]M, error) {
	f := dbread.Filter{Where: []string{patientOf(sp) + "=$1"}, Args: []any{p}}
	return dbread.Collect(ctx, u.db, sp.Select(f), f.Args, mk)
}

func (u *operation) getChart(ctx context.Context, r *pb.GetChartRequest) (*pb.Chart, error) {
	if e := u.allow("doctor"); e != nil {
		return nil, e
	}

	p, e := id(r.Name, "patients")
	if e != nil {
		return nil, e
	}

	var ok bool
	if e = u.db.QueryRow(ctx, "SELECT "+chartRight("$1", "$2"), p, u.actor).Scan(&ok); e != nil {
		return nil, e
	}
	if e = chartAccess(u.role, ok); e != nil {
		return nil, e
	}

	c := new(pb.Chart)
	if c.Patient, e = dbread.ByID(ctx, u.db, patientSpec, p, new(pb.Patient)); e != nil {
		return nil, e
	}
	if c.Encounters, e = chartRows(ctx, u, encounterSpec, p, func() *pb.Encounter { return new(pb.Encounter) }); e != nil {
		return nil, e
	}
	if c.Records, e = chartRows(ctx, u, recordSpec, p, func() *pb.Record { return new(pb.Record) }); e != nil {
		return nil, e
	}
	if c.Prescriptions, e = chartRows(ctx, u, prescriptionSpec, p, func() *pb.Prescription { return new(pb.Prescription) }); e != nil {
		return nil, e
	}
	if c.Referrals, e = chartRows(ctx, u, referralSpec, p, func() *pb.Referral { return new(pb.Referral) }); e != nil {
		return nil, e
	}
	if c.Results, e = chartRows(ctx, u, resultSpec, p, func() *pb.Result { return new(pb.Result) }); e != nil {
		return nil, e
	}
	c.Reviews, e = chartRows(ctx, u, reviewSpec, p, func() *pb.Review { return new(pb.Review) })
	if e != nil {
		return c, e
	}

	if e = audit(ctx, u, "patient", p, "", "", ""); e != nil {
		return c, e
	}
	return c, nil
}
