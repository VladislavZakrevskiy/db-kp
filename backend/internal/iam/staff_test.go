package iam

import (
	"strings"
	"testing"
)

func TestStaffProjection(t *testing.T) {
	if sp := staffProjection("admin"); !strings.Contains(sp.fields, "x.login") {
		t.Error("the administrator must read the login column")
	}
	for _, role := range []string{"registrar", "doctor"} {
		sp := staffProjection(role)
		if strings.Contains(sp.fields, "x.login") {
			t.Errorf("%s must not read the login column: %s", role, sp.fields)
		}
		if sp.table != staffSpec.table || sp.kind != staffSpec.kind || sp.order != staffSpec.order {
			t.Errorf("%s projection differs outside the credentials: %+v", role, sp)
		}
	}
}
