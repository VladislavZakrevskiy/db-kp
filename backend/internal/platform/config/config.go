package config

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const (
	defaultHTTPAddr         = ":8080"
	defaultGRPCAddr         = "127.0.0.1:9090"
	defaultStatementTimeout = 5 * time.Second
	defaultLockTimeout      = 2 * time.Second
	minSecretBytes          = 32
)

type Config struct {
	DatabaseURL      string
	TokenSecret      string
	HTTPAddr         string
	GRPCAddr         string
	PoolMax          int32
	StatementTimeout time.Duration
	LockTimeout      time.Duration
	BookingPaused    bool
}

func Load() (Config, error) {
	c := Config{
		DatabaseURL: strings.TrimSpace(os.Getenv("DATABASE_URL")),
		TokenSecret: os.Getenv("TOKEN_SECRET"),
		HTTPAddr:    envOr("HTTP_ADDR", defaultHTTPAddr),
		GRPCAddr:    envOr("GRPC_ADDR", defaultGRPCAddr),
		PoolMax:     int32(min(8, 2*runtime.NumCPU())),
	}

	if c.DatabaseURL == "" {
		return Config{}, errors.New("DATABASE_URL is required")
	}
	if len(c.TokenSecret) < minSecretBytes {
		return Config{}, fmt.Errorf("TOKEN_SECRET must be at least %d bytes", minSecretBytes)
	}
	if raw := os.Getenv("DB_POOL_MAX"); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 32)
		if err != nil || n <= 0 {
			return Config{}, errors.New("DB_POOL_MAX must be a positive integer")
		}
		c.PoolMax = int32(n)
	}

	var err error
	if c.BookingPaused, err = strconv.ParseBool(envOr("PORTAL_BOOKING_PAUSED", "false")); err != nil {
		return Config{}, errors.New("PORTAL_BOOKING_PAUSED must be a boolean")
	}
	if c.StatementTimeout, err = duration("DB_STATEMENT_TIMEOUT", defaultStatementTimeout); err != nil {
		return Config{}, err
	}
	if c.LockTimeout, err = duration("DB_LOCK_TIMEOUT", defaultLockTimeout); err != nil {
		return Config{}, err
	}
	return c, nil
}

func duration(key string, fallback time.Duration) (time.Duration, error) {
	raw := os.Getenv(key)
	if raw == "" {
		return fallback, nil
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d <= 0 {
		return 0, fmt.Errorf("%s must be a positive duration", key)
	}
	return d, nil
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
