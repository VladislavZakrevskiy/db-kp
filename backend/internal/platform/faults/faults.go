package faults

import (
	"context"
	"errors"
	"log"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type Kind uint8

const (
	KindInvalid Kind = iota + 1
	KindPrecondition
	KindForbidden
	KindUnauthenticated
	KindConflict
	KindMissing
	KindDuplicate
	KindInternal
	KindUnavailable
	KindCanceled
	KindDeadline
	KindExhausted
	KindTransient
)

type Fault struct {
	Kind       Kind
	Message    string
	RetryAfter time.Duration
}

func (f *Fault) Error() string { return f.Message }

func Invalid(s string) *Fault { return &Fault{Kind: KindInvalid, Message: s} }

func State(s string) *Fault { return &Fault{Kind: KindPrecondition, Message: s} }

func Denied() *Fault { return &Fault{Kind: KindForbidden, Message: "Доступ запрещён"} }

func Unauth() *Fault {
	return &Fault{Kind: KindUnauthenticated, Message: "Требуется действительная авторизация"}
}

func Stale() *Fault {
	return &Fault{Kind: KindConflict, Message: "Версия изменилась. Обновите данные"}
}

func Transient() *Fault {
	return &Fault{Kind: KindTransient, Message: "Повторите запрос", RetryAfter: 100 * time.Millisecond}
}

func Classify(err error) *Fault {
	var f *Fault
	if errors.As(err, &f) {
		return f
	}

	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return &Fault{Kind: KindMissing, Message: "Объект не найден"}
	case errors.Is(err, context.Canceled):
		return &Fault{Kind: KindCanceled, Message: "Запрос отменён"}
	case errors.Is(err, context.DeadlineExceeded):
		return &Fault{Kind: KindDeadline, Message: "Истёк срок выполнения запроса"}
	}

	var e *pgconn.PgError
	if errors.As(err, &e) {
		switch e.Code {
		case "23P01":
			return State("Интервал занят. Обновите расписание")
		case "23503":
			return State("Связанный объект отсутствует или ещё используется")
		case "23505":
			return &Fault{Kind: KindDuplicate, Message: "Объект с таким ключом уже существует"}
		case "23514", "23502", "22007", "22008", "22P02":
			return Invalid("Некорректные данные")
		case "40001", "40P01":
			return Transient()
		}
		log.Printf("database error: SQLSTATE %s", e.Code)
		return &Fault{Kind: KindInternal, Message: "Операция не выполнена"}
	}
	return &Fault{Kind: KindUnavailable, Message: "Хранилище недоступно"}
}
