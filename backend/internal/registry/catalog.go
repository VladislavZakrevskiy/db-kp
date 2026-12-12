package registry

import (
	"context"
	"errors"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
)

func (o *op) catalogAccess(ctx context.Context, required bool) (bool, error) {
	var allowed bool
	if o.role == "admin" {
		if err := o.db.QueryRow(ctx, `SELECT catalog_manage FROM staff WHERE id=$1 AND active AND role='admin'`, o.actor).Scan(&allowed); err != nil {
			return false, err
		}
	}
	if required && !allowed {
		return false, denied()
	}
	return allowed, nil
}

const serviceColumns = `m.code,m.display_name,m.kind,m.description,m.preparation,m.min_age,m.max_age,
 m.requires_referral,m.active,m.version::text`

func serviceFields(m *pb.MedicalService) []any {
	return []any{&m.Code, &m.DisplayName, &m.Kind, &m.Description, &m.Preparation, &m.MinAge, &m.MaxAge,
		&m.RequiresReferral, &m.Active, &m.Etag}
}

const termsQuery = `SELECT ` + serviceColumns + `,coalesce(p.id::text,''),coalesce(p.price_kopecks,0),
 coalesce(p.currency,''),coalesce(p.duration_minutes,0),coalesce(p.valid_from::text,''),coalesce(p.valid_to::text,'')
 FROM medical_service m LEFT JOIN service_price p ON p.service_id=m.id AND NOT p.superseded
 AND daterange(p.valid_from,p.valid_to,'[)') @> $1::date`

func scanTerms(row pgx.Row) (*pb.ServiceTerms, error) {
	p := new(pb.ServicePrice)
	t := &pb.ServiceTerms{Service: new(pb.MedicalService)}
	fields := append(serviceFields(t.Service), &t.Version, &p.PriceKopecks, &p.Currency, &p.DurationMinutes, &p.ValidFrom, &p.ValidTo)
	if err := row.Scan(fields...); err != nil {
		return nil, err
	}
	if t.Version != "" {
		t.Price = p
	}
	return t, nil
}

func (s *Service) ListServices(ctx context.Context, token string, r *pb.ListServicesRequest) (*pb.ListServicesResponse, error) {
	if token == "" && !r.IncludeInactive {
		out, err := listServices(ctx, s.pool, r, false)
		if err != nil {
			return nil, s.classify(err)
		}
		return out, nil
	}
	return run(ctx, s, token, "ListServices", tx.Snapshot, r, func(o *op, ctx context.Context, r *pb.ListServicesRequest) (*pb.ListServicesResponse, error) {
		manage, err := o.catalogAccess(ctx, r.IncludeInactive)
		if err != nil {
			return nil, err
		}
		return listServices(ctx, o.db, r, manage)
	})
}

type catalogReader interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func listServices(ctx context.Context, db catalogReader, r *pb.ListServicesRequest, manage bool) (*pb.ListServicesResponse, error) {
	day, err := catalogDate(r.Date, false)
	if err != nil {
		return nil, err
	}
	rows, err := db.Query(ctx, termsQuery+` WHERE ($2 OR (m.active AND p.id IS NOT NULL))
 AND ($3='' OR m.code=$3) AND ($4='' OR EXISTS (
 SELECT FROM doctor_service ds JOIN staff d ON d.id=ds.doctor_id
 WHERE ds.service_id=m.id AND NOT ds.revoked AND daterange(ds.valid_from,ds.valid_to,'[)') @> $1::date
 AND d.active AND d.role='doctor' AND d.public_key::text=$4)) ORDER BY m.display_name,m.code`, day, r.IncludeInactive, r.Code, r.PublicKey)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := &pb.ListServicesResponse{CanManage: manage}
	for rows.Next() {
		item, err := scanTerms(rows)
		if err != nil {
			return nil, err
		}
		out.Items = append(out.Items, item)
	}
	return out, rows.Err()
}

// Lock the parent first: after waiting for a publisher, READ COMMITTED must
// take a fresh snapshot to see the newly inserted price. A move keeps its snapshot.
func lockServiceTerms(ctx context.Context, db pgx.Tx, doctorID, code, expectedVersion string, start time.Time) (*pb.ServiceTerms, error) {
	var serviceID string
	err := db.QueryRow(ctx, `SELECT id FROM medical_service WHERE code=$1 AND active FOR SHARE`, code).Scan(&serviceID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, state("Услуга недоступна")
	}
	if err != nil {
		return nil, err
	}
	day := start.In(catalogMSK).Format(time.DateOnly)
	var grantID string
	err = db.QueryRow(ctx, `SELECT ds.id FROM doctor_service ds JOIN staff d ON d.id=ds.doctor_id
 WHERE ds.service_id=$1 AND ds.doctor_id=$2 AND d.active AND d.role='doctor' AND NOT ds.revoked
 AND daterange(ds.valid_from,ds.valid_to,'[)') @> $3::date FOR SHARE OF ds,d`, serviceID, doctorID, day).Scan(&grantID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, state("Врач не допущен к услуге на эту дату")
	}
	if err != nil {
		return nil, err
	}
	terms, err := scanTerms(db.QueryRow(ctx, termsQuery+` WHERE m.id=$2`, day, serviceID))
	if err != nil {
		return nil, err
	}
	if expectedVersion != "" && terms.Version != expectedVersion {
		return nil, stale()
	}
	return terms, nil
}
