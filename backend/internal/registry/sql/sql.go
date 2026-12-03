package sql

import _ "embed"

//go:embed appointments.sql
var DayAppointments string

//go:embed queue.sql
var PendingResults string
