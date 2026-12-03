package authn

import (
	"errors"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

const Issuer = "mis"

func Subject(secret []byte, bearer string) (string, error) {
	if bearer == "" {
		return "", errors.New("bearer token required")
	}
	claims := new(jwt.RegisteredClaims)
	_, err := jwt.ParseWithClaims(bearer, claims, func(*jwt.Token) (any, error) { return secret, nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithAudience("mis"), jwt.WithIssuer(Issuer), jwt.WithExpirationRequired())
	if err != nil || !validSubject(claims.Subject) {
		return "", errors.New("invalid bearer token")
	}
	return strings.ToLower(claims.Subject), nil
}

func Sign(secret []byte, subject string, now time.Time, ttl time.Duration) (string, error) {
	if !validSubject(subject) {
		return "", errors.New("invalid token subject")
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
		Subject:   subject,
		Issuer:    Issuer,
		Audience:  jwt.ClaimStrings{"mis"},
		IssuedAt:  jwt.NewNumericDate(now),
		ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
	}).SignedString(secret)
}

func validSubject(v string) bool {
	u, err := uuid.Parse(v)
	return err == nil && len(v) == 36 && u != uuid.Nil
}
