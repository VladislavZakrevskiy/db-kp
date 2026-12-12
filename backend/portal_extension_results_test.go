package main

import (
	"context"
	"net/url"
	"strconv"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/protobuf/proto"
)

func (c *extensionClinic) result(ref *pb.Referral, version, text, reason string) *pb.Result {
	return must(c.api.CreateResult(c.doc, &pb.CreateResultRequest{Etag: version, Resource: &pb.Result{Referral: ref.Name, Source: "Учебная лаборатория", PerformedAt: portalStamp(c.today), ResultText: text, CorrectionReason: reason}}))
}
func (c *extensionClinic) publishResult(r *pb.Result, conclusion string) {
	must(c.api.CreateReview(c.doc, &pb.CreateReviewRequest{Etag: "0", PublishToPatient: true, Resource: &pb.Review{Result: r.Name, Conclusion: conclusion}}))
}

func TestPortalExtensionMedicalProjection(t *testing.T) {
	c := newExtension(t)
	child := c.minor(c.today.AddDate(-12, 0, 0))
	a := c.grant(c.adult("reader"), child, "MEDICAL")
	b := c.grant(c.adult("keeper"), child, "MEDICAL")
	book := c.grant(c.adult("organizer"), child, "BOOK")
	manager := c.grant(c.adult("manager"), child, "MANAGE")
	req := c.booking(c.at)
	v := must(c.api.BookProfileAppointment(book.ctx, book.book(req)))
	c.due(v.Name, c.today, 45)
	e, record := c.start(v.Name, v.Etag)
	ref := must(c.api.CreateReferral(c.doc, &pb.CreateReferralRequest{Resource: &pb.Referral{Encounter: e.Name, Study: "private-study"}}))
	v1 := c.result(ref, "0", "private-result-one", "")
	c.publishResult(v1, "private-conclusion-one")
	for _, reader := range []extensionActor{a, b} {
		_, err := c.api.GetProfileAppointment(reader.ctx, reader.get(v.Name))
		portalDenied(t, err)
		if len(must(c.api.ListProfileAppointments(reader.ctx, &pb.ListProfileAppointmentsRequest{Profile: reader.profile})).Items) != 0 {
			t.Fatal("medical-only profile discovered an unpublished visit")
		}
		c.noManagement(reader, v)
		_, err = c.api.BookProfileAppointment(reader.ctx, reader.book(req))
		expectCode(t, err, codes.PermissionDenied)
		_, err = c.api.RecordPerformance(reader.ctx, &pb.RecordPerformanceRequest{Encounter: e.Name, PerformedAt: portalStamp(c.today), RequestId: uuid.NewString()})
		expectCode(t, err, codes.Unauthenticated)
	}
	closed := must(c.api.CompleteEncounter(c.doc, &pb.CompleteEncounterRequest{Name: e.Name, Etag: e.Etag, PublishRecordEtag: strconv.Itoa(int(record.Version)), PublishOrders: []string{ref.Name + "@" + ref.Etag}}))
	if closed.ClosedAt == "" {
		t.Fatal("visit not closed")
	}
	check := func(reader extensionActor, state, text, conclusion string, version int32) {
		t.Helper()
		got := must(c.api.GetProfileAppointment(reader.ctx, reader.get(v.Name)))
		view := new(pb.MyAppointment)
		body := c.http(reader.ctx, reader.path(v.Name), nil, view, 200)
		c.hidden(body, record.History, book.grant.BasisRef, child.Name, ref.Name, v1.Name, c.terms.Service.Code)
		if !proto.Equal(view, got) || got.Status != "COMPLETED" || got.Service != nil || len(got.Events) != 0 || got.PerformedAt != "" || got.Summary.GetDiagnosis() != record.Diagnosis || len(got.Summary.Studies) != 1 {
			t.Fatal("medical-only projection includes administrative data or lacks issued summary")
		}
		s := got.Summary.Studies[0]
		if s.Study != ref.Study || s.Status != state || s.ResultText != text || s.Conclusion != conclusion || s.Version != version || (s.PublishedAt != "") != (version != 0) {
			t.Fatal("wrong result disclosure state")
		}
		page := must(c.api.ListProfileAppointments(reader.ctx, &pb.ListProfileAppointmentsRequest{Profile: reader.profile}))
		if len(page.Items) != 1 || !proto.Equal(page.Items[0], got) {
			t.Fatal("list disclosure differs from detail")
		}
		if version != 1 {
			c.hidden(body, v1.ResultText, "private-conclusion-one")
		}
		if version != 2 {
			c.hidden(body, "private-result-two", "private-conclusion-two")
		}
	}
	redacted := func() {
		t.Helper()
		for _, actor := range []extensionActor{book, manager} {
			view := new(pb.MyAppointment)
			body := c.http(actor.ctx, actor.path(v.Name), nil, view, 200)
			if view.Summary != nil || view.PerformedAt != "" || view.Service.GetCode() != "" || !proto.Equal(view, must(c.api.GetProfileAppointment(actor.ctx, actor.get(v.Name)))) {
				t.Fatal("clinical content in administrative view")
			}
			c.hidden(body, ref.Study, "private-result", "private-conclusion", record.Diagnosis, record.History, ref.Name, c.terms.Version, c.terms.Service.DisplayName)
			page := new(pb.ListMyAppointmentsResponse)
			raw := c.http(actor.ctx, actor.path("appointments"), nil, page, 200)
			c.hidden(raw, ref.Study, "private-result", "private-conclusion", record.Diagnosis)
			if len(page.Items) != 1 || !proto.Equal(view, page.Items[0]) {
				t.Fatal("administrative list disclosed more than detail")
			}
		}
		replay := must(c.api.BookProfileAppointment(book.ctx, book.book(req)))
		if replay.Name != v.Name || replay.Status != "COMPLETED" || replay.Summary != nil || replay.Service.GetCode() != "" {
			t.Fatal("old booking receipt bypassed projection")
		}
	}
	check(a, "AVAILABLE", v1.ResultText, "private-conclusion-one", 1)
	check(b, "AVAILABLE", v1.ResultText, "private-conclusion-one", 1)
	redacted()
	// A previously successful read and the actual booking UUID confer no authority on another profile.
	foreign := c.grant(a.ctx, c.minor(c.today.AddDate(-8, 0, 0)), "MEDICAL")
	_, err := c.api.GetProfileAppointment(foreign.ctx, foreign.get(v.Name))
	portalDenied(t, err)
	c.hidden(c.http(foreign.ctx, foreign.path(v.Name), nil, nil, 403), ref.Study, v1.ResultText)
	for _, actor := range []extensionActor{a, foreign, book, manager} {
		_, err = c.api.GetChart(actor.ctx, &pb.GetChartRequest{Name: child.Name})
		expectCode(t, err, codes.Unauthenticated)
		_, err = c.api.GetResult(actor.ctx, &pb.GetResultRequest{Name: v1.Name})
		expectCode(t, err, codes.Unauthenticated)
		_, err = c.api.ListResults(actor.ctx, &pb.ListResultsRequest{Referral: ref.Name})
		expectCode(t, err, codes.Unauthenticated)
		_, err = c.api.ListPatients(actor.ctx, &pb.ListPatientsRequest{Query: extensionID(child.Name)})
		expectCode(t, err, codes.Unauthenticated)
		_, err = c.api.ListReviews(actor.ctx, &pb.ListReviewsRequest{Result: v1.Name})
		expectCode(t, err, codes.Unauthenticated)
		for _, path := range []string{child.Name + "/chart", ref.Name, v1.Name, "results?referral=" + url.QueryEscape(ref.Name), "reviews?result=" + url.QueryEscape(v1.Name), "patients?query=" + extensionID(child.Name)} {
			c.hidden(c.http(actor.ctx, path, nil, nil, 401), v1.ResultText, ref.Study, child.FullName, record.Diagnosis)
		}
	}
	must(c.api.ChangeRepresentation(c.reg, a.change("REVOKED")))
	c.inaccessible(a)
	v2 := c.result(ref, "1", "private-result-two", "private-correction")
	check(b, "CORRECTION", "", "", 0)
	redacted()
	c.check(`SELECT count(*)=2 AND count(pub.id)=1 FROM result_version r LEFT JOIN patient_publication pub ON pub.result_id=r.id WHERE r.referral_id=$1`, extensionID(ref.Name))
	c.publishResult(v2, "private-conclusion-two")
	check(b, "AVAILABLE", v2.ResultText, "private-conclusion-two", 2)
	redacted()
	_, err = c.api.GetProfileAppointment(a.ctx, a.get(v.Name))
	expectCode(t, err, codes.PermissionDenied)
	c.hidden(c.http(a.ctx, a.path(v.Name), nil, nil, 403), ref.Study, v1.ResultText, v2.ResultText)
	c.check(`SELECT count(*)=2 AND bool_and(pub.patient_id=$2 AND pub.doctor_id=$3) FROM result_version r JOIN patient_publication pub ON pub.result_id=r.id WHERE r.referral_id=$1`, extensionID(ref.Name), extensionID(child.Name), extensionID(c.docStaff.Name))
	if !proto.Equal(closed, must(c.api.GetEncounter(c.doc, &pb.GetEncounterRequest{Name: e.Name}))) {
		t.Fatal("result correction changed closed visit")
	}
}

func TestPortalExtensionLegacyManualResult(t *testing.T) {
	c := newExtension(t)
	p := c.minor(c.today.AddDate(-11, 0, 0))
	actor := c.grant(c.adult("legacy"), p, "BOOK", "MEDICAL")
	e, _ := c.open(p)
	ref := must(c.api.CreateReferral(c.doc, &pb.CreateReferralRequest{Resource: &pb.Referral{Encounter: e.Name, Study: "legacy-study"}}))
	r := c.result(ref, "0", "legacy-text", "")
	must(c.api.CreateReview(c.doc, &pb.CreateReviewRequest{Etag: "0", Resource: &pb.Review{Result: r.Name, Conclusion: "legacy-review"}}))
	must(c.api.CompleteEncounter(c.doc, &pb.CompleteEncounterRequest{Name: e.Name, Etag: e.Etag}))
	v := must(c.api.GetProfileAppointment(actor.ctx, actor.get(e.Appointment)))
	if v.Status != "COMPLETED" || v.Summary != nil || v.Service != nil || v.StartsAt != portalStamp(c.today) || v.EndsAt != portalStamp(c.today.Add(30*time.Minute)) {
		t.Fatal("legacy price, duration or automatic publication")
	}
	c.hidden(c.http(actor.ctx, actor.path(v.Name), nil, new(pb.MyAppointment), 200), ref.Study, r.ResultText, "legacy-review")
	c.check(`SELECT a.price_kopecks IS NULL AND a.service_id IS NULL AND a.service_version IS NULL AND NOT EXISTS(SELECT FROM patient_publication WHERE patient_id=a.patient_id) AND EXISTS(SELECT FROM result_version WHERE referral_id=$2 AND version=1 AND result_text=$3) FROM appointment a WHERE a.id=$1`, extensionID(v.Name), extensionID(ref.Name), r.ResultText)
	for _, ctx := range []context.Context{c.reg, c.doc} {
		if got := c.staffVisit(ctx, v.Name); got.Service != nil || got.Etag != v.Etag {
			t.Fatal("legacy staff projection changed version or price")
		}
	}
}
