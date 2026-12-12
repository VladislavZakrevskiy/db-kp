package registry

import (
	"testing"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
)

func TestMedicalOnlyPage(t *testing.T) {
	ctx := t.Context()
	f := bookingFixture(t)
	var ids []string
	for i, minutes := range []int{25, 85, 145, 205} {
		uid, err := BookMyAppointment(ctx, f.db, f.r, f.request(minutes))
		f.must(err)
		ids = append(ids, uid)
		if i == 0 {
			continue
		}
		f.exec(`UPDATE appointment SET status='IN_PROGRESS',version=version+1 WHERE id=$1`, uid)
		visit := f.insert(`INSERT INTO encounter(appointment_id,responsible_doctor_id,closed_at) VALUES($1,$2,now())`, uid, f.doc)
		f.exec(`UPDATE appointment SET status='COMPLETED',version=version+1 WHERE id=$1`, uid)
		if i == 3 {
			course := f.insert(`INSERT INTO procedure_course(encounter_id,patient_id,service_id,author_id,min_interval_minutes,max_interval_minutes,status)
				VALUES($1,$2,$3,$4,0,0,'ACTIVE')`, visit, f.r.Patient, f.service, f.doc)
			f.exec(`INSERT INTO patient_publication(patient_id,doctor_id,course_id,course_version) VALUES($1,$2,$3,1)`, f.r.Patient, f.doc, course)
		} else {
			record := f.insert(`INSERT INTO record_version(encounter_id,version,author_id,diagnosis) VALUES($1,1,$2,'test')`, visit, f.doc)
			if i == 1 {
				f.exec(`INSERT INTO patient_publication(patient_id,doctor_id,record_id) VALUES($1,$2,$3)`, f.r.Patient, f.doc, record)
			}
		}
	}
	reader := Recipient{Patient: f.r.Patient, Version: "1", Medical: true, MedicalOnly: true}
	reader.Account = f.insert(`INSERT INTO portal_account(login,password_hash) VALUES(gen_random_uuid(),'x')`)
	ticket := f.insert(`INSERT INTO audit_entry(actor_account_id,action,entity_type,outcome) VALUES($1,'BeginRepresentation','portal_account','SUCCESS')`, reader.Account)
	reader.Representation = f.insert(`INSERT INTO patient_representative(account_id,patient_id,ticket_id,basis_ref,verified_by,valid_from,valid_until)
		VALUES($1,$2,$3,'test',$4,now()-interval '1 hour',now()+interval '1 month')`, reader.Account, reader.Patient, ticket, f.reg)
	f.exec(`INSERT INTO representation_permission(representation_id,permission) VALUES($1,'MEDICAL')`, reader.Representation)
	for _, uid := range []string{ids[0], ids[2]} {
		_, err := MyAppointments(ctx, f.db, reader, uid, nil)
		if err == nil || faults.Classify(err).Kind != faults.KindForbidden {
			t.Fatalf("unpublished visit accessible: %v", err)
		}
	}
	page := &pb.ListMyAppointmentsRequest{PageSize: 1}
	for i, uid := range []string{ids[1], ids[3]} {
		out, err := MyAppointments(ctx, f.db, reader, "", page)
		f.must(err)
		if len(out.Items) != 1 || out.Items[0].Name != "appointments/"+uid || (out.NextPageToken != "") != (i == 0) {
			t.Fatalf("page %d: %v", i, out)
		}
		a := out.Items[0]
		f.must(VisitEvents(ctx, f.db, reader.Account, []string{uid}, map[string]*pb.MyAppointment{uid: a}))
		if a.Service != nil || len(a.Events) != 0 || a.UpdatedAt != "" || a.PerformedAt != "" {
			t.Fatalf("organizational details: %v", a)
		}
		page.PageToken = out.NextPageToken
	}
}

func TestOwnerServiceWithoutMedicalAccess(t *testing.T) {
	ctx := t.Context()
	f := bookingFixture(t)
	f.exec(`UPDATE medical_service SET min_age=18,max_age=0 WHERE id=$1`, f.service)
	owner := Recipient{Account: f.r.Account}
	uid, err := BookMyAppointment(ctx, f.db, owner, f.request(25))
	f.must(err)
	list, err := MyAppointments(ctx, f.db, owner, uid, nil)
	f.must(err)
	a := list.Items[0]
	f.must(VisitEvents(ctx, f.db, owner.Account, []string{uid}, map[string]*pb.MyAppointment{uid: a}))
	if a.GetService().GetDisplayName() != "Procedure" || a.Service.Code != f.code || a.Service.Course != "" || a.PerformedAt != "" || len(a.Events) != 1 {
		t.Fatalf("wrong owner projection: %v", a)
	}
}
