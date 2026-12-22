package registry

import (
	"context"
	_ "embed"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/jackc/pgx/v5"
)

//go:embed sql/catalog_availability.sql
var catalogAvailabilitySQL string

func (s *Service) GetServiceAvailability(ctx context.Context, _ string, r *pb.GetServiceAvailabilityRequest) (*pb.ServiceAvailability, error) {
	day, err := catalogDate(r.Date, true)
	if err != nil {
		return nil, err
	}
	if !present(r.Code) {
		return nil, invalid("Укажите услугу")
	}
	var out *pb.ServiceAvailability
	err = pgx.BeginTxFunc(ctx, s.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(db pgx.Tx) error {
		var err error
		out, err = serviceAvailability(ctx, db, day, r.Code, r.PublicKey)
		return err
	})
	if err != nil {
		return nil, faults.Classify(err)
	}
	return out, nil
}

func serviceAvailability(ctx context.Context, db pgx.Tx, day time.Time, code, key string) (*pb.ServiceAvailability, error) {
	terms, err := scanTerms(db.QueryRow(ctx, termsQuery+` WHERE m.code=$2 AND m.active AND p.id IS NOT NULL`, day, code))
	if err != nil {
		return nil, err
	}
	return catalogSlots(ctx, db, day, terms, key, "")
}

func catalogSlots(ctx context.Context, db pgx.Tx, day time.Time, terms *pb.ServiceTerms, key, moving string) (*pb.ServiceAvailability, error) {
	rows, err := db.Query(ctx, catalogAvailabilitySQL, day, day.AddDate(0, 0, 1), terms.Price.DurationMinutes, terms.Service.Code, key, moving)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := &pb.ServiceAvailability{Terms: terms}
	var asOf time.Time
	for rows.Next() {
		var publicKey, fullName, specialty *string
		var starts, ends, free []time.Time
		if err = rows.Scan(&asOf, &publicKey, &fullName, &specialty, &starts, &ends, &free); err != nil {
			return nil, err
		}
		if publicKey == nil {
			continue
		}
		d := &pb.PublicDoctor{PublicKey: *publicKey, FullName: *fullName, Specialty: *specialty, StartsAt: make([]string, len(free)), Shifts: make([]*pb.PublicShift, len(starts))}
		for i, v := range free {
			d.StartsAt[i] = v.UTC().Format(time.RFC3339Nano)
		}
		for i, v := range starts {
			d.Shifts[i] = &pb.PublicShift{StartsAt: v.UTC().Format(time.RFC3339Nano), EndsAt: ends[i].UTC().Format(time.RFC3339Nano)}
		}
		out.Items = append(out.Items, d)
	}
	out.AsOf = asOf.UTC().Format(time.RFC3339Nano)
	return out, rows.Err()
}
