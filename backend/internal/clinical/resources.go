package clinical

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
)

func (s *Service) ListEncounters(ctx context.Context, token string, r *pb.ListEncountersRequest) (*pb.ListEncountersResponse, error) {
	return run(ctx, s, token, "ListEncounters", tx.Query, r, func(u *operation, c context.Context, r *pb.ListEncountersRequest) (*pb.ListEncountersResponse, error) {
		xs, t, n, e := list(c, u, encounterSpec, r, func() *pb.Encounter { return new(pb.Encounter) })
		return &pb.ListEncountersResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) GetEncounter(ctx context.Context, token string, r *pb.GetEncounterRequest) (*pb.Encounter, error) {
	return run(ctx, s, token, "GetEncounter", tx.Query, r, func(u *operation, c context.Context, r *pb.GetEncounterRequest) (*pb.Encounter, error) {
		return get(c, u, encounterSpec, r.Name, new(pb.Encounter))
	})
}

func (s *Service) ListRecords(ctx context.Context, token string, r *pb.ListRecordsRequest) (*pb.ListRecordsResponse, error) {
	return run(ctx, s, token, "ListRecords", tx.Query, r, func(u *operation, c context.Context, r *pb.ListRecordsRequest) (*pb.ListRecordsResponse, error) {
		xs, t, n, e := list(c, u, recordSpec, r, func() *pb.Record { return new(pb.Record) })
		return &pb.ListRecordsResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) GetRecord(ctx context.Context, token string, r *pb.GetRecordRequest) (*pb.Record, error) {
	return run(ctx, s, token, "GetRecord", tx.Query, r, func(u *operation, c context.Context, r *pb.GetRecordRequest) (*pb.Record, error) {
		return get(c, u, recordSpec, r.Name, new(pb.Record))
	})
}

func (s *Service) ListPrescriptions(ctx context.Context, token string, r *pb.ListPrescriptionsRequest) (*pb.ListPrescriptionsResponse, error) {
	return run(ctx, s, token, "ListPrescriptions", tx.Query, r, func(u *operation, c context.Context, r *pb.ListPrescriptionsRequest) (*pb.ListPrescriptionsResponse, error) {
		xs, t, n, e := list(c, u, prescriptionSpec, r, func() *pb.Prescription { return new(pb.Prescription) })
		return &pb.ListPrescriptionsResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) GetPrescription(ctx context.Context, token string, r *pb.GetPrescriptionRequest) (*pb.Prescription, error) {
	return run(ctx, s, token, "GetPrescription", tx.Query, r, func(u *operation, c context.Context, r *pb.GetPrescriptionRequest) (*pb.Prescription, error) {
		return get(c, u, prescriptionSpec, r.Name, new(pb.Prescription))
	})
}

func (s *Service) ListReferrals(ctx context.Context, token string, r *pb.ListReferralsRequest) (*pb.ListReferralsResponse, error) {
	return run(ctx, s, token, "ListReferrals", tx.Query, r, func(u *operation, c context.Context, r *pb.ListReferralsRequest) (*pb.ListReferralsResponse, error) {
		xs, t, n, e := list(c, u, referralSpec, r, func() *pb.Referral { return new(pb.Referral) })
		return &pb.ListReferralsResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) GetReferral(ctx context.Context, token string, r *pb.GetReferralRequest) (*pb.Referral, error) {
	return run(ctx, s, token, "GetReferral", tx.Query, r, func(u *operation, c context.Context, r *pb.GetReferralRequest) (*pb.Referral, error) {
		return get(c, u, referralSpec, r.Name, new(pb.Referral))
	})
}

func (s *Service) ListResults(ctx context.Context, token string, r *pb.ListResultsRequest) (*pb.ListResultsResponse, error) {
	return run(ctx, s, token, "ListResults", tx.Query, r, func(u *operation, c context.Context, r *pb.ListResultsRequest) (*pb.ListResultsResponse, error) {
		xs, t, n, e := list(c, u, resultSpec, r, func() *pb.Result { return new(pb.Result) })
		return &pb.ListResultsResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) GetResult(ctx context.Context, token string, r *pb.GetResultRequest) (*pb.Result, error) {
	return run(ctx, s, token, "GetResult", tx.Query, r, func(u *operation, c context.Context, r *pb.GetResultRequest) (*pb.Result, error) {
		return get(c, u, resultSpec, r.Name, new(pb.Result))
	})
}

func (s *Service) ListReviews(ctx context.Context, token string, r *pb.ListReviewsRequest) (*pb.ListReviewsResponse, error) {
	return run(ctx, s, token, "ListReviews", tx.Query, r, func(u *operation, c context.Context, r *pb.ListReviewsRequest) (*pb.ListReviewsResponse, error) {
		xs, t, n, e := list(c, u, reviewSpec, r, func() *pb.Review { return new(pb.Review) })
		return &pb.ListReviewsResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) GetReview(ctx context.Context, token string, r *pb.GetReviewRequest) (*pb.Review, error) {
	return run(ctx, s, token, "GetReview", tx.Query, r, func(u *operation, c context.Context, r *pb.GetReviewRequest) (*pb.Review, error) {
		return get(c, u, reviewSpec, r.Name, new(pb.Review))
	})
}

func (s *Service) ListAuditEntries(ctx context.Context, token string, r *pb.ListAuditEntriesRequest) (*pb.ListAuditEntriesResponse, error) {
	return run(ctx, s, token, "ListAuditEntries", tx.Query, r, func(u *operation, c context.Context, r *pb.ListAuditEntriesRequest) (*pb.ListAuditEntriesResponse, error) {
		xs, t, n, e := list(c, u, auditSpec, r, func() *pb.Audit { return new(pb.Audit) })
		return &pb.ListAuditEntriesResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) ListTransferItems(ctx context.Context, token string, r *pb.ListTransferItemsRequest) (*pb.ListTransferItemsResponse, error) {
	return run(ctx, s, token, "ListTransferItems", tx.Query, r, func(u *operation, c context.Context, r *pb.ListTransferItemsRequest) (*pb.ListTransferItemsResponse, error) {
		xs, t, n, e := list(c, u, transferSpec, r, func() *pb.TransferItem { return new(pb.TransferItem) })
		return &pb.ListTransferItemsResponse{Items: xs, NextPageToken: t, TotalCount: n}, e
	})
}

func (s *Service) StartAppointment(ctx context.Context, token string, r *pb.StartAppointmentRequest) (*pb.Encounter, error) {
	return run(ctx, s, token, "StartAppointment", tx.Command, r, (*operation).startAppointment)
}

func (s *Service) CompleteEncounter(ctx context.Context, token string, r *pb.CompleteEncounterRequest) (*pb.Encounter, error) {
	return run(ctx, s, token, "CompleteEncounter", tx.Command, r, (*operation).completeEncounter)
}

func (s *Service) CreateRecord(ctx context.Context, token string, r *pb.CreateRecordRequest) (*pb.Record, error) {
	return run(ctx, s, token, "CreateRecord", tx.Command, r, (*operation).createRecord)
}

func (s *Service) CreatePrescription(ctx context.Context, token string, r *pb.CreatePrescriptionRequest) (*pb.Prescription, error) {
	return run(ctx, s, token, "CreatePrescription", tx.Command, r, (*operation).createPrescription)
}

func (s *Service) CancelPrescription(ctx context.Context, token string, r *pb.CancelPrescriptionRequest) (*pb.Prescription, error) {
	return run(ctx, s, token, "CancelPrescription", tx.Command, r, (*operation).cancelPrescription)
}

func (s *Service) CreateReferral(ctx context.Context, token string, r *pb.CreateReferralRequest) (*pb.Referral, error) {
	return run(ctx, s, token, "CreateReferral", tx.Command, r, (*operation).createReferral)
}

func (s *Service) CancelReferral(ctx context.Context, token string, r *pb.CancelReferralRequest) (*pb.Referral, error) {
	return run(ctx, s, token, "CancelReferral", tx.Command, r, (*operation).cancelReferral)
}

func (s *Service) CreateResult(ctx context.Context, token string, r *pb.CreateResultRequest) (*pb.Result, error) {
	return run(ctx, s, token, "CreateResult", tx.Command, r, (*operation).createResult)
}

func (s *Service) CreateReview(ctx context.Context, token string, r *pb.CreateReviewRequest) (*pb.Review, error) {
	return run(ctx, s, token, "CreateReview", tx.Command, r, (*operation).createReview)
}

func (s *Service) TransferEncounter(ctx context.Context, token string, r *pb.TransferEncounterRequest) (*pb.TransferItem, error) {
	return run(ctx, s, token, "TransferEncounter", tx.Command, r, (*operation).transferEncounter)
}

func (s *Service) TransferReferral(ctx context.Context, token string, r *pb.TransferReferralRequest) (*pb.TransferItem, error) {
	return run(ctx, s, token, "TransferReferral", tx.Command, r, (*operation).transferReferral)
}

func (s *Service) GetChart(ctx context.Context, token string, r *pb.GetChartRequest) (*pb.Chart, error) {
	return run(ctx, s, token, "GetChart", tx.Snapshot, r, (*operation).getChart)
}

func (s *Service) ListResultQueue(ctx context.Context, token string, r *pb.ListResultQueueRequest) (*pb.ListResultQueueResponse, error) {
	return run(ctx, s, token, "ListResultQueue", tx.Query, r, (*operation).listResultQueue)
}
