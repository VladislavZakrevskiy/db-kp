package dbread

import (
	"fmt"
	"strings"
)

type Spec struct{ Table, Kind, Fields, Order string }

type Filter struct {
	Where []string
	Args  []any
}

func (f *Filter) Arg(v any) string {
	f.Args = append(f.Args, v)
	return fmt.Sprintf("$%d", len(f.Args))
}

func (f *Filter) Add(q string) { f.Where = append(f.Where, q) }

func (f *Filter) SQL() string {
	if len(f.Where) == 0 {
		return ""
	}
	return " WHERE " + strings.Join(f.Where, " AND ")
}

func (sp Spec) Select(f Filter) string {
	return "SELECT row_to_json(o) FROM (SELECT " + sp.Fields + " FROM " + sp.Table + " x" + f.SQL() + " ORDER BY " + sp.Order + ") o"
}

func (sp Spec) Project(sub, order string) string {
	return "SELECT row_to_json(o) FROM (SELECT " + sp.Fields + " FROM (" + sub + ") x ORDER BY " + order + ") o"
}
