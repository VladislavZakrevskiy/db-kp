package sql

import _ "embed"

//go:embed queue.sql
var PendingResults string

//go:embed visit_materials.sql
var VisitMaterials string

//go:embed courses.sql
var Courses string
