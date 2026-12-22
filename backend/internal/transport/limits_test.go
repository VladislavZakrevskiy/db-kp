package transport

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type writeDeadlineRecorder struct {
	header   http.Header
	deadline time.Time
}

func (r *writeDeadlineRecorder) Header() http.Header         { return r.header }
func (r *writeDeadlineRecorder) Write(p []byte) (int, error) { return len(p), nil }
func (r *writeDeadlineRecorder) WriteHeader(int)             {}

func (r *writeDeadlineRecorder) SetWriteDeadline(deadline time.Time) error {
	r.deadline = deadline
	return nil
}

func TestWithLimits(t *testing.T) {
	tests := []struct {
		name    string
		path    string
		budget  time.Duration
		wrapped bool
	}{
		{"refresh gets the long budget", "/v1/appointments:refresh", refreshDeadline + 5*time.Second, false},
		{"regular request", "/v1/appointments", requestDeadline + 5*time.Second, false},
		{"deadline passes the logging wrapper", "/v1/appointments:refresh", refreshDeadline + 5*time.Second, true},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rec := &writeDeadlineRecorder{header: http.Header{}}
			var readErr error
			next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_, readErr = io.ReadAll(r.Body)
			})

			var w http.ResponseWriter = rec
			if tc.wrapped {
				w = &statusWriter{ResponseWriter: rec}
			}
			body := strings.Repeat("x", maxRequestBody+1)
			withLimits(next).ServeHTTP(w, httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(body)))

			if rec.deadline.IsZero() {
				t.Fatal("write deadline was not set")
			}
			if remaining := time.Until(rec.deadline); remaining < tc.budget-time.Second || remaining > tc.budget+time.Second {
				t.Fatalf("write deadline in %v, want about %v", remaining, tc.budget)
			}
			var maxErr *http.MaxBytesError
			if !errors.As(readErr, &maxErr) {
				t.Fatalf("body read error = %v, want *http.MaxBytesError", readErr)
			}
		})
	}
}
