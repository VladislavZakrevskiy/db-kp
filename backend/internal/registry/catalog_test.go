package registry

import (
	"context"
	"slices"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/audit"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/proto"
)

type catalogJournal struct{ Journal }

func (catalogJournal) Success(ctx context.Context, db pgx.Tx, actor, action, kind, uid, old, next, reason string) error {
	return audit.PG{}.Success(ctx, db, audit.Event{Actor: actor, Action: action, EntityType: kind, EntityID: uid})
}

func TestCatalogHorizon(t *testing.T) {
	today, err := catalogDate("", true)
	if err != nil {
		t.Fatal(err)
	}
	for _, n := range []int{-1, 0, 7, 8} {
		_, err := catalogDate(today.AddDate(0, 0, n).Format(time.DateOnly), true)
		if (err == nil) != (n == 0 || n == 7) {
			t.Errorf("day %d: %v", n, err)
		}
	}
}

func TestCatalog(t *testing.T) {
	ctx := t.Context()
	db, err := bookingDB(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Rollback(ctx)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	want := func(kind faults.Kind, err error) {
		t.Helper()
		if err == nil || faults.Classify(err).Kind != kind {
			t.Fatalf("got %v, want %v", err, kind)
		}
	}
	day, err := catalogDate("", true)
	must(err)
	day = day.AddDate(0, 0, 1)
	date := day.Format(time.DateOnly)
	at := func(m int) time.Time { return day.Add(time.Duration(m) * time.Minute) }
	stamp := func(m int) string { return at(m).UTC().Format(time.RFC3339) }
	var admin, doc, key, shift, patient string
	must(db.QueryRow(ctx, `INSERT INTO staff(full_name,login,password_hash,role,catalog_manage) VALUES('Admin',gen_random_uuid(),'x','admin',true) RETURNING id`).Scan(&admin))
	must(db.QueryRow(ctx, `INSERT INTO staff(full_name,login,password_hash,role,specialty) VALUES('Private',gen_random_uuid(),'x','doctor','A') RETURNING id,public_key`).Scan(&doc, &key))
	must(db.QueryRow(ctx, `INSERT INTO patient(full_name,birth_date) VALUES('Private','1990-01-01') RETURNING id`).Scan(&patient))
	must(db.QueryRow(ctx, `INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES($1,$2,$3) RETURNING id`, doc, at(550), at(655)).Scan(&shift))
	_, err = db.Exec(ctx, `INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES($1,$2,$3),($1,$4,$5)`, doc, at(-20), at(55), at(1410), at(1485))
	must(err)
	_, err = db.Exec(ctx, `SET LOCAL ROLE mis_app`)
	must(err)
	o := &op{db: db, role: "admin", actor: admin, method: "PublishService", journal: catalogJournal{}}
	code := uuid.NewString()
	r := &pb.PublishServiceRequest{RequestId: uuid.NewString(), Service: &pb.MedicalService{Code: code, DisplayName: "Test", Kind: "visit"},
		Price: &pb.ServicePrice{PriceKopecks: 250000, DurationMinutes: 45, Currency: "RUB", ValidFrom: date}}
	publish := func(out *pb.ServiceTerms) error {
		return o.catalogCommand(ctx, r.RequestId, "medical_service", r, out, func() (string, error) {
			return publishService(ctx, db, r.Service, r.Price, out)
		})
	}
	first, replay := new(pb.ServiceTerms), new(pb.ServiceTerms)
	must(publish(first))
	must(publish(replay))
	if !proto.Equal(first, replay) {
		t.Fatalf("replay: %v != %v", replay, first)
	}
	r.Price.PriceKopecks++
	want(faults.KindInvalid, publish(replay))
	r.Price.PriceKopecks--
	_, err = db.Exec(ctx, `RESET ROLE`)
	must(err)
	_, err = db.Exec(ctx, `UPDATE staff SET catalog_manage=false WHERE id=$1`, admin)
	must(err)
	want(faults.KindForbidden, publish(replay))
	_, err = db.Exec(ctx, `SET LOCAL ROLE mis_app`)
	must(err)
	grant := new(pb.DoctorService)
	_, err = setDoctorService(ctx, o, &pb.DoctorService{Code: code, Doctor: "staff/" + doc, ValidFrom: date}, grant)
	must(err)
	terms, err := lockServiceTerms(ctx, db, doc, code, first.Version, at(10).UTC())
	must(err)
	if terms.Price.DurationMinutes != 45 || terms.Price.PriceKopecks != 250000 {
		t.Fatalf("wrong terms: %v", terms)
	}
	list, err := listServices(ctx, db, &pb.ListServicesRequest{Code: code, PublicKey: key, Date: date}, false)
	must(err)
	if len(list.Items) != 1 || list.Items[0].Version != first.Version || list.CanManage {
		t.Fatalf("public list: %v", list)
	}
	check := func(code string, expected ...string) {
		t.Helper()
		v, err := serviceAvailability(ctx, db, day, code, key)
		must(err)
		if len(v.Items) != 1 || v.Items[0].FullName != "Private" || !slices.Equal(v.Items[0].StartsAt, expected) {
			t.Fatalf("availability: %v, want %v", v, expected)
		}
	}
	check(code, stamp(10), stamp(550), stamp(565), stamp(580), stamp(595), stamp(610))
	_, err = db.Exec(ctx, `INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash,
 service_id,service_code,service_version,service_name,price_kopecks,currency,duration_minutes)
 SELECT $1,$2,$3,$4,$5,'BOOKED',$6,gen_random_uuid(),'test',id,code,$8,display_name,250000,'RUB',45 FROM medical_service WHERE code=$7`, patient, doc, shift, at(550), at(595), admin, code, first.Version)
	must(err)
	check(code, stamp(10), stamp(595), stamp(610))
	second := uuid.NewString()
	_, err = publishService(ctx, db, &pb.MedicalService{Code: second, Kind: "visit", DisplayName: "Second"}, &pb.ServicePrice{Currency: "RUB", DurationMinutes: 30, ValidFrom: date}, new(pb.ServiceTerms))
	must(err)
	_, err = setDoctorService(ctx, o, &pb.DoctorService{Code: second, Doctor: grant.Doctor, ValidFrom: date}, new(pb.DoctorService))
	must(err)
	check(second, stamp(10), stamp(25), stamp(595), stamp(610), stamp(625), stamp(1410))
	r.Service.Etag = first.Service.Etag
	r.Price.PriceKopecks = 310000
	r.Price.ValidFrom = day.AddDate(0, 0, 1).Format(time.DateOnly)
	_, err = publishService(ctx, db, r.Service, r.Price, new(pb.ServiceTerms))
	must(err)
	_, err = lockServiceTerms(ctx, db, doc, code, first.Version, at(1439))
	must(err)
	_, err = lockServiceTerms(ctx, db, doc, code, first.Version, at(1440).UTC())
	want(faults.KindConflict, err)
	_, err = lockServiceTerms(ctx, db, doc, code, "", at(1440))
	must(err)
	grant.Revoked = true
	revoked := new(pb.DoctorService)
	_, err = setDoctorService(ctx, o, grant, revoked)
	must(err)
	if revoked.AffectedBookings != 1 {
		t.Fatalf("impact: %v", revoked)
	}
	_, err = lockServiceTerms(ctx, db, doc, code, "", at(610))
	want(faults.KindPrecondition, err)
	v, err := serviceAvailability(ctx, db, day, code, key)
	must(err)
	if len(v.Items) != 0 {
		t.Fatalf("revoked doctor: %v", v)
	}
}
