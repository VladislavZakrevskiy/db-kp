package main

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"google.golang.org/grpc/codes"
)

func TestPortalPublicationVersions(t *testing.T) {
	c := portalClinic(t)
	patient := portalAdult(t, c, "reader")
	other := portalAdult(t, c, "other")
	chart := portalChart(c)
	must(c.api.ConfirmChartLink(patient, portalCode(c, patient, chart)))
	// Book ahead, then advance only this fixture to the current Moscow interval.
	at := portalNow(t, c).Truncate(30 * time.Minute)
	visit := portalPhone(c, chart, portalShift(c, c.docStaff.Name, at), at.Add(time.Hour))
	must(c.owner.Exec(t.Context(), `UPDATE appointment SET starts_at=$1,ends_at=$2 WHERE id=$3`,
		at, at.Add(30*time.Minute), strings.TrimPrefix(visit.Name, "appointments/")))
	get := &pb.GetAppointmentRequest{Name: visit.Name}
	enc := must(c.api.StartAppointment(c.doc, &pb.StartAppointmentRequest{Name: visit.Name, Etag: visit.Etag}))
	const internal = "private-history-marker"
	record := must(c.api.CreateRecord(c.doc, &pb.CreateRecordRequest{Etag: "0", Resource: &pb.Record{
		Encounter: enc.Name, History: internal, Diagnosis: "Учебный диагноз", Recommendations: "Контроль через неделю",
	}}))
	order := func(study string) *pb.Referral {
		return must(c.api.CreateReferral(c.doc, &pb.CreateReferralRequest{Resource: &pb.Referral{Encounter: enc.Name, Study: study}}))
	}
	first, second := order("Анализ А"), order("Анализ Б")
	withdrawn := order("Отменённый анализ")
	rx := must(c.api.CreatePrescription(c.doc, &pb.CreatePrescriptionRequest{Resource: &pb.Prescription{
		Encounter: enc.Name, Text: "Учебное назначение",
	}}))
	result := func(ref *pb.Referral, text, etag, reason string) *pb.Result {
		return must(c.api.CreateResult(c.doc, &pb.CreateResultRequest{Etag: etag, Resource: &pb.Result{
			Referral: ref.Name, PerformedAt: portalStamp(at), Source: "Стенд", ResultText: text, CorrectionReason: reason,
		}}))
	}
	publish := func(r *pb.Result, conclusion string) {
		must(c.api.CreateReview(c.doc, &pb.CreateReviewRequest{Etag: "0", PublishToPatient: true,
			Resource: &pb.Review{Result: r.Name, Conclusion: conclusion}}))
	}
	v1 := result(first, "result-A1", "0", "")
	publish(v1, "conclusion-A1")
	if must(c.api.GetMyAppointment(patient, get)).Summary != nil {
		t.Fatal("draft or early review visible before referral publication")
	}
	preview := func() []string {
		return []string{first.Name + "@" + first.Etag, second.Name + "@" + second.Etag,
			withdrawn.Name + "@" + withdrawn.Etag, rx.Name + "@" + rx.Etag}
	}
	complete := &pb.CompleteEncounterRequest{
		Name: enc.Name, Etag: enc.Etag, PublishRecordEtag: strconv.Itoa(int(record.Version) + 1), PublishOrders: preview(),
	}
	rejectPreview := func() {
		t.Helper()
		_, err := c.api.CompleteEncounter(c.doc, complete)
		expectCode(t, err, codes.Aborted)
		open := must(c.api.GetEncounter(c.doc, &pb.GetEncounterRequest{Name: enc.Name}))
		current := must(c.api.GetMyAppointment(patient, get))
		if open.ClosedAt != "" || open.Etag != enc.Etag || current.Status != "IN_PROGRESS" || current.Summary != nil {
			t.Fatal("stale preview closed the encounter, changed its version or exposed the summary")
		}
	}
	rejectPreview()
	complete.PublishRecordEtag = strconv.Itoa(int(record.Version))
	rx = must(c.api.CancelPrescription(c.doc, &pb.CancelPrescriptionRequest{Name: rx.Name, Etag: rx.Etag, Reason: internal}))
	rejectPreview() // Same resources, but the prescription changed after preview.
	complete.PublishOrders = preview()
	withdrawn = must(c.api.CancelReferral(c.doc, &pb.CancelReferralRequest{Name: withdrawn.Name, Etag: withdrawn.Etag, Reason: internal}))
	rejectPreview()
	complete.PublishOrders = nil
	rejectPreview()
	complete.PublishOrders = preview()[:2] // Omitting cancelled orders is not a valid preview.
	rejectPreview()
	complete.PublishOrders = preview()
	must(c.api.CompleteEncounter(c.doc, complete))
	check := func(state, text, conclusion string, version int32, secondState string) {
		t.Helper()
		got := must(c.api.GetMyAppointment(patient, get))
		s := got.Summary
		if got.Status != "COMPLETED" || s == nil || s.Diagnosis != record.Diagnosis || s.Recommendations != record.Recommendations ||
			s.Version != record.Version || s.PublishedAt == "" || len(s.Studies) != 3 {
			t.Fatal("expected completed visit with exact published summary and all referrals")
		}
		if len(s.Prescriptions) != 1 || s.Prescriptions[0].Text != rx.Text || !s.Prescriptions[0].Cancelled {
			t.Fatal("cancelled prescription missing or shown as active")
		}
		studies := make(map[string]*pb.VisitStudy, len(s.Studies))
		for _, study := range s.Studies {
			studies[study.Study] = study
		}
		if studies[withdrawn.Study].GetStatus() != "CANCELLED" {
			t.Fatal("cancelled referral missing or pending")
		}
		a, b := studies[first.Study], studies[second.Study]
		if a == nil || b == nil || a.Status != state || a.ResultText != text || a.Conclusion != conclusion ||
			b.Status != secondState || b.ResultText != "" || b.Conclusion != "" {
			t.Fatalf("expected independent studies %s/%s without unpublished contents", state, secondState)
		}
		if state == "AVAILABLE" && (a.Version != version || a.PublishedAt == "") {
			t.Fatalf("expected published result version %d, got %d", version, a.Version)
		}
	}
	check("AVAILABLE", v1.ResultText, "conclusion-A1", v1.Version, "WAITING")
	pending := result(second, "private-result-B", "0", "")
	check("AVAILABLE", v1.ResultText, "conclusion-A1", v1.Version, "REVIEW")
	v2 := result(first, "result-A2", "1", internal)
	check("CORRECTION", "", "", 0, "REVIEW")
	out := proofRequest(t, c.mux, patient, http.MethodGet, "/v1/me/"+visit.Name, "")
	if out.Code != http.StatusOK || !strings.Contains(out.Body.String(), "CORRECTION") {
		t.Fatalf("correction not visible via HTTP: %d", out.Code)
	}
	for _, forbidden := range []string{internal, pending.ResultText, v2.ResultText, "conclusion-A1", c.docStaff.Name} {
		if strings.Contains(out.Body.String(), forbidden) {
			t.Fatal("HTTP exposed internal, pending or superseded content")
		}
	}
	publish(v2, "conclusion-A2")
	check("AVAILABLE", v2.ResultText, "conclusion-A2", v2.Version, "REVIEW")
	_, err := c.api.GetMyAppointment(other, get)
	portalDenied(t, err)
	for _, caller := range []context.Context{c.reg, c.adm} {
		_, err = c.api.GetChart(caller, &pb.GetChartRequest{Name: chart})
		expectCode(t, err, codes.PermissionDenied)
	}
	portalRevoke(c, chart, false)
	_, err = c.api.GetMyAppointment(patient, get)
	expectCode(t, err, codes.Unauthenticated)
	fresh := portalAuth(t, must(c.api.LoginAccount(t.Context(), &pb.LoginRequest{Login: "reader" + c.suffix, Password: c.password})))
	_, err = c.api.GetMyAppointment(fresh, get)
	portalDenied(t, err)
	if must(c.api.GetAppointment(c.reg, get)).Status != "COMPLETED" {
		t.Fatal("revocation changed completed visit")
	}
}
