package transport

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/faults"
	"github.com/grpc-ecosystem/grpc-gateway/v2/runtime"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestErrorResponse(t *testing.T) {
	type row struct {
		kind  faults.Kind
		code  codes.Code
		http  int
		retry string
	}
	want := []row{
		{faults.KindInvalid, codes.InvalidArgument, http.StatusBadRequest, ""},
		{faults.KindPrecondition, codes.FailedPrecondition, http.StatusBadRequest, ""},
		{faults.KindForbidden, codes.PermissionDenied, http.StatusForbidden, ""},
		{faults.KindUnauthenticated, codes.Unauthenticated, http.StatusUnauthorized, ""},
		{faults.KindConflict, codes.Aborted, http.StatusConflict, ""},
		{faults.KindMissing, codes.NotFound, http.StatusNotFound, ""},
		{faults.KindDuplicate, codes.AlreadyExists, http.StatusConflict, ""},
		{faults.KindInternal, codes.Internal, http.StatusInternalServerError, ""},
		{faults.KindUnavailable, codes.Unavailable, http.StatusServiceUnavailable, ""},
		{faults.KindCanceled, codes.Canceled, 499, ""},
		{faults.KindDeadline, codes.DeadlineExceeded, http.StatusGatewayTimeout, ""},
		{faults.KindExhausted, codes.ResourceExhausted, http.StatusTooManyRequests, "3"},
		{faults.KindTransient, codes.Unavailable, http.StatusServiceUnavailable, "3"},
	}
	for _, tc := range want {
		t.Run("kind_"+strconv.Itoa(int(tc.kind)), func(t *testing.T) {
			fault := &faults.Fault{Kind: tc.kind, Message: "сообщение класса"}
			if tc.retry != "" {
				fault.RetryAfter = 2500 * time.Millisecond
			}
			_, err := response[int](nil, fault)
			if got := status.Code(err); got != tc.code {
				t.Fatalf("gRPC code %s, want %s", got, tc.code)
			}
			if got := status.Convert(err).Message(); got != "сообщение класса" {
				t.Fatalf("message %q kept no domain text", got)
			}
			rec := httptest.NewRecorder()
			gatewayError(t.Context(), runtime.NewServeMux(), &runtime.JSONPb{}, rec, httptest.NewRequest(http.MethodGet, "/", nil), err)
			if rec.Code != tc.http {
				t.Fatalf("HTTP status %d, want %d (%s)", rec.Code, tc.http, rec.Body.String())
			}
			if got := rec.Header().Get("Retry-After"); got != tc.retry {
				t.Fatalf("Retry-After %q, want %q", got, tc.retry)
			}
			var body struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			}
			if e := json.Unmarshal(rec.Body.Bytes(), &body); e != nil {
				t.Fatalf("error body: %v (%s)", e, rec.Body.String())
			}
			if body.Code != int(tc.code) || body.Message != "сообщение класса" {
				t.Fatalf("error body %+v", body)
			}
		})
	}
}
