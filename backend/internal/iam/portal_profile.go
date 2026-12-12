package iam

import (
	"context"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"google.golang.org/protobuf/types/known/emptypb"
)

func (o *portalOp) profile(ctx context.Context) (*pb.PortalProfile, error) {
	p := new(pb.PortalProfile)
	err := o.db.QueryRow(ctx, `SELECT login,full_name,phone,coalesce(to_char(birth_date,'YYYY-MM-DD'),''),version::text,
		EXISTS(SELECT FROM patient_account_link WHERE account_id=a.id AND status='active') FROM portal_account a WHERE id=$1`, o.account).
		Scan(&p.Login, &p.FullName, &p.Phone, &p.BirthDate, &p.Etag, &p.Linked)
	return p, err
}

func (s *Service) GetMyProfile(ctx context.Context, bearer string, r *emptypb.Empty) (*pb.PortalProfile, error) {
	return portal(ctx, s, bearer, "GetMyProfile", func(o *portalOp) (*pb.PortalProfile, error) { return o.profile(ctx) })
}

func (s *Service) UpdateMyProfile(ctx context.Context, bearer string, r *pb.UpdateMyProfileRequest) (*pb.PortalProfile, error) {
	return portal(ctx, s, bearer, "UpdateMyProfile", func(o *portalOp) (*pb.PortalProfile, error) {
		name, phone := strings.TrimSpace(r.FullName), strings.TrimSpace(r.Phone)
		if name == "" || phone == "" || strings.ContainsAny(name, "\x00\r\n") || strings.ContainsAny(phone, "\x00\r\n") {
			return nil, invalid("Укажите имя и телефон")
		}
		dob, err := time.Parse(time.DateOnly, r.BirthDate)
		if err != nil || dob.Year() < 1 {
			return nil, invalid("Некорректная дата рождения")
		}
		var version int
		var today time.Time
		if err = o.db.QueryRow(ctx, `SELECT version,(now() AT TIME ZONE 'Europe/Moscow')::date FROM portal_account WHERE id=$1`, o.account).Scan(&version, &today); err != nil {
			return nil, err
		}
		if err = checkTag(r.Etag, version); err != nil {
			return nil, err
		}
		if dob.AddDate(18, 0, 0).After(today) {
			return nil, invalid("Кабинет доступен с 18 лет")
		}
		if _, err = o.db.Exec(ctx, `UPDATE portal_account SET full_name=$2,phone=$3,birth_date=$4,version=version+1 WHERE id=$1`, o.account, name, phone, dob); err != nil {
			return nil, err
		}
		return o.profile(ctx)
	})
}
