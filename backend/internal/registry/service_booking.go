package registry

import (
	"context"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/jackc/pgx/v5"
)

func optionDigest(digest string, option *pb.BookingOption) string {
	if option == nil {
		return digest
	}
	return commandDigest(digest, option.Code, option.Version, option.Step, option.StepEtag)
}

func validateOption(option *pb.BookingOption, represented bool) error {
	if option == nil {
		if represented {
			return invalid("Для записи по профилю выберите услугу")
		}
		return nil
	}
	if !present(option.Code) || !present(option.Version) {
		return invalid("Укажите услугу и версию условий")
	}
	if option.Step != "" {
		if _, err := id(option.Step, "steps"); err != nil {
			return err
		}
		if !present(option.StepEtag) {
			return invalid("Требуется версия шага курса")
		}
	} else if option.StepEtag != "" {
		return invalid("Укажите шаг курса")
	}
	return nil
}

// A move checks current eligibility but never substitutes today's price,
// duration or title for the snapshot accepted by the patient.
func (v *slot) resolveTerms(ctx context.Context, db pgx.Tx, recipient Recipient, moving string) error {
	var code, expected string
	if moving != "" {
		var duration int32
		err := db.QueryRow(ctx, `SELECT coalesce(service_code,''),coalesce(duration_minutes,0),coalesce(account_id::text,''),
			coalesce(procedure_step_id::text,'') FROM appointment WHERE id=$1`, moving).Scan(&code, &duration, &recipient.Account, &v.step)
		if err != nil {
			return err
		}
		if code != "" {
			v.service = &pb.BookedService{Code: code, DurationMinutes: duration}
		}
	} else if v.option != nil {
		code, expected = v.option.Code, v.option.Version
	}
	if code == "" {
		if v.end.IsZero() {
			return invalid("Укажите конец интервала")
		}
		return nil
	}
	terms, err := lockServiceTerms(ctx, db, v.doctor, code, expected, v.start)
	if err != nil {
		return err
	}
	s := terms.Service
	if moving == "" {
		price := terms.Price
		v.service = &pb.BookedService{Code: s.Code, Version: terms.Version, DisplayName: s.DisplayName,
			DurationMinutes: price.DurationMinutes, PriceKopecks: price.PriceKopecks, Currency: price.Currency}
	}
	v.end = v.start.Add(time.Duration(v.service.DurationMinutes) * time.Minute)
	var eligible bool
	err = db.QueryRow(ctx, `WITH recipient AS (
		SELECT birth_date FROM patient WHERE id=nullif($1,'')::uuid
		UNION ALL SELECT birth_date FROM portal_account WHERE $1='' AND id=nullif($2,'')::uuid
	), visit AS (SELECT ($3::timestamptz AT TIME ZONE 'Europe/Moscow')::date AS day)
	SELECT coalesce(birth_date + make_interval(years => $4) <= day AND
		($5::int=0 OR birth_date + make_interval(years => $5::int+1) > day),false)
	FROM recipient CROSS JOIN visit`, recipient.Patient, recipient.Account, v.start, s.MinAge, s.MaxAge).Scan(&eligible)
	if err != nil {
		return err
	}
	if !eligible {
		return state("Услуга недоступна по возрасту на дату визита")
	}
	if v.step != "" {
		return v.checkStep(ctx, db, moving)
	}
	if s.RequiresReferral {
		return state("Для услуги требуется назначение врача")
	}
	return nil
}
