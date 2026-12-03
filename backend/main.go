package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/textproto"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/application"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/config"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/platform/health"
	"github.com/grpc-ecosystem/grpc-gateway/v2/runtime"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
)

type server struct {
	pb.UnimplementedMISServer
	app *application.Service
}

type requestIDKey struct{}

func newRequestID() string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err == nil {
		return hex.EncodeToString(b[:])
	}
	return strconv.FormatInt(time.Now().UnixNano(), 36)
}

func logger() *slog.Logger {
	level := slog.LevelInfo
	if v := os.Getenv("LOG_LEVEL"); v != "" {
		if parsed, err := strconv.ParseInt(v, 10, 32); err == nil {
			level = slog.Level(parsed)
		}
	}
	return slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: level}))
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
		next.ServeHTTP(sw, r.WithContext(context.WithValue(r.Context(), requestIDKey{}, id)))
		if r.URL.Path == "/v1/healthz" || r.URL.Path == "/v1/readyz" {
			return
		}
		log.Info("http",
			"request_id", id,
			"client_ip", ClientIP(r.Context()),
			"method", r.Method,
			"path", r.URL.Path,
			"status", sw.status,
			"duration_ms", time.Since(start).Milliseconds(),
		)
	})
}

const (
	requestDeadline = 15 * time.Second
	refreshDeadline = 120 * time.Second
	maxRequestBody  = 1 << 20
)

type clientIPKey struct{}

func ClientIP(ctx context.Context) string {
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

func withLimits(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		timeout := requestDeadline
		if strings.HasSuffix(r.URL.Path, ":refresh") {
			timeout = refreshDeadline
		}

		if rc := http.NewResponseController(w); rc != nil {
			_ = rc.SetWriteDeadline(time.Now().Add(timeout + 5*time.Second))
		}
		ctx, cancel := context.WithTimeout(r.Context(), timeout)
		defer cancel()

		if r.Body != nil {
			r.Body = http.MaxBytesReader(w, r.Body, maxRequestBody)
		}
		next.ServeHTTP(w, r.WithContext(ctx))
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

func publicMux(pool *pgxpool.Pool, gateway http.Handler) http.Handler {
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
	return mux
}

func pool(ctx context.Context, cfg config.Config) (*pgxpool.Pool, error) {
	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		return nil, errors.New("invalid database configuration")
	}
	poolCfg.ConnConfig.RuntimeParams["application_name"] = "mis"
	poolCfg.ConnConfig.RuntimeParams["statement_timeout"] = strconv.FormatInt(cfg.StatementTimeout.Milliseconds(), 10)
	poolCfg.ConnConfig.RuntimeParams["lock_timeout"] = strconv.FormatInt(cfg.LockTimeout.Milliseconds(), 10)
	poolCfg.MaxConns = cfg.PoolMax
	poolCfg.MaxConnLifetime = 30 * time.Minute
	poolCfg.MaxConnIdleTime = 5 * time.Minute
	poolCfg.HealthCheckPeriod = 30 * time.Second

	p, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		return nil, err
	}

	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := p.Ping(pingCtx); err != nil {
		p.Close()
		return nil, fmt.Errorf("database is not ready: %w", err)
	}
	return p, nil
}

func listen(addr string) (net.Listener, error) {
	if addr == "" {
		addr = "127.0.0.1:9090"
	}
	return net.Listen("tcp", addr)
}

func run(ctx context.Context, log *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	p, err := pool(ctx, cfg)
	if err != nil {
		return err
	}
	defer p.Close()

	s := &server{app: application.New(p, []byte(cfg.TokenSecret))}
	lis, err := listen(cfg.GRPCAddr)
	if err != nil {
		return err
	}
	g := grpc.NewServer()
	pb.RegisterMISServer(g, s)
	defer g.Stop()

	conn, err := grpc.NewClient(lis.Addr().String(), grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return err
	}
	defer func() {
		if err := conn.Close(); err != nil {
			log.Warn("grpc gateway connection close failed", "error", err)
		}
	}()

	gw := runtime.NewServeMux(runtime.WithErrorHandler(gatewayError), runtime.WithIncomingHeaderMatcher(loginIPHeader))
	if err := pb.RegisterMISHandler(ctx, gw, conn); err != nil {
		return err
	}
	handler := withClientIP(withRequestID(log, withLimits(publicMux(p, gw))))
	h := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	errs := make(chan error, 2)
	go func() {
		if err := g.Serve(lis); err != nil && !errors.Is(err, grpc.ErrServerStopped) {
			errs <- err
		}
	}()
	go func() {
		if err := h.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errs <- err
		}
	}()
	log.Info("started", "http", h.Addr, "grpc", lis.Addr().String())

	select {
	case err := <-errs:
		return err
	case <-ctx.Done():
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := h.Shutdown(shutdownCtx); err != nil {
		log.Warn("http shutdown failed", "error", err)
	}

	done := make(chan struct{})
	go func() {
		g.GracefulStop()
		close(done)
	}()
	select {
	case <-done:
	case <-shutdownCtx.Done():
		g.Stop()
	}
	log.Info("stopped")
	return nil
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func healthcheck(path string) error {
	_, port, err := net.SplitHostPort(envOr("HTTP_ADDR", ":8080"))
	if err != nil {
		return errors.New("invalid HTTP_ADDR")
	}
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + port + path)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("health status %d", resp.StatusCode)
	}
	return nil
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		flags := flag.NewFlagSet("healthcheck", flag.ContinueOnError)
		readyz := flags.Bool("ready", false, "check /v1/readyz instead of /v1/healthz")
		if err := flags.Parse(os.Args[2:]); err != nil {
			os.Exit(2)
		}
		path := "/v1/healthz"
		if *readyz {
			path = "/v1/readyz"
		}
		if err := healthcheck(path); err != nil {
			os.Exit(1)
		}
		return
	}

	log := logger()
	slog.SetDefault(log)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, log); err != nil {
		log.Error("fatal", "error", err)
		os.Exit(1)
	}
}
