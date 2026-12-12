package registry

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/jackc/pgx/v5"
)

const doctorServices = `SELECT 'doctorServices/'||ds.id,'staff/'||ds.doctor_id,m.code,ds.valid_from::text,
 coalesce(ds.valid_to::text,''),ds.revoked,ds.version::text,
 (SELECT count(*) FROM appointment a WHERE a.service_id=ds.service_id AND a.doctor_id=ds.doctor_id
 AND a.status='BOOKED' AND a.starts_at>statement_timestamp() AND NOT EXISTS (
 SELECT FROM doctor_service eligible WHERE eligible.service_id=a.service_id AND eligible.doctor_id=a.doctor_id
 AND NOT eligible.revoked AND daterange(eligible.valid_from,eligible.valid_to,'[)') @> (a.starts_at AT TIME ZONE 'Europe/Moscow')::date))
 FROM doctor_service ds JOIN medical_service m ON m.id=ds.service_id`

func scanDoctorService(row pgx.Row, d *pb.DoctorService) error {
	return row.Scan(&d.Name, &d.Doctor, &d.Code, &d.ValidFrom, &d.ValidTo, &d.Revoked, &d.Etag, &d.AffectedBookings)
}

func (s *Service) ListDoctorServices(ctx context.Context, token string, r *pb.ListDoctorServicesRequest) (*pb.ListDoctorServicesResponse, error) {
	return run(ctx, s, token, "ListDoctorServices", tx.Snapshot, r, func(o *op, ctx context.Context, r *pb.ListDoctorServicesRequest) (*pb.ListDoctorServicesResponse, error) {
		if _, err := o.catalogAccess(ctx, true); err != nil {
			return nil, err
		}
		var doctor string
		var err error
		if r.Doctor != "" {
			doctor, err = id(r.Doctor, "staff")
			if err != nil {
				return nil, err
			}
		}
		if _, err = catalogDate(r.Date, false); err != nil {
			return nil, err
		}
		rows, err := o.db.Query(ctx, doctorServices+` WHERE ($1='' OR ds.doctor_id=nullif($1,'')::uuid)
 AND ($2='' OR m.code=$2) AND ($3='' OR daterange(ds.valid_from,ds.valid_to,'[)') @> nullif($3,'')::date)
 ORDER BY m.code,ds.doctor_id,ds.valid_from,ds.id`, doctor, r.Code, r.Date)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		out := new(pb.ListDoctorServicesResponse)
		for rows.Next() {
			d := new(pb.DoctorService)
			if err := scanDoctorService(rows, d); err != nil {
				return nil, err
			}
			out.Items = append(out.Items, d)
		}
		return out, rows.Err()
	})
}

func (s *Service) SetDoctorService(ctx context.Context, token string, r *pb.SetDoctorServiceRequest) (*pb.DoctorService, error) {
	return run(ctx, s, token, "SetDoctorService", tx.Command, r, func(o *op, ctx context.Context, r *pb.SetDoctorServiceRequest) (*pb.DoctorService, error) {
		out := new(pb.DoctorService)
		err := o.catalogCommand(ctx, r.RequestId, "doctor_service", r, out, func() (string, error) {
			return setDoctorService(ctx, o, r.Resource, out)
		})
		return out, err
	})
}

func setDoctorService(ctx context.Context, o *op, d, out *pb.DoctorService) (string, error) {
	if d == nil || !present(d.Code) {
		return "", invalid("Укажите услугу и врача")
	}
	if err := catalogPeriod(d.ValidFrom, d.ValidTo); err != nil {
		return "", err
	}
	doctor, err := id(d.Doctor, "staff")
	if err != nil {
		return "", err
	}
	if !d.Revoked {
		if err := lockDoctors(ctx, o, doctor, doctor); err != nil {
			return "", err
		}
	}
	var service, uid string
	err = o.db.QueryRow(ctx, `SELECT id FROM medical_service WHERE code=$1 AND (active OR $2) FOR SHARE`, d.Code, d.Revoked).Scan(&service)
	if err != nil {
		return "", err
	}
	if d.Name == "" {
		if d.Revoked || d.Etag != "" {
			return "", invalid("Для изменения допуска укажите его имя")
		}
		err = o.db.QueryRow(ctx, `INSERT INTO doctor_service(doctor_id,service_id,valid_from,valid_to)
 VALUES($1,$2,$3,nullif($4,'')::date) RETURNING id`, doctor, service, d.ValidFrom, d.ValidTo).Scan(&uid)
	} else {
		uid, err = id(d.Name, "doctorServices")
		if err != nil {
			return "", err
		}
		var version int
		err = o.db.QueryRow(ctx, `SELECT version FROM doctor_service WHERE id=$1 AND doctor_id=$2 AND service_id=$3 FOR UPDATE`, uid, doctor, service).Scan(&version)
		if err != nil {
			return "", err
		}
		if err = checkTag(d.Etag, version); err != nil {
			return "", err
		}
		_, err = o.db.Exec(ctx, `UPDATE doctor_service SET valid_from=$2,valid_to=nullif($3,'')::date,revoked=$4,version=version+1 WHERE id=$1`, uid, d.ValidFrom, d.ValidTo, d.Revoked)
	}
	if err != nil {
		return "", err
	}
	return uid, scanDoctorService(o.db.QueryRow(ctx, doctorServices+` WHERE ds.id=$1`, uid), out)
}
