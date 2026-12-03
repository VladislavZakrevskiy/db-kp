package health

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
)

type Pinger interface {
	Ping(ctx context.Context) error
	Stats() (total, acquired, idle int32)
}

type MartAge interface {
	MartAgeSeconds(ctx context.Context) (int64, error)
}

type SchemaVersion interface {
	SchemaVersion(ctx context.Context) (int, error)
}

type Handler struct {
	Pool   Pinger
	Marts  MartAge
	Schema SchemaVersion
}

type poolStatus struct {
	Total    int32 `json:"total"`
	Acquired int32 `json:"acquired"`
	Idle     int32 `json:"idle"`
}

type status struct {
	SchemaVersion  *int       `json:"schemaVersion"`
	MartAgeSeconds *int64     `json:"martAgeSeconds"`
	Pool           poolStatus `json:"pool"`
}

func (h Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var out status
	out.Pool.Total, out.Pool.Acquired, out.Pool.Idle = h.Pool.Stats()

	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if h.Pool.Ping(ctx) == nil {
		if h.Schema != nil {
			if v, err := h.Schema.SchemaVersion(ctx); err == nil {
				out.SchemaVersion = &v
			}
		}
		if h.Marts != nil {
			if v, err := h.Marts.MartAgeSeconds(ctx); err == nil {
				out.MartAgeSeconds = &v
			}
		}
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(out)
}
