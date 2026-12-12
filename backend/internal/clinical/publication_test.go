package clinical

import (
	"context"
	"os"
	"strings"
	"testing"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	journal "github.com/VladislavZakrevskiy/db-kp/backend/internal/audit"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestPublicationReceipt(t *testing.T) {
	legacy := commandDigest("CreateReview", "result", "0", "text", "")
	for _, publish := range []bool{false, true} {
		digest := publicationDigest(publish, "CreateReview", "result", "0", "text", "")
		if (legacy == digest) == publish {
			t.Fatalf("legacy replay with publish=%v", publish)
		}
	}
}

type publicationJournal struct{ Journal }

func (publicationJournal) Success(ctx context.Context, db pgx.Tx, actor, action, kind, id, old, next, why string) error {
	return journal.PG{}.Success(ctx, db, journal.Event{Actor: actor, Action: action, EntityType: kind, EntityID: id})
}

func TestVisitPublication(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to an initialized test database")
	}
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	conn, err := pgx.Connect(ctx, url)
	check(err)
	defer conn.Close(ctx)
	db, err := conn.Begin(ctx)
	check(err)
	defer db.Rollback(ctx)
	exec := func(q string, args ...any) {
		t.Helper()
		_, err := db.Exec(ctx, q, args...)
		check(err)
	}
	insert := func(q string, args ...any) string {
		t.Helper()
		var id string
		check(db.QueryRow(ctx, q+" RETURNING id", args...).Scan(&id))
		return id
	}
	exec("SET LOCAL ROLE mis_app")
	doc := insert(`INSERT INTO staff(full_name,specialty,role,login,password_hash) VALUES('Test','Test','doctor',gen_random_uuid()::text,'test')`)
	reg := insert(`INSERT INTO staff(full_name,role,login,password_hash) VALUES('Test','registrar',gen_random_uuid()::text,'test')`)
	chart := insert(`INSERT INTO patient(full_name,birth_date) VALUES('Test','1990-01-01')`)
	account := insert(`INSERT INTO portal_account(login,password_hash) VALUES(gen_random_uuid()::text,'test')`)
	exec(`INSERT INTO patient_account_link(account_id,patient_id,verified_by) VALUES($1,$2,$3)`, account, chart, reg)
	shift := insert(`INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES($1,now(),now()+interval '2 hours')`, doc)
	unverified := insert(`INSERT INTO appointment(doctor_id,schedule_id,starts_at,ends_at,status,account_id,created_by_account_id,request_id,request_hash)
		VALUES($1,$2,now(),now()+interval '30 minutes','BOOKED',$3,$3,gen_random_uuid(),'test')`, doc, shift, account)
	u := operation{db: db, role: "doctor", actor: doc, method: "StartAppointment", journal: publicationJournal{}}
	start := &pb.StartAppointmentRequest{Name: "appointments/" + unverified, Etag: "1"}
	if _, err := u.startAppointment(ctx, start); err == nil {
		t.Fatal("started without chart")
	}
	exec(`SELECT set_config('mis.actor_id',$1,true)`, reg)
	exec(`UPDATE appointment SET patient_id=$1,version=2 WHERE id=$2`, chart, unverified)
	exec(`SELECT set_config('mis.actor_id',$1,true)`, doc)
	start.Etag = "2"
	enc, err := u.startAppointment(ctx, start)
	check(err)
	encID := strings.TrimPrefix(enc.Name, "encounters/")
	read := func(patient string) *pb.VisitSummary {
		t.Helper()
		m, err := VisitMaterials(ctx, db, account, patient, "", []string{unverified, uuid.NewString()})
		check(err)
		return m[unverified]
	}
	u.method = "CreateRecord"
	record := &pb.CreateRecordRequest{Etag: "0", Resource: &pb.Record{Encounter: enc.Name, Diagnosis: "first", History: "private", Recommendations: "rest"}}
	_, err = u.createRecord(ctx, record)
	check(err)
	check(u.checkOrderPreview(ctx, encID, nil))
	u.method = "CreatePrescription"
	rxRequest := &pb.CreatePrescriptionRequest{RequestId: uuid.NewString(), Resource: &pb.Prescription{Encounter: enc.Name, Text: "test"}}
	rx, err := u.createPrescription(ctx, rxRequest)
	check(err)
	u.method = "CancelPrescription"
	cancelled, err := u.cancelPrescription(ctx, &pb.CancelPrescriptionRequest{Name: rx.Name, Etag: rx.Etag, Reason: "private"})
	check(err)
	u.method = "CreatePrescription"
	replayed, err := u.createPrescription(ctx, rxRequest)
	check(err)
	if replayed.Etag != rx.Etag || replayed.CancelledAt != "" {
		t.Fatal("replay did not preserve the original prescription")
	}
	u.method = "CreateReferral"
	refRequest := &pb.CreateReferralRequest{RequestId: uuid.NewString(), Resource: &pb.Referral{Encounter: enc.Name, Study: "A"}}
	direction, err := u.createReferral(ctx, refRequest)
	check(err)
	ref := strings.TrimPrefix(direction.Name, "referrals/")
	secondRef := insert(`INSERT INTO referral(encounter_id,author_id,responsible_doctor_id,study) VALUES($1,$2,$2,'B')`, encID, doc)
	thirdRef := insert(`INSERT INTO referral(encounter_id,author_id,responsible_doctor_id,study,cancelled_at,cancel_reason,version)
		VALUES($1,$2,$2,'C',now(),'private',2)`, encID, doc)
	result := insert(`INSERT INTO result_version(referral_id,version,author_id,performed_at,source,result_text) VALUES($1,1,$2,now(),'private','first result')`, ref, doc)
	u.method = "CreateReview"
	review := &pb.CreateReviewRequest{Resource: &pb.Review{Result: "results/" + result, Conclusion: "ok"}, Etag: "0", RequestId: uuid.NewString(), PublishToPatient: true}
	_, err = u.createReview(ctx, review)
	check(err)
	_, err = u.createReview(ctx, review)
	check(err)
	review.PublishToPatient = false
	if _, err := u.createReview(ctx, review); err == nil || read(chart) != nil {
		t.Fatal("changed replay accepted or early review visible")
	}
	u.method = "CompleteEncounter"
	closeVisit := &pb.CompleteEncounterRequest{Name: enc.Name, Etag: enc.Etag, PublishRecordEtag: "2"}
	if _, err := u.completeEncounter(ctx, closeVisit); err == nil {
		t.Fatal("stale preview accepted")
	}
	closeVisit.PublishRecordEtag = "1"
	aToken, bToken, cToken := direction.Name+"@1", "referrals/"+secondRef+"@1", "referrals/"+thirdRef+"@2"
	rxToken := cancelled.Name + "@" + cancelled.Etag
	for _, preview := range [][]string{
		nil, {aToken, bToken, rxToken}, {aToken, bToken, cToken, rx.Name + "@1"},
		{aToken, bToken, cToken, cToken}, {aToken, bToken, cToken, rxToken, aToken},
		{aToken, bToken, rxToken, "referrals/" + uuid.NewString() + "@2"},
	} {
		closeVisit.PublishOrders = preview
		if _, err := u.completeEncounter(ctx, closeVisit); err == nil || faults.Classify(err).Kind != faults.KindConflict {
			t.Fatalf("expected ABORTED for %v, got %v", preview, err)
		}
	}
	closeVisit.PublishOrders = []string{cToken, rxToken, bToken, aToken}
	_, err = u.completeEncounter(ctx, closeVisit)
	check(err)
	s := read(chart)
	if s.GetDiagnosis() != "first" || s.Recommendations != "rest" || s.PublishedAt == "" || len(s.Prescriptions) != 1 || !s.Prescriptions[0].Cancelled || strings.Contains(s.String(), "private") {
		t.Fatalf("summary: %v", s)
	}
	studies := func() map[string]*pb.VisitStudy {
		byName := map[string]*pb.VisitStudy{}
		for _, study := range read(chart).GetStudies() {
			byName[study.Study] = study
		}
		return byName
	}
	items := studies()
	if items["A"].GetStatus() != "AVAILABLE" || items["B"].GetStatus() != "WAITING" || items["C"].GetStatus() != "CANCELLED" || read(uuid.NewString()) != nil || read("") != nil {
		t.Fatal("wrong scope or independent study states", items)
	}
	u.method = "CreateResult"
	for name, study := range items {
		if study.ChangedAt == "" {
			t.Fatalf("missing initial status time for %s", name)
		}
	}
	late := &pb.Result{Referral: "referrals/" + secondRef, PerformedAt: enc.OpenedAt, Source: "private", ResultText: "unconfirmed"}
	firstLate, err := u.createResult(ctx, &pb.CreateResultRequest{Resource: late, Etag: "0"})
	check(err)
	if b := studies()["B"]; b.GetStatus() != "REVIEW" || b.ResultText != "" || b.Conclusion != "" || b.Version != 0 || b.ChangedAt != firstLate.EnteredAt {
		t.Fatal("late result exposed before review", b)
	}
	late.Referral, late.ResultText, late.CorrectionReason = "referrals/"+ref, "new result", "private"
	resultRequest := &pb.CreateResultRequest{Resource: late, Etag: "1", RequestId: uuid.NewString()}
	newResult, err := u.createResult(ctx, resultRequest)
	check(err)
	_, err = u.createResult(ctx, resultRequest)
	check(err)
	if a := studies()["A"]; a.GetStatus() != "CORRECTION" || a.ResultText != "" || a.Conclusion != "" || a.PublishedAt != "" || a.ChangedAt != newResult.EnteredAt {
		t.Fatal("stale or unconfirmed text", a)
	}
	u.method = "CreateReview"
	review.Resource.Result, review.Resource.Conclusion = newResult.Name, "new conclusion"
	review.RequestId, review.PublishToPatient = uuid.NewString(), true
	_, err = u.createReview(ctx, review)
	check(err)
	if a := studies()["A"]; a.GetStatus() != "AVAILABLE" || a.Version != 2 || a.ResultText != "new result" || a.Conclusion != "new conclusion" {
		t.Fatal("late review", a)
	}
	u.method = "CreateRecord"
	record.Etag, record.RequestId, record.PublishToPatient = "1", uuid.NewString(), true
	record.Resource.Diagnosis, record.Resource.CorrectionReason = "corrected", "private"
	_, err = u.createRecord(ctx, record)
	check(err)
	_, err = u.createRecord(ctx, record)
	check(err)
	if s := read(chart); s.GetVersion() != 2 || s.Diagnosis != "corrected" || len(s.Studies) != 3 || strings.Contains(s.String(), "private") {
		t.Fatal("correction", s)
	}
	u.method = "CreateReview"
	review.Etag, review.RequestId, review.PublishToPatient = "1", uuid.NewString(), false
	review.Resource.Conclusion, review.Resource.CorrectionReason = "unpublished", "private"
	unpublished, err := u.createReview(ctx, review)
	check(err)
	if a := studies()["A"]; a.GetStatus() != "CORRECTION" || a.ResultText != "" || a.Conclusion != "" || a.ChangedAt != unpublished.ReviewedAt {
		t.Fatal("unpublished review correction", a)
	}
	review.Etag, review.RequestId, review.PublishToPatient = "2", uuid.NewString(), true
	review.Resource.Conclusion = "confirmed"
	_, err = u.createReview(ctx, review)
	check(err)
	if a := studies()["A"]; a.GetStatus() != "AVAILABLE" || a.Conclusion != "confirmed" || a.Version != 2 || a.ChangedAt != a.PublishedAt {
		t.Fatal("wrong review or clinical result version", a)
	}
	u.method = "CreateRecord"
	private := &pb.CreateRecordRequest{Etag: "2", Resource: &pb.Record{
		Encounter: enc.Name, Diagnosis: "private", Recommendations: "private", CorrectionReason: "private",
	}}
	_, err = u.createRecord(ctx, private)
	check(err)
	if s := read(chart); s == nil || s.Diagnosis != "" || s.Recommendations != "" || s.Version != 0 || s.PublishedAt != "" || len(s.Prescriptions) != 1 {
		t.Fatal("private correction leaked or orders disappeared", s)
	}
	if a := studies()["A"]; a.GetConclusion() != "confirmed" || a.ResultText != "new result" {
		t.Fatal("independent result lost after correction", a)
	}

	// Transfer both directions: B's unreviewed result otherwise grants full chart access.
	next := insert(`INSERT INTO staff(full_name,specialty,role,login,password_hash) VALUES('Next','Test','doctor',gen_random_uuid()::text,'test')`)
	exec(`UPDATE referral SET responsible_doctor_id=$1,version=version+1 WHERE encounter_id=$2 AND cancelled_at IS NULL`, next, encID)
	u.method = "CreateResult"
	if out, err := u.createResult(ctx, resultRequest); out != nil || err == nil || faults.Classify(err).Kind != faults.KindForbidden {
		t.Fatal("result replay after transfer", out, err)
	}
	u.method = "CreateReferral"
	if out, err := u.createReferral(ctx, refRequest); out != nil || err == nil || faults.Classify(err).Kind != faults.KindForbidden {
		t.Fatal("referral replay after transfer", out, err)
	}
	u.method = "CreatePrescription"
	if out, err := u.createPrescription(ctx, rxRequest); out != nil || err == nil || faults.Classify(err).Kind != faults.KindForbidden {
		t.Fatal("prescription replay without chart access", out, err)
	}
	// Authors retain read access to their own records and conclusions.
	u.method = "CreateReview"
	_, err = u.createReview(ctx, review)
	check(err)
	u.method = "CreateRecord"
	_, err = u.createRecord(ctx, record)
	check(err)
	exec(`UPDATE patient_account_link SET status='suspended' WHERE patient_id=$1`, chart)
	if read(chart) != nil {
		t.Fatal("materials after suspension")
	}
}
