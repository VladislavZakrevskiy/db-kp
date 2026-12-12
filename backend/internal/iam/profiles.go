package iam

import (
	"context"
	"errors"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/emptypb"
)

const (
	clinicToday     = `(clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date`
	adultAccount    = `a.active AND a.birth_date IS NOT NULL AND (a.birth_date+interval '18 years')::date<=` + clinicToday
	minorChart      = `p.minor_verified_by IS NOT NULL AND p.birth_date<=` + clinicToday + ` AND (p.birth_date+interval '18 years')::date>` + clinicToday
	usableAuthority = `r.status='ACTIVE' AND r.valid_from<=clock_timestamp() AND clock_timestamp()<r.valid_until AND ` + adultAccount + ` AND ` + minorChart
	permissionList  = `ARRAY(SELECT permission FROM representation_permission WHERE representation_id=r.id ORDER BY permission)`
	profileSource   = ` FROM patient_representative r JOIN patient p ON p.id=r.patient_id JOIN portal_account a ON a.id=r.account_id
	 WHERE r.account_id=$1`
)

// ProfileAccess is scoped to the current transaction, never to the session.
type ProfileAccess struct {
	Patient, Representation, Version string
	Book, Manage, Medical            bool
}

// ResolveProfile is for explicit represented profiles only. Call PortalActor
// first. Commands hold the authority through receipt lookup and mutation.
// A denied result can retain the account's own authority and recipient IDs
// for the audit log, but never grants permissions.
func ResolveProfile(ctx context.Context, db pgx.Tx, account, profile string, lock bool) (*ProfileAccess, error) {
	uid, err := id(profile, "profiles")
	if err != nil || !validUUID(account) {
		return nil, denied()
	}
	if lock {
		// Use a fresh statement for time and state after waiting for a change.
		if _, err = db.Exec(ctx, `SELECT id FROM patient_representative WHERE account_id=$1 AND id=$2 FOR SHARE`, account, uid); err != nil {
			return nil, err
		}
	}
	out := &ProfileAccess{Representation: uid}
	var permissions []string
	err = db.QueryRow(ctx, `SELECT r.patient_id,r.version::text,
		CASE WHEN `+usableAuthority+` THEN `+permissionList+` END`+profileSource+` AND r.id=$2`, account, uid).
		Scan(&out.Patient, &out.Version, &permissions)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, denied()
	}
	if err != nil {
		return nil, err
	}
	if len(permissions) == 0 {
		return out, denied()
	}
	for _, permission := range permissions {
		switch permission {
		case "BOOK":
			out.Book = true
		case "MANAGE":
			out.Manage = true
		case "MEDICAL":
			out.Medical = true
		}
	}
	return out, nil
}

func (s *Service) ListMyProfiles(ctx context.Context, token string, r *emptypb.Empty) (*pb.ListMyProfilesResponse, error) {
	return portal(ctx, s, token, "ListMyProfiles", func(o *portalOp) (*pb.ListMyProfilesResponse, error) {
		rows, err := o.db.Query(ctx, `SELECT 'profiles/'||r.id,p.full_name,r.basis_ref,r.version::text,
			least(r.valid_until,(p.birth_date+interval '18 years') AT TIME ZONE 'Europe/Moscow'),`+permissionList+profileSource+`
			AND `+usableAuthority+` AND EXISTS (SELECT FROM representation_permission WHERE representation_id=r.id) ORDER BY p.full_name,r.id`, o.account)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		self := &pb.FamilyProfile{Name: "profiles/self", DisplayName: "Я", Kind: "SELF", Permissions: []string{"BOOK", "MANAGE"}}
		if o.patient != "" {
			self.Permissions = append(self.Permissions, "MEDICAL")
		}
		out := &pb.ListMyProfilesResponse{Items: []*pb.FamilyProfile{self}}
		for rows.Next() {
			p := &pb.FamilyProfile{Kind: "CHILD"}
			var end time.Time
			if err = rows.Scan(&p.Name, &p.DisplayName, &p.BasisRef, &p.Etag, &end, &p.Permissions); err != nil {
				return nil, err
			}
			p.ValidUntil = end.UTC().Format(time.RFC3339Nano)
			out.Items = append(out.Items, p)
		}
		return out, rows.Err()
	})
}
