package transport

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/textproto"
	"strconv"
	"strings"
	"time"

	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/health"
	"github.com/grpc-ecosystem/grpc-gateway/v2/runtime"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc/status"
)

func newRequestID() string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err == nil {
		return hex.EncodeToString(b[:])
	}
	return strconv.FormatInt(time.Now().UnixNano(), 36)
}

func NewGateway() *runtime.ServeMux {
	return runtime.NewServeMux(runtime.WithErrorHandler(gatewayError), runtime.WithIncomingHeaderMatcher(loginIPHeader))
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	return w.ResponseWriter.Write(b)
}

func (w *statusWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (w *statusWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func withRequestID(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("X-Request-Id")
		if id == "" {
			id = newRequestID()
		}
		w.Header().Set("X-Request-Id", id)
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		if r.URL.Path == "/v1/healthz" || r.URL.Path == "/v1/readyz" {
			return
		}
		log.Info("http",
			"request_id", id,
			"client_ip", clientIP(r.Context()),
			"method", r.Method,
			"path", r.URL.Path,
			"status", sw.status,
			"duration_ms", time.Since(start).Milliseconds(),
		)
	})
}

type clientIPKey struct{}

func clientIP(ctx context.Context) string {
	ip, _ := ctx.Value(clientIPKey{}).(string)
	return ip
}

func withClientIP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := strings.TrimSpace(r.Header.Get("X-Real-IP"))
		if ip == "" {
			if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
				ip = host
			} else {
				ip = r.RemoteAddr
			}
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), clientIPKey{}, ip)))
	})
}

func ready(ctx context.Context, pool *pgxpool.Pool) error {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	return pool.Ping(ctx)
}

func gatewayError(ctx context.Context, sm *runtime.ServeMux, marshaler runtime.Marshaler, w http.ResponseWriter, r *http.Request, err error) {
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusRequestEntityTooLarge)
		_, _ = w.Write([]byte(`{"code":8,"message":"request body too large"}`))
		return
	}

	for _, detail := range status.Convert(err).Details() {
		info, ok := detail.(*errdetails.RetryInfo)
		if !ok || info.RetryDelay == nil {
			continue
		}
		if d := info.RetryDelay.AsDuration(); d > 0 {
			w.Header().Set("Retry-After", strconv.FormatInt(int64((d+time.Second-1)/time.Second), 10))
		}
	}

	runtime.DefaultHTTPErrorHandler(ctx, sm, marshaler, w, r, err)
}

func loginIPHeader(key string) (string, bool) {
	switch textproto.CanonicalMIMEHeaderKey(key) {
	case "X-Real-Ip":
		return "x-real-ip", true
	case "X-Forwarded-For":
		return "x-forwarded-for", true
	}
	return runtime.DefaultHeaderMatcher(key)
}

type dbStatus struct {
	pool *pgxpool.Pool
}

func (d dbStatus) Ping(ctx context.Context) error { return ready(ctx, d.pool) }

func (d dbStatus) Stats() (total, acquired, idle int32) {
	stat := d.pool.Stat()
	return stat.TotalConns(), stat.AcquiredConns(), stat.IdleConns()
}

func (d dbStatus) SchemaVersion(ctx context.Context) (int, error) {
	var applied int
	err := d.pool.QueryRow(ctx, `SELECT applied FROM schema_version`).Scan(&applied)
	return applied, err
}

func (d dbStatus) MartAgeSeconds(ctx context.Context) (int64, error) {
	var age int64
	err := d.pool.QueryRow(ctx, `SELECT extract(epoch FROM clock_timestamp()-refreshed_at)::bigint FROM bi_publish.snapshot_status`).Scan(&age)
	return age, err
}

func Handler(pool *pgxpool.Pool, gateway http.Handler, log *slog.Logger) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	})
	mux.HandleFunc("/v1/readyz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if err := ready(r.Context(), pool); err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"status":"unavailable"}`))
			return
		}
		_, _ = w.Write([]byte(`{"status":"ready"}`))
	})
	mux.Handle("/v1/status", health.Handler{Pool: dbStatus{pool}, Marts: dbStatus{pool}, Schema: dbStatus{pool}})
	mux.Handle("/", gateway)
	return withClientIP(withRequestID(log, withLimits(mux)))
}
