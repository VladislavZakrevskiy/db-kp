package registry

import (
	"context"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	queries "github.com/VladislavZakrevskiy/db-kp/backend/internal/registry/sql"
)

func (s *Service) GetPublicAvailability(ctx context.Context, day time.Time) (*pb.PublicAvailability, error) {
	rows, err := s.pool.Query(ctx, queries.PublicAvailability, day, day.AddDate(0, 0, 1))
	if err != nil {
		return nil, faults.Classify(err)
	}
	defer rows.Close()

	out := new(pb.PublicAvailability)
	var asOf time.Time
	for rows.Next() {
		var key, name, specialty *string
		var starts, shiftStarts, shiftEnds []time.Time
		if err := rows.Scan(&asOf, &key, &name, &specialty, &starts, &shiftStarts, &shiftEnds); err != nil {
			return nil, faults.Classify(err)
		}
		if name == nil {
			continue
		}
		doctor := &pb.PublicDoctor{
			PublicKey: *key, FullName: *name, Specialty: *specialty,
			StartsAt: make([]string, len(starts)),
			Shifts:   make([]*pb.PublicShift, len(shiftStarts)),
		}
		for i, start := range shiftStarts {
			doctor.Shifts[i] = &pb.PublicShift{
				StartsAt: start.UTC().Format(time.RFC3339Nano),
				EndsAt:   shiftEnds[i].UTC().Format(time.RFC3339Nano),
			}
		}
		for i, start := range starts {
			doctor.StartsAt[i] = start.UTC().Format(time.RFC3339Nano)
		}
		out.Items = append(out.Items, doctor)
	}
	if err := rows.Err(); err != nil {
		return nil, faults.Classify(err)
	}
	out.AsOf = asOf.UTC().Format(time.RFC3339Nano)
	return out, nil
}
