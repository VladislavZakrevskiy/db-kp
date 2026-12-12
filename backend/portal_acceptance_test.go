package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/emptypb"
)

func TestPortalAcceptance(t *testing.T) {
	c := portalClinic(t)
	twin := portalClinic(t)
	ctx := t.Context()
	chart := func(clinic *proofClinic) string {
		return must(clinic.api.CreatePatient(clinic.reg, &pb.CreatePatientRequest{
			Resource: &pb.Patient{FullName: "Пациент " + c.suffix, BirthDate: "1990-01-01",
				Phone: "+79990000001", IdentityRef: clinic.suffix}, ConfirmDistinct: true,
		})).Patient.Name
	}
	own, foreign := chart(c), chart(twin)
	if own == foreign {
		t.Fatal("namesakes merged")
	}
	login := "accept" + c.suffix
	body := must(json.Marshal(map[string]string{
		"login": login, "password": c.password, "role": "admin", "staff": c.admStaff.Name,
		"staffId": strings.TrimPrefix(c.admStaff.Name, "staff/"), "patient": foreign, "patientId": strings.TrimPrefix(foreign, "patients/"),
	}))
	out := proofRequest(t, c.mux, ctx, http.MethodPost, "/v1/portal:register", string(body))
	session := new(pb.PortalSession)
	if out.Code != http.StatusOK || protojson.Unmarshal(out.Body.Bytes(), session) != nil || session.GetProfile().GetLinked() {
		t.Fatalf("expected ordinary unlinked registration, HTTP %d", out.Code)
	}
	patient := portalAuth(t, session)
	must(c.api.UpdateMyProfile(patient, &pb.UpdateMyProfileRequest{
		FullName: "Пациент " + c.suffix, Phone: "+79990000001", BirthDate: "1990-01-01", Etag: session.Profile.Etag,
	}))
	deny := func(rig *proofClinic, caller context.Context, path, payload string, err error, want codes.Code, httpCode int) string {
		t.Helper()
		expectCode(t, err, want)
		method := http.MethodGet
		if payload != "" {
			method = http.MethodPost
		}
		r := proofRequest(t, rig.mux, caller, method, "/v1/"+path, payload)
		var problem struct{ Code int }
		if r.Code != httpCode || json.Unmarshal(r.Body.Bytes(), &problem) != nil || problem.Code != int(want) {
			t.Fatalf("%s: unexpected denial HTTP %d, code %d", path, r.Code, problem.Code)
		}
		for _, secret := range []string{c.suffix, twin.suffix, foreign, own, "private-diagnosis", session.Token} {
			if strings.Contains(r.Body.String(), secret) || strings.Contains(err.Error(), secret) {
				t.Fatal("denial disclosed private data")
			}
		}
		return err.Error() + r.Body.String()
	}
	_, err := c.api.GetPatient(patient, &pb.GetPatientRequest{Name: foreign})
	deny(c, patient, foreign, "", err, codes.Unauthenticated, http.StatusUnauthorized)
	_, err = c.api.GetChart(patient, &pb.GetChartRequest{Name: foreign})
	deny(c, patient, foreign+"/chart", "", err, codes.Unauthenticated, http.StatusUnauthorized)
	shift, doc, at := portalSlots(t, c)
	book := portalBook(doc, 0)
	_, err = c.api.BookMyAppointment(ctx, book)
	deny(c, ctx, "me/appointments", string(must(protojson.Marshal(book))), err, codes.Unauthenticated, http.StatusUnauthorized)
	phone := portalPhone(c, own, shift, at)
	other := portalPhone(twin, foreign, portalShift(twin, twin.docStaff.Name, at), at)
	old, current := portalCode(c, patient, own), portalCode(c, patient, own)
	_, err = c.api.ConfirmChartLink(patient, old)
	expectCode(t, err, codes.PermissionDenied)
	must(c.api.ConfirmChartLink(patient, current))
	_, err = c.api.ConfirmChartLink(patient, current)
	expectCode(t, err, codes.PermissionDenied)
	items := must(c.api.ListMyAppointments(patient, &pb.ListMyAppointmentsRequest{})).Items
	if len(items) != 1 || items[0].Name != phone.Name {
		t.Fatal("expected only the verified chart's telephone booking")
	}
	// Compare a real namesake with a nonexistent object, including both error bodies.
	var baseline [3]string
	for i, name := range []string{other.Name, "appointments/" + uuid.NewString()} {
		_, getErr := c.api.GetMyAppointment(patient, &pb.GetAppointmentRequest{Name: name})
		move := &pb.RescheduleMyAppointmentRequest{Name: name, Etag: other.Etag, StartsAt: doc.StartsAt[1], RequestId: uuid.NewString()}
		_, moveErr := c.api.RescheduleMyAppointment(patient, move)
		cancel := &pb.CancelAppointmentRequest{Name: name, Etag: other.Etag, Reason: "Перемена планов", RequestId: uuid.NewString()}
		_, cancelErr := c.api.CancelMyAppointment(patient, cancel)
		payloads := []string{"", string(must(protojson.Marshal(move))), string(must(protojson.Marshal(cancel)))}
		for j, e := range []error{getErr, moveErr, cancelErr} {
			portalDenied(t, e)
			path := "me/" + name + []string{"", ":reschedule", ":cancel"}[j]
			code := status.Code(e)
			msg := deny(c, patient, path, payloads[j], e, code, map[codes.Code]int{codes.PermissionDenied: 403, codes.NotFound: 404}[code])
			if i == 0 {
				baseline[j] = msg
			} else if baseline[j] != msg {
				t.Fatal("object existence disclosed")
			}
		}
	}
	kept := must(twin.api.GetAppointment(twin.reg, &pb.GetAppointmentRequest{Name: other.Name}))
	if kept.Status != "BOOKED" || kept.StartsAt != other.StartsAt || kept.Etag != other.Etag {
		t.Fatal("namesake's booking changed")
	}

	now := portalNow(t, c).Truncate(30 * time.Minute)
	visit := portalPhone(c, own, portalShift(c, c.docStaff.Name, now), now.Add(time.Hour))
	must(c.owner.Exec(ctx, `UPDATE appointment SET starts_at=$1, ends_at=$2 WHERE id=$3`, now, now.Add(30*time.Minute), strings.TrimPrefix(visit.Name, "appointments/")))
	start := &pb.StartAppointmentRequest{Name: visit.Name, Etag: visit.Etag}
	_, err = twin.api.StartAppointment(twin.doc, start)
	deny(twin, twin.doc, visit.Name+":start", string(must(protojson.Marshal(start))), err, codes.PermissionDenied, http.StatusForbidden)
	enc := must(c.api.StartAppointment(c.doc, start))
	record := must(c.api.CreateRecord(c.doc, &pb.CreateRecordRequest{Etag: "0", Resource: &pb.Record{Encounter: enc.Name, Diagnosis: "private-diagnosis", Recommendations: "Контроль"}}))
	for _, caller := range []context.Context{c.reg, c.adm} {
		_, err = c.api.GetRecord(caller, &pb.GetRecordRequest{Name: record.Name})
		deny(c, caller, record.Name, "", err, codes.PermissionDenied, http.StatusForbidden)
	}
	link := must(c.api.GetChartLink(c.reg, &pb.GetChartLinkRequest{Name: own}))
	portalRevoke(c, own, true)
	_, err = c.api.GetMyProfile(patient, &emptypb.Empty{})
	deny(c, patient, "me", "", err, codes.Unauthenticated, http.StatusUnauthorized)
	_, err = c.api.GetMyAppointment(patient, &pb.GetAppointmentRequest{Name: phone.Name})
	deny(c, patient, "me/"+phone.Name, "", err, codes.Unauthenticated, http.StatusUnauthorized)
	var count int
	if err := c.owner.QueryRow(ctx, `SELECT count(*) FROM audit_entry WHERE entity_id=$1 AND actor_id=$2
		AND action='RevokeChartLink' AND outcome='SUCCESS'`, strings.Split(link.Etag, ":")[0], strings.TrimPrefix(c.regStaff.Name, "staff/")).Scan(&count); err != nil || count != 1 {
		t.Fatalf("expected one attributed suspension, count=%d err=%v", count, err)
	}
}
