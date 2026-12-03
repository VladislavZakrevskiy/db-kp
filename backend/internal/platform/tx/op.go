package tx

import (
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Op struct {
	DB     pgx.Tx
	Pool   *pgxpool.Pool
	Actor  string
	Role   string
	Method string
	Secret []byte
}

type Mode uint8

const (
	Query Mode = iota
	Snapshot
	Command
	SignIn
)
