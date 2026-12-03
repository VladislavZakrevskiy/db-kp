package health

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type fakePool struct {
	err                   error
	total, acquired, idle int32
}

func (f fakePool) Ping(context.Context) error { return f.err }

func (f fakePool) Stats() (int32, int32, int32) { return f.total, f.acquired, f.idle }

type fakeMarts struct {
	age int64
	err error
}

func (f fakeMarts) MartAgeSeconds(context.Context) (int64, error) { return f.age, f.err }

type fakeSchema struct {
	version int
	err     error
}

func (f fakeSchema) SchemaVersion(context.Context) (int, error) { return f.version, f.err }

func ptr[T any](v T) *T { return &v }

func TestStatusHandler(t *testing.T) {
	tests := []struct {
		name       string
		pool       fakePool
		marts      fakeMarts
		schema     fakeSchema
		wantSchema *int
		wantAge    *int64
	}{
		{
			name:       "ready database",
			pool:       fakePool{total: 4, acquired: 1, idle: 3},
			marts:      fakeMarts{age: 90},
			schema:     fakeSchema{version: 7},
			wantSchema: ptr(7),
			wantAge:    ptr(int64(90)),
		},
		{
			name:   "ping failure hides data fields",
			pool:   fakePool{err: errors.New("down"), total: 2, acquired: 2},
			marts:  fakeMarts{age: 90},
			schema: fakeSchema{version: 7},
		},
		{
			name:   "query failures hide data fields",
			pool:   fakePool{total: 1, idle: 1},
			marts:  fakeMarts{err: errors.New("snapshot missing")},
			schema: fakeSchema{err: errors.New("schema missing")},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			Handler{Pool: tc.pool, Marts: tc.marts, Schema: tc.schema}.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/status", nil))

			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", rec.Code)
			}
			if got := rec.Header().Get("Content-Type"); got != "application/json" {
				t.Fatalf("content type = %q", got)
			}

			var body struct {
				SchemaVersion  *int   `json:"schemaVersion"`
				MartAgeSeconds *int64 `json:"martAgeSeconds"`
				Pool           struct {
					Total    int32 `json:"total"`
					Acquired int32 `json:"acquired"`
					Idle     int32 `json:"idle"`
				} `json:"pool"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatalf("decode %q: %v", rec.Body.String(), err)
			}
			if (body.SchemaVersion == nil) != (tc.wantSchema == nil) {
				t.Fatalf("schemaVersion = %v, want %v", body.SchemaVersion, tc.wantSchema)
			}
			if body.SchemaVersion != nil && *body.SchemaVersion != *tc.wantSchema {
				t.Fatalf("schemaVersion = %d, want %d", *body.SchemaVersion, *tc.wantSchema)
			}
			if (body.MartAgeSeconds == nil) != (tc.wantAge == nil) {
				t.Fatalf("martAgeSeconds = %v, want %v", body.MartAgeSeconds, tc.wantAge)
			}
			if body.MartAgeSeconds != nil && *body.MartAgeSeconds != *tc.wantAge {
				t.Fatalf("martAgeSeconds = %d, want %d", *body.MartAgeSeconds, *tc.wantAge)
			}
			if body.Pool.Total != tc.pool.total || body.Pool.Acquired != tc.pool.acquired || body.Pool.Idle != tc.pool.idle {
				t.Fatalf("pool = %+v, want %d/%d/%d", body.Pool, tc.pool.total, tc.pool.acquired, tc.pool.idle)
			}

			for key, present := range map[string]bool{"schemaVersion": tc.wantSchema != nil, "martAgeSeconds": tc.wantAge != nil} {
				if null := strings.Contains(rec.Body.String(), `"`+key+`":null`); null == present {
					t.Fatalf("%s: null=%t, want %t", key, null, !present)
				}
			}
		})
	}
}
