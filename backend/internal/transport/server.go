package transport

import (
	"context"
	"errors"
	"strings"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/durationpb"
	"google.golang.org/protobuf/types/known/emptypb"
)

type server struct {
	pb.UnimplementedMISServer
	app *application.Service
}

func New(app *application.Service) pb.MISServer {
	return &server{app: app}
}

func bearer(ctx context.Context) string {
	v := metadata.ValueFromIncomingContext(ctx, "authorization")
	if len(v) != 1 {
		return ""
	}
	scheme, value, ok := strings.Cut(v[0], " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") {
		return ""
	}
	return value
}

var rpcCodes = map[faults.Kind]codes.Code{
	faults.KindInvalid:         codes.InvalidArgument,
	faults.KindPrecondition:    codes.FailedPrecondition,
	faults.KindForbidden:       codes.PermissionDenied,
	faults.KindUnauthenticated: codes.Unauthenticated,
	faults.KindConflict:        codes.Aborted,
	faults.KindMissing:         codes.NotFound,
	faults.KindDuplicate:       codes.AlreadyExists,
	faults.KindInternal:        codes.Internal,
	faults.KindUnavailable:     codes.Unavailable,
	faults.KindCanceled:        codes.Canceled,
	faults.KindDeadline:        codes.DeadlineExceeded,
	faults.KindExhausted:       codes.ResourceExhausted,
	faults.KindTransient:       codes.Unavailable,
}

func response[T any](result *T, err error) (*T, error) {
	if err == nil {
		return result, nil
	}
	var f *faults.Fault
	if errors.As(err, &f) {
		if c, ok := rpcCodes[f.Kind]; ok {
			statusErr := status.New(c, f.Error())
			if f.RetryAfter > 0 {
				if detailed, e := statusErr.WithDetails(&errdetails.RetryInfo{RetryDelay: durationpb.New(f.RetryAfter)}); e == nil {
					statusErr = detailed
				}
			}
			return nil, statusErr.Err()
		}
	}
	return nil, status.Error(codes.Internal, "Операция не выполнена")
}

func (s *server) Login(ctx context.Context, r *pb.LoginRequest) (*pb.Session, error) {
	return response(s.app.IAM.Login(ctx, r))
}

func (s *server) GetPublicAvailability(ctx context.Context, r *pb.GetPublicAvailabilityRequest) (*pb.PublicAvailability, error) {
	return response(s.app.GetPublicAvailability(ctx, r.GetDate()))
}

func (s *server) ListPatients(ctx context.Context, r *pb.ListPatientsRequest) (*pb.ListPatientsResponse, error) {
	return response(s.app.Registry.ListPatients(ctx, bearer(ctx), r))
}

func (s *server) GetPatient(ctx context.Context, r *pb.GetPatientRequest) (*pb.Patient, error) {
	return response(s.app.Registry.GetPatient(ctx, bearer(ctx), r))
}

func (s *server) CreatePatient(ctx context.Context, r *pb.CreatePatientRequest) (*pb.Registration, error) {
	return response(s.app.Registry.CreatePatient(ctx, bearer(ctx), r))
}

func (s *server) UpdatePatient(ctx context.Context, r *pb.UpdatePatientRequest) (*pb.Patient, error) {
	return response(s.app.Registry.UpdatePatient(ctx, bearer(ctx), r))
}

func (s *server) ListStaff(ctx context.Context, r *pb.ListStaffRequest) (*pb.ListStaffResponse, error) {
	return response(s.app.IAM.ListStaff(ctx, bearer(ctx), r))
}

func (s *server) GetStaff(ctx context.Context, r *pb.GetStaffRequest) (*pb.Staff, error) {
	return response(s.app.IAM.GetStaff(ctx, bearer(ctx), r))
}

func (s *server) CreateStaff(ctx context.Context, r *pb.CreateStaffRequest) (*pb.Staff, error) {
	return response(s.app.IAM.CreateStaff(ctx, bearer(ctx), r))
}

func (s *server) UpdateStaff(ctx context.Context, r *pb.UpdateStaffRequest) (*pb.Staff, error) {
	return response(s.app.UpdateStaff(ctx, bearer(ctx), r))
}

func (s *server) ListSchedules(ctx context.Context, r *pb.ListSchedulesRequest) (*pb.ListSchedulesResponse, error) {
	return response(s.app.Registry.ListSchedules(ctx, bearer(ctx), r))
}

func (s *server) GetSchedule(ctx context.Context, r *pb.GetScheduleRequest) (*pb.Schedule, error) {
	return response(s.app.Registry.GetSchedule(ctx, bearer(ctx), r))
}

func (s *server) CreateSchedule(ctx context.Context, r *pb.CreateScheduleRequest) (*pb.Schedule, error) {
	return response(s.app.CreateSchedule(ctx, bearer(ctx), r))
}

func (s *server) UpdateSchedule(ctx context.Context, r *pb.UpdateScheduleRequest) (*pb.Schedule, error) {
	return response(s.app.UpdateSchedule(ctx, bearer(ctx), r))
}

func (s *server) DeleteSchedule(ctx context.Context, r *pb.DeleteScheduleRequest) (*emptypb.Empty, error) {
	return response(s.app.DeleteSchedule(ctx, bearer(ctx), r))
}

func (s *server) ListAppointments(ctx context.Context, r *pb.ListAppointmentsRequest) (*pb.ListAppointmentsResponse, error) {
	return response(s.app.Registry.ListAppointments(ctx, bearer(ctx), r))
}

func (s *server) GetAppointment(ctx context.Context, r *pb.GetAppointmentRequest) (*pb.Appointment, error) {
	return response(s.app.Registry.GetAppointment(ctx, bearer(ctx), r))
}

func (s *server) CreateAppointment(ctx context.Context, r *pb.CreateAppointmentRequest) (*pb.Appointment, error) {
	return response(s.app.CreateAppointment(ctx, bearer(ctx), r))
}

func (s *server) ListEncounters(ctx context.Context, r *pb.ListEncountersRequest) (*pb.ListEncountersResponse, error) {
	return response(s.app.Clinical.ListEncounters(ctx, bearer(ctx), r))
}

func (s *server) GetEncounter(ctx context.Context, r *pb.GetEncounterRequest) (*pb.Encounter, error) {
	return response(s.app.Clinical.GetEncounter(ctx, bearer(ctx), r))
}

func (s *server) ListRecords(ctx context.Context, r *pb.ListRecordsRequest) (*pb.ListRecordsResponse, error) {
	return response(s.app.Clinical.ListRecords(ctx, bearer(ctx), r))
}

func (s *server) GetRecord(ctx context.Context, r *pb.GetRecordRequest) (*pb.Record, error) {
	return response(s.app.Clinical.GetRecord(ctx, bearer(ctx), r))
}

func (s *server) CreateRecord(ctx context.Context, r *pb.CreateRecordRequest) (*pb.Record, error) {
	return response(s.app.Clinical.CreateRecord(ctx, bearer(ctx), r))
}

func (s *server) ListPrescriptions(ctx context.Context, r *pb.ListPrescriptionsRequest) (*pb.ListPrescriptionsResponse, error) {
	return response(s.app.Clinical.ListPrescriptions(ctx, bearer(ctx), r))
}

func (s *server) GetPrescription(ctx context.Context, r *pb.GetPrescriptionRequest) (*pb.Prescription, error) {
	return response(s.app.Clinical.GetPrescription(ctx, bearer(ctx), r))
}

func (s *server) CreatePrescription(ctx context.Context, r *pb.CreatePrescriptionRequest) (*pb.Prescription, error) {
	return response(s.app.Clinical.CreatePrescription(ctx, bearer(ctx), r))
}

func (s *server) ListReferrals(ctx context.Context, r *pb.ListReferralsRequest) (*pb.ListReferralsResponse, error) {
	return response(s.app.Clinical.ListReferrals(ctx, bearer(ctx), r))
}

func (s *server) GetReferral(ctx context.Context, r *pb.GetReferralRequest) (*pb.Referral, error) {
	return response(s.app.Clinical.GetReferral(ctx, bearer(ctx), r))
}

func (s *server) CreateReferral(ctx context.Context, r *pb.CreateReferralRequest) (*pb.Referral, error) {
	return response(s.app.Clinical.CreateReferral(ctx, bearer(ctx), r))
}

func (s *server) ListResults(ctx context.Context, r *pb.ListResultsRequest) (*pb.ListResultsResponse, error) {
	return response(s.app.Clinical.ListResults(ctx, bearer(ctx), r))
}

func (s *server) GetResult(ctx context.Context, r *pb.GetResultRequest) (*pb.Result, error) {
	return response(s.app.Clinical.GetResult(ctx, bearer(ctx), r))
}

func (s *server) CreateResult(ctx context.Context, r *pb.CreateResultRequest) (*pb.Result, error) {
	return response(s.app.Clinical.CreateResult(ctx, bearer(ctx), r))
}

func (s *server) ListReviews(ctx context.Context, r *pb.ListReviewsRequest) (*pb.ListReviewsResponse, error) {
	return response(s.app.Clinical.ListReviews(ctx, bearer(ctx), r))
}

func (s *server) GetReview(ctx context.Context, r *pb.GetReviewRequest) (*pb.Review, error) {
	return response(s.app.Clinical.GetReview(ctx, bearer(ctx), r))
}

func (s *server) CreateReview(ctx context.Context, r *pb.CreateReviewRequest) (*pb.Review, error) {
	return response(s.app.Clinical.CreateReview(ctx, bearer(ctx), r))
}

func (s *server) ListMonthlyWorkloads(ctx context.Context, r *pb.ListMonthlyWorkloadsRequest) (*pb.ListMonthlyWorkloadsResponse, error) {
	return response(s.app.Analytics.ListMonthlyWorkloads(ctx, bearer(ctx), r))
}

func (s *server) ListTransferItems(ctx context.Context, r *pb.ListTransferItemsRequest) (*pb.ListTransferItemsResponse, error) {
	return response(s.app.Clinical.ListTransferItems(ctx, bearer(ctx), r))
}

func (s *server) RescheduleAppointment(ctx context.Context, r *pb.RescheduleAppointmentRequest) (*pb.Appointment, error) {
	return response(s.app.RescheduleAppointment(ctx, bearer(ctx), r))
}

func (s *server) CancelAppointment(ctx context.Context, r *pb.CancelAppointmentRequest) (*pb.Appointment, error) {
	return response(s.app.CancelAppointment(ctx, bearer(ctx), r))
}

func (s *server) StartAppointment(ctx context.Context, r *pb.StartAppointmentRequest) (*pb.Encounter, error) {
	return response(s.app.Clinical.StartAppointment(ctx, bearer(ctx), r))
}

func (s *server) CompleteEncounter(ctx context.Context, r *pb.CompleteEncounterRequest) (*pb.Encounter, error) {
	return response(s.app.Clinical.CompleteEncounter(ctx, bearer(ctx), r))
}

func (s *server) CancelReferral(ctx context.Context, r *pb.CancelReferralRequest) (*pb.Referral, error) {
	return response(s.app.Clinical.CancelReferral(ctx, bearer(ctx), r))
}

func (s *server) CancelPrescription(ctx context.Context, r *pb.CancelPrescriptionRequest) (*pb.Prescription, error) {
	return response(s.app.Clinical.CancelPrescription(ctx, bearer(ctx), r))
}

func (s *server) TransferEncounter(ctx context.Context, r *pb.TransferEncounterRequest) (*pb.TransferItem, error) {
	return response(s.app.Clinical.TransferEncounter(ctx, bearer(ctx), r))
}

func (s *server) TransferReferral(ctx context.Context, r *pb.TransferReferralRequest) (*pb.TransferItem, error) {
	return response(s.app.Clinical.TransferReferral(ctx, bearer(ctx), r))
}

func (s *server) DisableStaff(ctx context.Context, r *pb.DisableStaffRequest) (*pb.Staff, error) {
	return response(s.app.IAM.DisableStaff(ctx, bearer(ctx), r))
}

func (s *server) GetChart(ctx context.Context, r *pb.GetChartRequest) (*pb.Chart, error) {
	return response(s.app.Clinical.GetChart(ctx, bearer(ctx), r))
}

func (s *server) ListResultQueue(ctx context.Context, r *pb.ListResultQueueRequest) (*pb.ListResultQueueResponse, error) {
	return response(s.app.Clinical.ListResultQueue(ctx, bearer(ctx), r))
}

func (s *server) GetAnalyticsStatus(ctx context.Context, r *emptypb.Empty) (*pb.AnalyticsStatus, error) {
	return response(s.app.Analytics.GetAnalyticsStatus(ctx, bearer(ctx), r))
}

func (s *server) RefreshAnalytics(ctx context.Context, r *emptypb.Empty) (*pb.AnalyticsStatus, error) {
	return response(s.app.Analytics.RefreshAnalytics(ctx, bearer(ctx), r))
}
