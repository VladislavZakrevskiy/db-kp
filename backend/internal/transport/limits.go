package transport

import (
	"context"
	"net/http"
	"strings"
	"time"
)

const (
	requestDeadline = 15 * time.Second
	refreshDeadline = 120 * time.Second
	maxRequestBody  = 1 << 20
)

func withLimits(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/public/availability" {
			w.Header().Set("Cache-Control", "no-store")
		}
		timeout := requestDeadline
		if strings.HasSuffix(r.URL.Path, ":refresh") {
			timeout = refreshDeadline
		}

		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(timeout + 5*time.Second))
		ctx, cancel := context.WithTimeout(r.Context(), timeout)
		defer cancel()

		if r.Body != nil {
			r.Body = http.MaxBytesReader(w, r.Body, maxRequestBody)
		}
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
