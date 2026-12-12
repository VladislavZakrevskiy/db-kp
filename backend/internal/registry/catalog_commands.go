package registry

import (
	"context"
	"errors"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/proto"
)

var catalogMSK = time.FixedZone("MSK", 3*60*60)

func catalogDate(value string, horizon bool) (time.Time, error) {
	now := time.Now().In(catalogMSK)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, catalogMSK)
	if value == "" {
		return today, nil
	}
	day, err := time.ParseInLocation(time.DateOnly, value, catalogMSK)
	if err != nil || day.Year() == 0 || horizon && (day.Before(today) || day.After(today.AddDate(0, 0, 7))) {
		return time.Time{}, invalid("Недопустимая дата визита")
	}
	return day, nil
}

func catalogPeriod(from, to string) error {
	if from == "" || to != "" && from >= to {
		return invalid("Некорректный период действия")
	}
	if _, err := catalogDate(from, false); err != nil {
		return err
	}
	_, err := catalogDate(to, false)
	return err
}

func (o *op) catalogCommand(ctx context.Context, requestID, kind string, in, out proto.Message, apply func() (string, error)) error {
	if _, err := o.catalogAccess(ctx, true); err != nil {
		return err
	}
	if !validUUID(requestID) {
		return invalid("Требуется request_id UUID")
	}
	data, err := proto.MarshalOptions{Deterministic: true}.Marshal(in)
	if err != nil {
		return err
	}
	digest := commandDigest(o.method, string(data))
	requestID = strings.ToLower(requestID)
	found, payload, err := o.begin(ctx, o.method, requestID, kind, digest)
	if err != nil {
		return err
	}
	if found {
		return replayResponse(payload, out)
	}
	uid, err := apply()
	if err != nil {
		return err
	}
	if err = o.journal.Success(ctx, o.db, o.actor, o.method, kind, uid, "", "", ""); err != nil {
		return err
	}
	return o.finish(ctx, o.method, requestID, kind, uid, digest, out)
}

func (s *Service) PublishService(ctx context.Context, token string, r *pb.PublishServiceRequest) (*pb.ServiceTerms, error) {
	return run(ctx, s, token, "PublishService", tx.Command, r, func(o *op, ctx context.Context, r *pb.PublishServiceRequest) (*pb.ServiceTerms, error) {
		out := new(pb.ServiceTerms)
		err := o.catalogCommand(ctx, r.RequestId, "medical_service", r, out, func() (string, error) {
			return publishService(ctx, o.db, r.Service, r.Price, out)
		})
		return out, err
	})
}

func publishService(ctx context.Context, db pgx.Tx, m *pb.MedicalService, p *pb.ServicePrice, out *pb.ServiceTerms) (string, error) {
	if m == nil || !present(m.Code) || !present(m.DisplayName) || !present(m.Kind) || p == nil || p.Currency != "RUB" || p.PriceKopecks < 0 || p.DurationMinutes <= 0 || p.DurationMinutes%15 != 0 {
		return "", invalid("Проверьте услугу, стоимость и длительность")
	}
	if err := catalogPeriod(p.ValidFrom, p.ValidTo); err != nil {
		return "", err
	}
	var uid string
	var version int
	err := db.QueryRow(ctx, `SELECT id,version FROM medical_service WHERE code=$1 FOR UPDATE`, m.Code).Scan(&uid, &version)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		if m.Etag != "" {
			return "", stale()
		}
		err = db.QueryRow(ctx, `INSERT INTO medical_service(code,display_name,kind,description,preparation,min_age,max_age,requires_referral)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, m.Code, m.DisplayName, m.Kind, m.Description, m.Preparation, m.MinAge, m.MaxAge, m.RequiresReferral).Scan(&uid)
	case err == nil:
		if err = checkTag(m.Etag, version); err != nil {
			return "", err
		}
		_, err = db.Exec(ctx, `UPDATE medical_service SET display_name=$2,kind=$3,description=$4,preparation=$5,min_age=$6,max_age=$7,
 requires_referral=$8,active=true,version=version+1 WHERE id=$1`, uid, m.DisplayName, m.Kind, m.Description, m.Preparation, m.MinAge, m.MaxAge, m.RequiresReferral)
	}
	if err != nil {
		return "", err
	}
	// Close the current interval; an edit at the same boundary retires the
	// previous revision without deleting it. GiST still protects future prices.
	_, err = db.Exec(ctx, `UPDATE service_price SET superseded=valid_from=$2::date,
 valid_to=CASE WHEN valid_from<$2::date THEN $2::date ELSE valid_to END
 WHERE service_id=$1 AND NOT superseded AND daterange(valid_from,valid_to,'[)') @> $2::date`, uid, p.ValidFrom)
	if err != nil {
		return "", err
	}
	out.Service = new(pb.MedicalService)
	err = db.QueryRow(ctx, `SELECT `+serviceColumns+` FROM medical_service m WHERE m.id=$1`, uid).Scan(serviceFields(out.Service)...)
	if err != nil {
		return "", err
	}
	out.Price = p
	err = db.QueryRow(ctx, `INSERT INTO service_price(service_id,price_kopecks,currency,duration_minutes,valid_from,valid_to)
 VALUES($1,$2,$3,$4,$5,nullif($6,'')::date) RETURNING id`, uid, p.PriceKopecks, p.Currency, p.DurationMinutes, p.ValidFrom, p.ValidTo).Scan(&out.Version)
	return uid, err
}

func (s *Service) DisableService(ctx context.Context, token string, r *pb.DisableServiceRequest) (*pb.MedicalService, error) {
	return run(ctx, s, token, "DisableService", tx.Command, r, func(o *op, ctx context.Context, r *pb.DisableServiceRequest) (*pb.MedicalService, error) {
		out := new(pb.MedicalService)
		err := o.catalogCommand(ctx, r.RequestId, "medical_service", r, out, func() (string, error) {
			var uid string
			var version int
			if err := o.db.QueryRow(ctx, `SELECT id,version FROM medical_service WHERE code=$1 FOR UPDATE`, r.Code).Scan(&uid, &version); err != nil {
				return "", err
			}
			if err := checkTag(r.Etag, version); err != nil {
				return "", err
			}
			err := o.db.QueryRow(ctx, `UPDATE medical_service m SET active=false,version=version+1 WHERE id=$1 RETURNING `+serviceColumns, uid).Scan(serviceFields(out)...)
			return uid, err
		})
		return out, err
	})
}
