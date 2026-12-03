package iam

import (
	"strings"

	"golang.org/x/crypto/bcrypt"
)

const (
	passwordMinLen = 12
	passwordMaxLen = 72
)

func checkPassword(password string) error {
	if len([]rune(password)) < passwordMinLen || len(password) > passwordMaxLen {
		return invalid("Пароль должен быть от 12 до 72 символов")
	}
	return nil
}

func hashPassword(password string) (string, error) {
	h, e := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	return string(h), e
}

func normalizeLogin(login string) string { return strings.TrimSpace(login) }
