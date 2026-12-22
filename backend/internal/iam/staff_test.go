package iam

import (
	"strings"
	"testing"
)

func TestStaffProjection(t *testing.T) {
	if sp := staffProjection("admin"); !strings.Contains(sp.Fields, "x.login") {
		t.Error("the administrator must read the login column")
	}
	for _, role := range []string{"registrar", "doctor"} {
		sp := staffProjection(role)
		if strings.Contains(sp.Fields, "x.login") {
			t.Errorf("%s must not read the login column: %s", role, sp.Fields)
		}
		if sp.Table != staffSpec.Table || sp.Kind != staffSpec.Kind || sp.Order != staffSpec.Order {
			t.Errorf("%s projection differs outside the credentials: %+v", role, sp)
		}
	}
}
