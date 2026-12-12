package clinical

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/tx"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func (s *Service) PrescribeCourse(ctx context.Context, token string, r *pb.PrescribeCourseRequest) (*pb.Course, error) {
	return run(ctx, s, token, "PrescribeCourse", tx.Command, r, (*operation).prescribeCourse)
}

func (s *Service) ListCourses(ctx context.Context, token string, r *pb.ListCoursesRequest) (*pb.ListCoursesResponse, error) {
	return run(ctx, s, token, "ListCourses", tx.Query, r, (*operation).listCourses)
}

func (s *Service) StopCourse(ctx context.Context, token string, r *pb.StopCourseRequest) (*pb.Course, error) {
	return run(ctx, s, token, "StopCourse", tx.Command, r, (*operation).stopCourse)
}

func (s *Service) ReopenStep(ctx context.Context, token string, r *pb.ReopenStepRequest) (*pb.Course, error) {
	return run(ctx, s, token, "ReopenStep", tx.Command, r, (*operation).reopenStep)
}

func (s *Service) RecordPerformance(ctx context.Context, token string, r *pb.RecordPerformanceRequest) (*pb.Performance, error) {
	return run(ctx, s, token, "RecordPerformance", tx.Command, r, (*operation).recordPerformance)
}

func (s *Service) CorrectPerformance(ctx context.Context, token string, r *pb.CorrectPerformanceRequest) (*pb.Performance, error) {
	return run(ctx, s, token, "CorrectPerformance", tx.Command, r, (*operation).correctPerformance)
}

func (s *Service) GetPerformance(ctx context.Context, token string, r *pb.GetPerformanceRequest) (*pb.Performance, error) {
	return run(ctx, s, token, "GetPerformance", tx.Query, r, (*operation).getPerformance)
}

type courseRequest interface {
	proto.Message
	GetRequestId() string
}

// Call only after locking and authorizing the current responsible doctor. State
// transitions and etag checks belong inside apply, never before receipt lookup.
func courseCommand[M proto.Message](ctx context.Context, u *operation, r courseRequest, kind string, out M, apply func() (string, error)) (M, error) {
	var zero M
	key := r.GetRequestId()
	if !validUUID(key) {
		return zero, invalid("Требуется request_id UUID")
	}
	body, err := (proto.MarshalOptions{Deterministic: true}).Marshal(r)
	if err != nil {
		return zero, err
	}
	digest := commandDigest(u.method, string(body))
	replay, raw, err := u.begin(ctx, u.method, key, kind, digest)
	if err != nil {
		return zero, err
	}
	if replay {
		return out, protojson.Unmarshal(raw, out)
	}
	uid, err := apply()
	if err != nil {
		return zero, err
	}
	if err = audit(ctx, u, kind, uid, "", "", ""); err != nil {
		return zero, err
	}
	if err = u.finish(ctx, u.method, key, kind, uid, digest, out); err != nil {
		return zero, err
	}
	return out, nil
}
