package application

import (
	"context"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/clinical"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/iam"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/registry"
	"github.com/jackc/pgx/v5"
)

// Keep the verified principal, mutation and returned projection in one transaction.
// tx.Op.Actor is a staff FK and must not contain a portal account.
func (s *Service) withPortal(ctx context.Context, token, action string, profile *string, mode tx.Mode, fn func(pgx.Tx, registry.Recipient) error) error {
	var scope registry.Recipient
	runner := tx.Runner{
		Pool: s.pool, Action: action, Mode: mode, Classify: classify,
		Authenticate: func(ctx context.Context, op *tx.Op) error {
			account, patient, err := iam.PortalActor(ctx, op.DB, token, mode == tx.Command)
			scope = registry.Recipient{Account: account, Patient: patient, Medical: patient != ""}
			if err != nil || profile == nil {
				return err
			}
			return resolveProfile(ctx, op.DB, &scope, *profile, action, mode == tx.Command)
		},
		OnDenied: func(ctx context.Context, _, action string) error {
			_, err := s.pool.Exec(ctx, `INSERT INTO audit_entry(actor_account_id,action,entity_type,outcome,representation_id,recipient_id)
				VALUES(NULLIF($1,'')::uuid,$2,'access','DENIED',NULLIF($3,'')::uuid,NULLIF($4,'')::uuid)`,
				scope.Account, action, scope.Representation, scope.Patient)
			return err
		},
	}
	return runner.Run(ctx, func(op *tx.Op) error { return fn(op.DB, scope) })
}

type portalMutation[R any] func(context.Context, pgx.Tx, registry.Recipient, *R) (string, error)

func mutateVisit[R any](ctx context.Context, s *Service, token, action string, profile *string, r *R, command portalMutation[R]) (*pb.MyAppointment, error) {
	var result *pb.MyAppointment
	var refusal error
	err := s.withPortal(ctx, token, action, profile, tx.Command, func(db pgx.Tx, scope registry.Recipient) error {
		if s.BookingPaused && (action == "BookMyAppointment" || action == "BookProfileAppointment") {
			return state("Онлайн-запись временно недоступна. Позвоните в регистратуру")
		}
		id, err := command(ctx, db, scope, r)
		refusal = nil
		if _, ok := err.(registry.BookingRefusal); ok {
			refusal = err
			return nil
		}
		if err != nil {
			return err
		}
		page, err := registry.MyAppointments(ctx, db, scope, id, nil)
		if err != nil {
			return err
		}
		result = page.Items[0]
		return nil
	})
	if err != nil {
		return nil, err
	}
	s.calendarChanged(refusal)
	return result, refusal
}

func (s *Service) BookMyAppointment(ctx context.Context, token string, r *pb.BookMyAppointmentRequest) (*pb.MyAppointment, error) {
	return mutateVisit(ctx, s, token, "BookMyAppointment", nil, r, registry.BookMyAppointment)
}

func (s *Service) RescheduleMyAppointment(ctx context.Context, token string, r *pb.RescheduleMyAppointmentRequest) (*pb.MyAppointment, error) {
	return mutateVisit(ctx, s, token, "RescheduleMyAppointment", nil, r, registry.RescheduleMyAppointment)
}

func (s *Service) CancelMyAppointment(ctx context.Context, token string, r *pb.CancelAppointmentRequest) (*pb.MyAppointment, error) {
	return mutateVisit(ctx, s, token, "CancelMyAppointment", nil, r, registry.CancelMyAppointment)
}

func (s *Service) ListMyAppointments(ctx context.Context, token string, r *pb.ListMyAppointmentsRequest) (*pb.ListMyAppointmentsResponse, error) {
	return s.visitPage(ctx, token, nil, nil, r)
}

func (s *Service) GetMyAppointment(ctx context.Context, token string, r *pb.GetAppointmentRequest) (*pb.MyAppointment, error) {
	page, err := s.visitPage(ctx, token, nil, r, nil)
	if err != nil {
		return nil, err
	}
	return page.Items[0], nil
}

func (s *Service) visitPage(ctx context.Context, token string, profile *string, single *pb.GetAppointmentRequest, list *pb.ListMyAppointmentsRequest) (*pb.ListMyAppointmentsResponse, error) {
	action := "ListMyAppointments"
	if single != nil {
		action = "GetMyAppointment"
	}
	if profile != nil {
		action = strings.Replace(action, "My", "Profile", 1)
	}
	var page *pb.ListMyAppointmentsResponse
	err := s.withPortal(ctx, token, action, profile, tx.Snapshot, func(db pgx.Tx, scope registry.Recipient) error {
		var uid string
		var err error
		if single != nil {
			uid, err = registry.VisitID(single.Name)
			if err != nil {
				return err
			}
		}
		page, err = registry.MyAppointments(ctx, db, scope, uid, list)
		if err != nil || len(page.Items) == 0 {
			return err
		}
		ids := make([]string, len(page.Items))
		visits := make(map[string]*pb.MyAppointment, len(page.Items))
		for i, a := range page.Items {
			ids[i] = strings.TrimPrefix(a.Name, "appointments/")
			visits[ids[i]] = a
		}
		if !scope.MedicalOnly {
			if err := registry.VisitEvents(ctx, db, scope.Account, ids, visits); err != nil {
				return err
			}
		}
		if scope.Medical {
			materials, err := clinical.VisitMaterials(ctx, db, scope.Account, scope.Patient, scope.Representation, ids)
			if err != nil {
				return err
			}
			for id, summary := range materials {
				visit := visits[id]
				visit.Summary = summary
				visit.UpdatedAt = latestPublication(visit.UpdatedAt, summary)
			}
		}
		_, err = db.Exec(ctx, `INSERT INTO audit_entry(actor_account_id,action,entity_type,entity_id,outcome,representation_id,recipient_id)
			VALUES($1,$2,'appointment',NULLIF($3,'')::uuid,'SUCCESS',NULLIF($4,'')::uuid,NULLIF($5,'')::uuid)`,
			scope.Account, action, uid, scope.Representation, scope.Patient)
		return err
	})
	if err != nil {
		return nil, err
	}
	return page, nil
}

func latestPublication(event string, summary *pb.VisitSummary) string {
	latest, _ := time.Parse(time.RFC3339Nano, event)
	include := func(value string) {
		if t, err := time.Parse(time.RFC3339Nano, value); err == nil && t.After(latest) {
			latest, event = t, value
		}
	}
	include(summary.PublishedAt)
	for _, study := range summary.Studies {
		include(study.ChangedAt)
		include(study.PublishedAt)
	}
	return event
}
