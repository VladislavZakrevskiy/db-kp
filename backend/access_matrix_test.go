package main

import (
	"context"
	"errors"
	"net"
	"os"
	"strings"
	"testing"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/test/bufconn"
)

type chain struct {
	patient, encounter, record, prescription, referral, result, review string
}

func TestAccessMatrix(t *testing.T) {
	ownerURL := os.Getenv("TEST_DATABASE_URL")
	if ownerURL == "" {
		t.Skip("set TEST_DATABASE_URL to an initialized test database")
	}
	ctx := t.Context()
	owner := must(pgxpool.New(ctx, ownerURL))
	t.Cleanup(func() { owner.Close() })
	runtimeURL := os.Getenv("DATABASE_URL")
	if runtimeURL == "" {
		runtimeURL = ownerURL
	}
	pool := must(pgxpool.New(ctx, runtimeURL))
	defer pool.Close()
	s := &server{app: application.New(pool, []byte(uuid.NewString()))}
	srv := grpc.NewServer()
	pb.RegisterMISServer(srv, s)
	listener := bufconn.Listen(1 << 20)
	go func() { _ = srv.Serve(listener) }()
	defer srv.Stop()
	cc := must(grpc.NewClient("passthrough:///matrix",
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return listener.Dial() })))
	defer func() {
		if err := cc.Close(); err != nil {
			t.Error("gRPC test connection close failed")
		}
	}()
	api := pb.NewMISClient(cc)

	password := uuid.NewString()
	suffix := uuid.NewString()
	logins := struct{ reg, adm, author, responsible, stranger string }{
		"reg" + suffix, "adm" + suffix, "auth" + suffix, "resp" + suffix, "str" + suffix,
	}
	ours := `(SELECT id FROM staff WHERE right(login,36)=$1)`
	t.Cleanup(func() {
		bg := context.Background()
		tx := must(owner.Begin(bg))
		defer func() {
			if err := tx.Rollback(bg); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
				t.Errorf("fixture rollback: %v", err)
			}
		}()
		stmts := []string{
			`DELETE FROM result_review WHERE doctor_id IN ` + ours + ` OR result_id IN (SELECT id FROM result_version WHERE author_id IN ` + ours + `)`,
			`DELETE FROM result_version WHERE author_id IN ` + ours + ` OR referral_id IN (SELECT id FROM referral WHERE author_id IN ` + ours + ` OR responsible_doctor_id IN ` + ours + `)`,
			`DELETE FROM referral WHERE author_id IN ` + ours + ` OR responsible_doctor_id IN ` + ours,
			`DELETE FROM prescription WHERE author_id IN ` + ours,
			`DELETE FROM record_version WHERE author_id IN ` + ours,
			`DELETE FROM encounter WHERE responsible_doctor_id IN ` + ours + ` OR appointment_id IN (SELECT id FROM appointment WHERE created_by IN ` + ours + `)`,
			`DELETE FROM appointment_command WHERE actor_id IN ` + ours + ` OR appointment_id IN (SELECT id FROM appointment WHERE created_by IN ` + ours + `)`,
			`DELETE FROM appointment WHERE created_by IN ` + ours,
			`DELETE FROM schedule WHERE doctor_id IN ` + ours,
			`DELETE FROM patient WHERE identity_ref LIKE $1 || '%'`,
			`DELETE FROM audit_entry WHERE actor_id IN ` + ours,
			`DELETE FROM staff WHERE right(login,36)=$1`,
		}
		for _, q := range stmts {
			if _, e := tx.Exec(bg, q, suffix); e != nil {
				t.Errorf("fixture cleanup: %v", e)
				return
			}
		}
		if e := tx.Commit(bg); e != nil {
			t.Errorf("fixture cleanup commit: %v", e)
		}
	})

	for _, row := range []struct{ login, role, specialty string }{
		{logins.reg, "registrar", ""},
		{logins.adm, "admin", ""},
		{logins.author, "doctor", "Терапия"},
		{logins.responsible, "doctor", "Терапия"},
		{logins.stranger, "doctor", "Терапия"},
	} {
		if _, e := owner.Exec(ctx, `INSERT INTO staff(full_name,login,password_hash,specialty,role) VALUES($4,$1,crypt($2,gen_salt('bf',4)),nullif($5,''),$3)`,
			row.login, password, row.role, row.login, row.specialty); e != nil {
			t.Fatal(e)
		}
	}
	login := func(user string) (context.Context, *pb.Staff) {
		r := must(api.Login(ctx, &pb.LoginRequest{Login: user, Password: password}))
		return metadata.AppendToOutgoingContext(ctx, "authorization", "Bearer "+r.Token), r.Staff
	}
	reg, _ := login(logins.reg)
	adm, _ := login(logins.adm)
	authorCtx, authorStaff := login(logins.author)
	responsibleCtx, responsibleStaff := login(logins.responsible)
	strangerCtx, strangerStaff := login(logins.stranger)

	stamp := func(v time.Time) string { return v.UTC().Format(time.RFC3339Nano) }
	now := time.Now().UTC().Truncate(time.Second)
	schedule := map[string]string{}
	for _, doctor := range []*pb.Staff{authorStaff, responsibleStaff, strangerStaff} {
		shift := must(api.CreateSchedule(reg, &pb.CreateScheduleRequest{Resource: &pb.Schedule{
			Doctor: doctor.Name, StartsAt: stamp(now.Add(-12 * time.Hour)), EndsAt: stamp(now.Add(12 * time.Hour)),
		}}))
		schedule[doctor.Name] = shift.Name
	}

	newChain := func(t *testing.T, tag string, doctorCtx context.Context, doctor *pb.Staff, transferCtx context.Context, transferTo *pb.Staff, slot time.Time) chain {
		t.Helper()
		var c chain
		var appointment string
		if e := owner.QueryRow(ctx, `INSERT INTO patient(full_name,birth_date,identity_ref) VALUES($1,'1990-01-01',$2) RETURNING 'patients/'||id`,
			"Пациент "+tag, tag).Scan(&c.patient); e != nil {
			t.Fatal(e)
		}
		if e := owner.QueryRow(ctx, `INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
			VALUES($1,$2,$3,$4,$5,'IN_PROGRESS',(SELECT id FROM staff WHERE login=$6),gen_random_uuid(),'fixture') RETURNING 'appointments/'||id`,
			strings.TrimPrefix(c.patient, "patients/"), strings.TrimPrefix(doctor.Name, "staff/"),
			strings.TrimPrefix(schedule[doctor.Name], "schedules/"), slot, slot.Add(20*time.Minute), logins.reg).Scan(&appointment); e != nil {
			t.Fatal(e)
		}
		if e := owner.QueryRow(ctx, `INSERT INTO encounter(appointment_id,responsible_doctor_id) VALUES($1,$2) RETURNING 'encounters/'||id`,
			strings.TrimPrefix(appointment, "appointments/"), strings.TrimPrefix(doctor.Name, "staff/")).Scan(&c.encounter); e != nil {
			t.Fatal(e)
		}
		c.record = must(api.CreateRecord(doctorCtx, &pb.CreateRecordRequest{
			Resource: &pb.Record{Encounter: c.encounter, Diagnosis: "Учебный диагноз"}, Etag: "0",
		})).Name
		c.prescription = must(api.CreatePrescription(doctorCtx, &pb.CreatePrescriptionRequest{
			Resource: &pb.Prescription{Encounter: c.encounter, Text: "Учебная терапия"},
		})).Name
		c.referral = must(api.CreateReferral(doctorCtx, &pb.CreateReferralRequest{
			Resource: &pb.Referral{Encounter: c.encounter, Study: "Учебное исследование"},
		})).Name
		filingCtx := doctorCtx
		if transferTo != nil {
			must(api.TransferEncounter(adm, &pb.TransferEncounterRequest{
				Name: c.encounter, Etag: "1", OldDoctor: doctor.Name, NewDoctor: transferTo.Name, Reason: "Матрица доступа",
			}))
			filingCtx = transferCtx
		}
		c.result = must(api.CreateResult(filingCtx, &pb.CreateResultRequest{
			Resource: &pb.Result{Referral: c.referral, Source: "Учебный бланк", ResultText: "A", PerformedAt: stamp(slot)},
			Etag:     "0",
		})).Name
		c.review = must(api.CreateReview(filingCtx, &pb.CreateReviewRequest{
			Resource: &pb.Review{Result: c.result, Conclusion: "A"}, Etag: "0",
		})).Name
		return c
	}

	type kind struct {
		name string
		list func(context.Context, chain) (int, int32, error)
		get  func(context.Context, chain) error
	}
	kinds := []kind{
		{"encounter",
			func(c context.Context, f chain) (int, int32, error) {
				r, e := api.ListEncounters(c, &pb.ListEncountersRequest{Patient: f.patient, PageSize: 10})
				if e != nil {
					return 0, 0, e
				}
				return len(r.Items), r.TotalCount, nil
			},
			func(c context.Context, f chain) error {
				_, e := api.GetEncounter(c, &pb.GetEncounterRequest{Name: f.encounter})
				return e
			}},
		{"record",
			func(c context.Context, f chain) (int, int32, error) {
				r, e := api.ListRecords(c, &pb.ListRecordsRequest{Encounter: f.encounter, PageSize: 10})
				if e != nil {
					return 0, 0, e
				}
				return len(r.Items), r.TotalCount, nil
			},
			func(c context.Context, f chain) error {
				_, e := api.GetRecord(c, &pb.GetRecordRequest{Name: f.record})
				return e
			}},
		{"prescription",
			func(c context.Context, f chain) (int, int32, error) {
				r, e := api.ListPrescriptions(c, &pb.ListPrescriptionsRequest{Encounter: f.encounter, PageSize: 10})
				if e != nil {
					return 0, 0, e
				}
				return len(r.Items), r.TotalCount, nil
			},
			func(c context.Context, f chain) error {
				_, e := api.GetPrescription(c, &pb.GetPrescriptionRequest{Name: f.prescription})
				return e
			}},
		{"referral",
			func(c context.Context, f chain) (int, int32, error) {
				r, e := api.ListReferrals(c, &pb.ListReferralsRequest{Encounter: f.encounter, PageSize: 10})
				if e != nil {
					return 0, 0, e
				}
				return len(r.Items), r.TotalCount, nil
			},
			func(c context.Context, f chain) error {
				_, e := api.GetReferral(c, &pb.GetReferralRequest{Name: f.referral})
				return e
			}},
		{"result",
			func(c context.Context, f chain) (int, int32, error) {
				r, e := api.ListResults(c, &pb.ListResultsRequest{Referral: f.referral, PageSize: 10})
				if e != nil {
					return 0, 0, e
				}
				return len(r.Items), r.TotalCount, nil
			},
			func(c context.Context, f chain) error {
				_, e := api.GetResult(c, &pb.GetResultRequest{Name: f.result})
				return e
			}},
		{"review",
			func(c context.Context, f chain) (int, int32, error) {
				r, e := api.ListReviews(c, &pb.ListReviewsRequest{Result: f.result, PageSize: 10})
				if e != nil {
					return 0, 0, e
				}
				return len(r.Items), r.TotalCount, nil
			},
			func(c context.Context, f chain) error {
				_, e := api.GetReview(c, &pb.GetReviewRequest{Name: f.review})
				return e
			}},
	}

	for i, k := range kinds {
		t.Run(k.name, func(t *testing.T) {
			slot := now.Add(-time.Duration(i+1) * time.Hour)
			authorChain := newChain(t, suffix+"-"+k.name+"-author", authorCtx, authorStaff, nil, nil, slot)
			responsibleChain := newChain(t, suffix+"-"+k.name+"-responsible", authorCtx, authorStaff, responsibleCtx, responsibleStaff, slot.Add(-21*time.Minute))
			strangerChain := newChain(t, suffix+"-"+k.name+"-stranger", strangerCtx, strangerStaff, nil, nil, slot.Add(-42*time.Minute))
			roles := []struct {
				name     string
				ctx      context.Context
				clinical bool
				own      func(author, responsible, stranger chain) chain
				other    func(author, responsible, stranger chain) chain
			}{
				{"registrar", reg, false, func(author, _, _ chain) chain { return author }, func(_, _, stranger chain) chain { return stranger }},
				{"admin", adm, false, func(author, _, _ chain) chain { return author }, func(_, _, stranger chain) chain { return stranger }},
				{"author", authorCtx, true, func(author, _, _ chain) chain { return author }, func(_, _, stranger chain) chain { return stranger }},
				{"responsible", responsibleCtx, true, func(_, responsible, _ chain) chain { return responsible }, func(author, _, _ chain) chain { return author }},
				{"stranger", strangerCtx, true, func(_, _, stranger chain) chain { return stranger }, func(author, _, _ chain) chain { return author }},
			}
			for _, role := range roles {
				for _, side := range []struct {
					name string
					c    chain
					own  bool
				}{
					{"own", role.own(authorChain, responsibleChain, strangerChain), true},
					{"other", role.other(authorChain, responsibleChain, strangerChain), false},
				} {
					wantList, wantGet, wantItems := codes.OK, codes.OK, 0
					if !role.clinical {
						wantList, wantGet = codes.PermissionDenied, codes.PermissionDenied
					} else if side.own {
						wantItems, wantGet = 1, codes.OK
					} else {
						wantGet = codes.PermissionDenied
					}
					t.Run(role.name+"/"+side.name+"/List", func(t *testing.T) {
						items, total, e := k.list(role.ctx, side.c)
						expectCode(t, e, wantList)
						if wantList == codes.OK && (items != wantItems || int(total) != wantItems) {
							t.Fatalf("items=%d total=%d, want %d", items, total, wantItems)
						}
					})
					t.Run(role.name+"/"+side.name+"/Get", func(t *testing.T) {
						expectCode(t, k.get(role.ctx, side.c), wantGet)
					})
				}
			}
		})
	}

	t.Run("staff", func(t *testing.T) {
		var want int32
		if e := owner.QueryRow(ctx, `SELECT count(*) FROM staff WHERE role='doctor' AND active`).Scan(&want); e != nil {
			t.Fatal(e)
		}
		for _, role := range []struct {
			name  string
			ctx   context.Context
			login bool
		}{
			{"registrar", reg, false},
			{"admin", adm, true},
			{"author", authorCtx, false},
			{"responsible", responsibleCtx, false},
			{"stranger", strangerCtx, false},
		} {
			t.Run(role.name+"/ListStaff", func(t *testing.T) {
				r, e := api.ListStaff(role.ctx, &pb.ListStaffRequest{Role: "doctor", ActiveOnly: true, PageSize: 100})
				expectCode(t, e, codes.OK)
				if e != nil {
					return
				}
				if int32(len(r.Items)) != want || r.TotalCount != want {
					t.Fatalf("items=%d total=%d, want %d", len(r.Items), r.TotalCount, want)
				}
				for _, item := range r.Items {
					if item.Role != "doctor" || !item.Active {
						t.Fatalf("directory leaked %q (%s, active=%t)", item.Name, item.Role, item.Active)
					}
					if (item.Login != "") != role.login {
						t.Fatalf("login projection for %s: %q", role.name, item.Login)
					}
				}
			})
			t.Run(role.name+"/GetStaff", func(t *testing.T) {
				got, e := api.GetStaff(role.ctx, &pb.GetStaffRequest{Name: authorStaff.Name})
				expectCode(t, e, codes.OK)
				if e != nil {
					return
				}
				if got.Name != authorStaff.Name || got.FullName != authorStaff.FullName {
					t.Fatalf("got %s/%s, want %s/%s", got.Name, got.FullName, authorStaff.Name, authorStaff.FullName)
				}
				if (got.Login != "") != role.login {
					t.Fatalf("login projection for %s: %q", role.name, got.Login)
				}
			})
		}
	})

	for _, role := range []struct {
		name string
		ctx  context.Context
		deny bool
	}{
		{"registrar", reg, false},
		{"author", authorCtx, true},
		{"admin", adm, true},
		{"stranger", strangerCtx, true},
	} {
		t.Run("patient/"+role.name, func(t *testing.T) {
			tag := suffix + "-update-" + role.name
			p := must(api.CreatePatient(reg, &pb.CreatePatientRequest{Resource: &pb.Patient{
				FullName: "Матрица " + tag, BirthDate: "1990-01-01", IdentityRef: tag,
			}})).Patient
			_, e := api.UpdatePatient(role.ctx, &pb.UpdatePatientRequest{Resource: &pb.Patient{
				Name: p.Name, FullName: "Матрица обновлена " + tag, BirthDate: "1990-01-01", IdentityRef: tag, Etag: p.Etag,
			}})
			if role.deny {
				expectCode(t, e, codes.PermissionDenied)
			} else {
				expectCode(t, e, codes.OK)
			}
		})
	}
}
