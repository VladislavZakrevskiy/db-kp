package authn

import (
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

const audience = "mis"

func TestSignSubjectRoundTrip(t *testing.T) {
	secret := []byte("test-secret")
	subject := uuid.NewString()
	now := time.Now()
	token, err := Sign(secret, subject, now, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	got, err := Subject(secret, token)
	if err != nil {
		t.Fatal(err)
	}
	if got != subject {
		t.Fatalf("subject = %q, want %q", got, subject)
	}
	if _, err = Subject([]byte("other"), token); err == nil {
		t.Fatal("accepted a token signed with another secret")
	}
	if _, err = Subject(secret, ""); err == nil {
		t.Fatal("accepted an empty bearer token")
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("unexpected token shape %q", token)
	}
	if parts[1][0] == 'e' {
		parts[1] = "f" + parts[1][1:]
	} else {
		parts[1] = "e" + parts[1][1:]
	}
	if _, err = Subject(secret, strings.Join(parts, ".")); err == nil {
		t.Fatal("accepted a tampered payload")
	}
}

func TestSignRejectsBadSubjects(t *testing.T) {
	secret := []byte("test-secret")
	for _, subject := range []string{"", "doctor", uuid.Nil.String(), uuid.NewString() + "x"} {
		if _, err := Sign(secret, subject, time.Now(), time.Hour); err == nil {
			t.Fatalf("signed invalid subject %q", subject)
		}
	}
}

func TestSubjectRejectsUnsupportedTokens(t *testing.T) {
	secret := []byte("test-secret")
	subject := uuid.NewString()
	claims := func(mutate func(*jwt.RegisteredClaims)) *jwt.RegisteredClaims {
		c := &jwt.RegisteredClaims{
			Subject:   subject,
			Issuer:    Issuer,
			Audience:  jwt.ClaimStrings{audience},
			IssuedAt:  jwt.NewNumericDate(time.Now()),
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
		}
		mutate(c)
		return c
	}
	sign := func(method jwt.SigningMethod, c *jwt.RegisteredClaims, key any) string {
		t.Helper()
		token, err := jwt.NewWithClaims(method, c).SignedString(key)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	none := sign(jwt.SigningMethodNone, claims(func(*jwt.RegisteredClaims) {}), jwt.UnsafeAllowNoneSignatureType)
	hs512 := sign(jwt.SigningMethodHS512, claims(func(*jwt.RegisteredClaims) {}), secret)
	cases := []struct {
		name  string
		token string
	}{
		{"alg none", none},
		{"alg HS512", hs512},
		{"wrong audience", sign(jwt.SigningMethodHS256, claims(func(c *jwt.RegisteredClaims) { c.Audience = jwt.ClaimStrings{"other"} }), secret)},
		{"foreign issuer", sign(jwt.SigningMethodHS256, claims(func(c *jwt.RegisteredClaims) { c.Issuer = "other" }), secret)},
		{"missing issuer", sign(jwt.SigningMethodHS256, claims(func(c *jwt.RegisteredClaims) { c.Issuer = "" }), secret)},
		{"expired", sign(jwt.SigningMethodHS256, claims(func(c *jwt.RegisteredClaims) { c.ExpiresAt = jwt.NewNumericDate(time.Now().Add(-time.Minute)) }), secret)},
		{"missing expiry", sign(jwt.SigningMethodHS256, claims(func(c *jwt.RegisteredClaims) { c.ExpiresAt = nil }), secret)},
		{"missing subject", sign(jwt.SigningMethodHS256, claims(func(c *jwt.RegisteredClaims) { c.Subject = "" }), secret)},
		{"subject is not a UUID", sign(jwt.SigningMethodHS256, claims(func(c *jwt.RegisteredClaims) { c.Subject = "doctor" }), secret)},
		{"nil subject", sign(jwt.SigningMethodHS256, claims(func(c *jwt.RegisteredClaims) { c.Subject = uuid.Nil.String() }), secret)},
		{"wrong signature", sign(jwt.SigningMethodHS256, claims(func(*jwt.RegisteredClaims) {}), []byte("other"))},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got, err := Subject(secret, tc.token); err == nil {
				t.Fatalf("accepted %s and returned %q", tc.name, got)
			}
		})
	}
}

func TestAuthnIssuer(t *testing.T) {
	secret := []byte("test-secret")
	subject := uuid.NewString()
	token, err := Sign(secret, subject, time.Now(), time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	claims := new(jwt.RegisteredClaims)
	if _, err = jwt.ParseWithClaims(token, claims, func(*jwt.Token) (any, error) { return secret, nil }, jwt.WithIssuer(Issuer)); err != nil {
		t.Fatalf("signed token has no %q issuer: %v", Issuer, err)
	}
	if claims.Issuer != Issuer {
		t.Fatalf("issuer = %q, want %q", claims.Issuer, Issuer)
	}
	foreign := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
		Subject:   subject,
		Issuer:    "other",
		Audience:  jwt.ClaimStrings{audience},
		IssuedAt:  jwt.NewNumericDate(time.Now()),
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
	})
	signed, err := foreign.SignedString(secret)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = Subject(secret, signed); err == nil {
		t.Fatal("accepted a token from another issuer")
	}
	if got, err := Subject(secret, token); err != nil || got != subject {
		t.Fatalf("subject = %q, %v", got, err)
	}
}
