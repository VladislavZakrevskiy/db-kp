package application

import (
	"context"
	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"google.golang.org/protobuf/types/known/emptypb"
)

func (s *Service) Login(ctx context.Context, r *pb.LoginRequest) (*pb.Session, error) {
	return s.iam().Login(ctx, r)
}

func (s *Service) ListPatients(ctx context.Context, token string, r *pb.ListPatientsRequest) (*pb.ListPatientsResponse, error) {
	return s.registry().ListPatients(ctx, token, r)
}

func (s *Service) GetPatient(ctx context.Context, token string, r *pb.GetPatientRequest) (*pb.Patient, error) {
	return s.registry().GetPatient(ctx, token, r)
}

func (s *Service) CreatePatient(ctx context.Context, token string, r *pb.CreatePatientRequest) (*pb.Registration, error) {
	return s.registry().CreatePatient(ctx, token, r)
}

func (s *Service) UpdatePatient(ctx context.Context, token string, r *pb.UpdatePatientRequest) (*pb.Patient, error) {
	return s.registry().UpdatePatient(ctx, token, r)
}

func (s *Service) ListStaff(ctx context.Context, token string, r *pb.ListStaffRequest) (*pb.ListStaffResponse, error) {
	return s.iam().ListStaff(ctx, token, r)
}

func (s *Service) GetStaff(ctx context.Context, token string, r *pb.GetStaffRequest) (*pb.Staff, error) {
	return s.iam().GetStaff(ctx, token, r)
}

func (s *Service) CreateStaff(ctx context.Context, token string, r *pb.CreateStaffRequest) (*pb.Staff, error) {
	return s.iam().CreateStaff(ctx, token, r)
}

func (s *Service) UpdateStaff(ctx context.Context, token string, r *pb.UpdateStaffRequest) (*pb.Staff, error) {
	out, err := s.iam().UpdateStaff(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) ListSchedules(ctx context.Context, token string, r *pb.ListSchedulesRequest) (*pb.ListSchedulesResponse, error) {
	return s.registry().ListSchedules(ctx, token, r)
}

func (s *Service) GetSchedule(ctx context.Context, token string, r *pb.GetScheduleRequest) (*pb.Schedule, error) {
	return s.registry().GetSchedule(ctx, token, r)
}

func (s *Service) CreateSchedule(ctx context.Context, token string, r *pb.CreateScheduleRequest) (*pb.Schedule, error) {
	out, err := s.registry().CreateSchedule(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) UpdateSchedule(ctx context.Context, token string, r *pb.UpdateScheduleRequest) (*pb.Schedule, error) {
	out, err := s.registry().UpdateSchedule(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) DeleteSchedule(ctx context.Context, token string, r *pb.DeleteScheduleRequest) (*emptypb.Empty, error) {
	out, err := s.registry().DeleteSchedule(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) ListAppointments(ctx context.Context, token string, r *pb.ListAppointmentsRequest) (*pb.ListAppointmentsResponse, error) {
	return s.registry().ListAppointments(ctx, token, r)
}

func (s *Service) GetAppointment(ctx context.Context, token string, r *pb.GetAppointmentRequest) (*pb.Appointment, error) {
	return s.registry().GetAppointment(ctx, token, r)
}

func (s *Service) CreateAppointment(ctx context.Context, token string, r *pb.CreateAppointmentRequest) (*pb.Appointment, error) {
	out, err := s.registry().CreateAppointment(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) ListEncounters(ctx context.Context, token string, r *pb.ListEncountersRequest) (*pb.ListEncountersResponse, error) {
	return s.clinical().ListEncounters(ctx, token, r)
}

func (s *Service) GetEncounter(ctx context.Context, token string, r *pb.GetEncounterRequest) (*pb.Encounter, error) {
	return s.clinical().GetEncounter(ctx, token, r)
}

func (s *Service) ListRecords(ctx context.Context, token string, r *pb.ListRecordsRequest) (*pb.ListRecordsResponse, error) {
	return s.clinical().ListRecords(ctx, token, r)
}

func (s *Service) GetRecord(ctx context.Context, token string, r *pb.GetRecordRequest) (*pb.Record, error) {
	return s.clinical().GetRecord(ctx, token, r)
}

func (s *Service) CreateRecord(ctx context.Context, token string, r *pb.CreateRecordRequest) (*pb.Record, error) {
	return s.clinical().CreateRecord(ctx, token, r)
}

func (s *Service) ListPrescriptions(ctx context.Context, token string, r *pb.ListPrescriptionsRequest) (*pb.ListPrescriptionsResponse, error) {
	return s.clinical().ListPrescriptions(ctx, token, r)
}

func (s *Service) GetPrescription(ctx context.Context, token string, r *pb.GetPrescriptionRequest) (*pb.Prescription, error) {
	return s.clinical().GetPrescription(ctx, token, r)
}

func (s *Service) CreatePrescription(ctx context.Context, token string, r *pb.CreatePrescriptionRequest) (*pb.Prescription, error) {
	return s.clinical().CreatePrescription(ctx, token, r)
}

func (s *Service) ListReferrals(ctx context.Context, token string, r *pb.ListReferralsRequest) (*pb.ListReferralsResponse, error) {
	return s.clinical().ListReferrals(ctx, token, r)
}

func (s *Service) GetReferral(ctx context.Context, token string, r *pb.GetReferralRequest) (*pb.Referral, error) {
	return s.clinical().GetReferral(ctx, token, r)
}

func (s *Service) CreateReferral(ctx context.Context, token string, r *pb.CreateReferralRequest) (*pb.Referral, error) {
	return s.clinical().CreateReferral(ctx, token, r)
}

func (s *Service) ListResults(ctx context.Context, token string, r *pb.ListResultsRequest) (*pb.ListResultsResponse, error) {
	return s.clinical().ListResults(ctx, token, r)
}

func (s *Service) GetResult(ctx context.Context, token string, r *pb.GetResultRequest) (*pb.Result, error) {
	return s.clinical().GetResult(ctx, token, r)
}

func (s *Service) CreateResult(ctx context.Context, token string, r *pb.CreateResultRequest) (*pb.Result, error) {
	return s.clinical().CreateResult(ctx, token, r)
}

func (s *Service) ListReviews(ctx context.Context, token string, r *pb.ListReviewsRequest) (*pb.ListReviewsResponse, error) {
	return s.clinical().ListReviews(ctx, token, r)
}

func (s *Service) GetReview(ctx context.Context, token string, r *pb.GetReviewRequest) (*pb.Review, error) {
	return s.clinical().GetReview(ctx, token, r)
}

func (s *Service) CreateReview(ctx context.Context, token string, r *pb.CreateReviewRequest) (*pb.Review, error) {
	return s.clinical().CreateReview(ctx, token, r)
}

func (s *Service) ListAuditEntries(ctx context.Context, token string, r *pb.ListAuditEntriesRequest) (*pb.ListAuditEntriesResponse, error) {
	return s.clinical().ListAuditEntries(ctx, token, r)
}

func (s *Service) ListMonthlyWorkloads(ctx context.Context, token string, r *pb.ListMonthlyWorkloadsRequest) (*pb.ListMonthlyWorkloadsResponse, error) {
	return s.analytics().ListMonthlyWorkloads(ctx, token, r)
}

func (s *Service) ListTransferItems(ctx context.Context, token string, r *pb.ListTransferItemsRequest) (*pb.ListTransferItemsResponse, error) {
	return s.clinical().ListTransferItems(ctx, token, r)
}

func (s *Service) RescheduleAppointment(ctx context.Context, token string, r *pb.RescheduleAppointmentRequest) (*pb.Appointment, error) {
	out, err := s.registry().RescheduleAppointment(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) CancelAppointment(ctx context.Context, token string, r *pb.CancelAppointmentRequest) (*pb.Appointment, error) {
	out, err := s.registry().CancelAppointment(ctx, token, r)
	s.calendarChanged(err)
	return out, err
}

func (s *Service) StartAppointment(ctx context.Context, token string, r *pb.StartAppointmentRequest) (*pb.Encounter, error) {
	return s.clinical().StartAppointment(ctx, token, r)
}

func (s *Service) CompleteEncounter(ctx context.Context, token string, r *pb.CompleteEncounterRequest) (*pb.Encounter, error) {
	return s.clinical().CompleteEncounter(ctx, token, r)
}

func (s *Service) CancelReferral(ctx context.Context, token string, r *pb.CancelReferralRequest) (*pb.Referral, error) {
	return s.clinical().CancelReferral(ctx, token, r)
}

func (s *Service) CancelPrescription(ctx context.Context, token string, r *pb.CancelPrescriptionRequest) (*pb.Prescription, error) {
	return s.clinical().CancelPrescription(ctx, token, r)
}

func (s *Service) TransferEncounter(ctx context.Context, token string, r *pb.TransferEncounterRequest) (*pb.TransferItem, error) {
	return s.clinical().TransferEncounter(ctx, token, r)
}

func (s *Service) TransferReferral(ctx context.Context, token string, r *pb.TransferReferralRequest) (*pb.TransferItem, error) {
	return s.clinical().TransferReferral(ctx, token, r)
}

func (s *Service) DisableStaff(ctx context.Context, token string, r *pb.DisableStaffRequest) (*pb.Staff, error) {
	return s.iam().DisableStaff(ctx, token, r)
}

func (s *Service) GetChart(ctx context.Context, token string, r *pb.GetChartRequest) (*pb.Chart, error) {
	return s.clinical().GetChart(ctx, token, r)
}

func (s *Service) ListResultQueue(ctx context.Context, token string, r *pb.ListResultQueueRequest) (*pb.ListResultQueueResponse, error) {
	return s.clinical().ListResultQueue(ctx, token, r)
}

func (s *Service) GetAnalyticsStatus(ctx context.Context, token string, r *emptypb.Empty) (*pb.AnalyticsStatus, error) {
	return s.analytics().GetAnalyticsStatus(ctx, token, r)
}

func (s *Service) RefreshAnalytics(ctx context.Context, token string, r *emptypb.Empty) (*pb.AnalyticsStatus, error) {
	return s.analytics().RefreshAnalytics(ctx, token, r)
}
