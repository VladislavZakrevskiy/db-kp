package config

import (
	"strings"
	"testing"
	"time"
)

const testSecret = "0123456789abcdef0123456789abcdef"

func TestConfigLoad(t *testing.T) {
	optional := []string{"HTTP_ADDR", "GRPC_ADDR", "DB_POOL_MAX", "DB_STATEMENT_TIMEOUT", "DB_LOCK_TIMEOUT", "PORTAL_BOOKING_PAUSED"}

	tests := []struct {
		name    string
		env     map[string]string
		wantErr string
		check   func(t *testing.T, c Config)
	}{
		{
			name: "defaults",
			check: func(t *testing.T, c Config) {
				if c.DatabaseURL != "postgres://x/y" {
					t.Fatalf("database url = %q", c.DatabaseURL)
				}
				if c.HTTPAddr != ":8080" || c.GRPCAddr != "127.0.0.1:9090" {
					t.Fatalf("addresses = %q, %q", c.HTTPAddr, c.GRPCAddr)
				}
				if c.PoolMax < 1 || c.PoolMax > 8 {
					t.Fatalf("pool max = %d, want 1..8", c.PoolMax)
				}
				if c.StatementTimeout != 5*time.Second || c.LockTimeout != 2*time.Second {
					t.Fatalf("timeouts = %v, %v", c.StatementTimeout, c.LockTimeout)
				}
			},
		},
		{
			name: "explicit values",
			env: map[string]string{
				"HTTP_ADDR":            ":9091",
				"GRPC_ADDR":            "127.0.0.1:9092",
				"DB_POOL_MAX":          "3",
				"DB_STATEMENT_TIMEOUT": "7s",
				"DB_LOCK_TIMEOUT":      "1500ms",
			},
			check: func(t *testing.T, c Config) {
				if c.HTTPAddr != ":9091" || c.GRPCAddr != "127.0.0.1:9092" {
					t.Fatalf("addresses = %q, %q", c.HTTPAddr, c.GRPCAddr)
				}
				if c.PoolMax != 3 {
					t.Fatalf("pool max = %d", c.PoolMax)
				}
				if c.StatementTimeout != 7*time.Second || c.LockTimeout != 1500*time.Millisecond {
					t.Fatalf("timeouts = %v, %v", c.StatementTimeout, c.LockTimeout)
				}
			},
		},
		{name: "unknown booking policy", env: map[string]string{"PORTAL_BOOKING_PAUSED": "later"}, wantErr: "PORTAL_BOOKING_PAUSED"},
		{name: "missing database url", env: map[string]string{"DATABASE_URL": ""}, wantErr: "DATABASE_URL"},
		{name: "missing token secret", env: map[string]string{"TOKEN_SECRET": ""}, wantErr: "TOKEN_SECRET"},
		{name: "short token secret", env: map[string]string{"TOKEN_SECRET": "short"}, wantErr: "TOKEN_SECRET"},
		{name: "zero pool max", env: map[string]string{"DB_POOL_MAX": "0"}, wantErr: "DB_POOL_MAX"},
		{name: "negative statement timeout", env: map[string]string{"DB_STATEMENT_TIMEOUT": "-1s"}, wantErr: "DB_STATEMENT_TIMEOUT"},
		{name: "invalid lock timeout", env: map[string]string{"DB_LOCK_TIMEOUT": "soon"}, wantErr: "DB_LOCK_TIMEOUT"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("DATABASE_URL", "postgres://x/y")
			t.Setenv("TOKEN_SECRET", testSecret)
			for _, key := range optional {
				t.Setenv(key, "")
			}
			for key, value := range tc.env {
				t.Setenv(key, value)
			}

			got, err := Load()
			if tc.wantErr != "" {
				if err == nil {
					t.Fatalf("Load() = %+v, want error mentioning %s", got, tc.wantErr)
				}
				if !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("error %q does not name %s", err, tc.wantErr)
				}
				for _, secret := range []string{testSecret, tc.env["TOKEN_SECRET"]} {
					if secret != "" && strings.Contains(err.Error(), secret) {
						t.Fatalf("error %q leaks a secret value", err)
					}
				}
				return
			}
			if err != nil {
				t.Fatalf("Load() error: %v", err)
			}
			tc.check(t, got)
		})
	}
}
