package sql

import _ "embed"

//go:embed queue.sql
var PendingResults string
