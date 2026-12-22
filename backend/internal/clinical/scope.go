package clinical

import (
	"context"
	"errors"
	"strconv"
	"strings"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/dbread"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/proto"
)

const today = `(date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow')`

func chartRight(patient, actor string) string {
	return `(EXISTS(SELECT 1 FROM appointment aa WHERE aa.patient_id=` + patient + ` AND aa.doctor_id=` + actor + ` AND aa.status='BOOKED' AND aa.starts_at>=` + today + ` AND aa.starts_at<` + today + `+interval '1 day') OR EXISTS(SELECT 1 FROM encounter ee JOIN appointment aa ON aa.id=ee.appointment_id WHERE aa.patient_id=` + patient + ` AND ee.responsible_doctor_id=` + actor + ` AND ee.closed_at IS NULL) OR EXISTS(SELECT 1 FROM v_result_queue qq JOIN referral rr ON rr.id=qq.referral_id JOIN encounter ee ON ee.id=rr.encounter_id JOIN appointment aa ON aa.id=ee.appointment_id WHERE aa.patient_id=` + patient + ` AND qq.responsible_doctor_id=` + actor + `))`
}

func encounterOf(sp dbread.Spec) string {
	switch sp.Kind {
	case "encounters":
		return "x.id"
	case "records", "prescriptions", "referrals":
		return "x.encounter_id"
	case "results":
		return "(SELECT r.encounter_id FROM referral r WHERE r.id=x.referral_id)"
	case "reviews":
		return "(SELECT r.encounter_id FROM result_version v JOIN referral r ON r.id=v.referral_id WHERE v.id=x.result_id)"
	}
	return ""
}

func patientOf(sp dbread.Spec) string {
	return `(SELECT a.patient_id FROM encounter e JOIN appointment a ON a.id=e.appointment_id WHERE e.id=` + encounterOf(sp) + `)`
}

func scope(ctx context.Context, u *operation, sp dbread.Spec, f *dbread.Filter) error {
	switch sp.Kind {
	case "patients":
		return u.allow("registrar")
	case "staff":
		if u.role != "admin" {
			f.Add("x.role='doctor' AND x.active")
		}
		return nil
	case "schedules", "appointments":
		if e := u.allow("doctor", "registrar"); e != nil {
			return e
		}
		if u.role == "doctor" {
			f.Add("x.doctor_id=" + f.Arg(u.actor))
		}
		return nil
	case "auditEntries", "monthlyWorkloads", "transferItems":
		return u.allow("admin")
	}

	if e := u.allow("doctor"); e != nil {
		return e
	}

	actor := f.Arg(u.actor)
	rights := []string{chartRight(patientOf(sp), actor)}
	switch sp.Kind {
	case "encounters", "referrals":
		rights = append(rights, "x.responsible_doctor_id="+actor)
	case "records":
		rights = append(rights, "x.author_id="+actor, "EXISTS(SELECT 1 FROM encounter e WHERE e.id=x.encounter_id AND e.closed_at IS NOT NULL AND e.responsible_doctor_id="+actor+")")
	case "results":
		rights = append(rights, "EXISTS(SELECT 1 FROM referral r WHERE r.id=x.referral_id AND r.responsible_doctor_id="+actor+")")
	case "reviews":
		rights = append(rights, "x.doctor_id="+actor, "EXISTS(SELECT 1 FROM result_version v JOIN referral r ON r.id=v.referral_id WHERE v.id=x.result_id AND r.responsible_doctor_id="+actor+")")
	}

	f.Add("(" + strings.Join(rights, " OR ") + ")")
	return nil
}

func resourceFilter(ctx context.Context, u *operation, sp dbread.Spec, name string) (dbread.Filter, error) {
	f := dbread.Filter{}
	if e := scope(ctx, u, sp, &f); e != nil {
		return f, e
	}

	if sp.Kind == "reviews" {
		base, n, ok := strings.Cut(name, "~")
		v, e := strconv.Atoi(n)
		if !ok || e != nil || v < 1 {
			return f, invalid("Некорректное имя заключения")
		}
		uid, e := id(base, "reviews")
		if e != nil {
			return f, e
		}
		f.Add("x.result_id=" + f.Arg(uid))
		f.Add("x.version=" + f.Arg(v))
	} else {
		uid, e := id(name, sp.Kind)
		if e != nil {
			return f, e
		}
		f.Add("x.id=" + f.Arg(uid))
	}
	return f, nil
}

func get[M proto.Message](ctx context.Context, u *operation, sp dbread.Spec, name string, m M) (M, error) {
	f, e := resourceFilter(ctx, u, sp, name)
	if e != nil {
		return m, e
	}
	out, e := dbread.DecodeOne(ctx, u.db, sp.Select(f), f.Args, m)
	if errors.Is(e, pgx.ErrNoRows) && u.role == "doctor" {
		return m, denied()
	}
	return out, e
}
