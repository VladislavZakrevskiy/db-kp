package tx

import "github.com/jackc/pgx/v5"

type Op struct {
	DB    pgx.Tx
	Actor string
	Role  string
}

type Mode uint8

const (
	Query Mode = iota
	Snapshot
	Command
	SignIn
)
