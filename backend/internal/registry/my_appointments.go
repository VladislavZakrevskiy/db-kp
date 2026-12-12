package registry

import (
	"context"
	"errors"
	"strings"
	"time"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/jackc/pgx/v5"
)

// The caller authenticates and locks the account and resolves its active link
// in this transaction. Never accept either ID from the command payload.
func BookMyAppointment(ctx context.Context, db pgx.Tx, recipient Recipient, r *pb.BookMyAppointmentRequest) (string, error) {
	cmd := myCommand{Recipient: recipient, action: "BookMyAppointment", key: r.GetRequestId()}
	key := strings.ToLower(r.GetPublicKey())
	cmd.digest = optionDigest(commandDigest(cmd.action, recipient.Account, key, r.GetStartsAt()), r.GetOption())
	return cmd.run(ctx, db, func(o *op, _ booking) (string, error) {
		if !validUUID(key) {
			return "", invalid("Требуется публичный ключ врача")
		}
		if err := cmd.canBook(ctx, o.db); err != nil {
			return "", err
		}
		var doctor string
		err := o.db.QueryRow(ctx, `SELECT id FROM staff WHERE public_key=$1 AND active AND role='doctor'`, key).Scan(&doctor)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", state("Врач недоступен для записи")
		}
		if err != nil {
			return "", err
		}
		v, err := publicSlot(doctor, r.GetStartsAt())
		if err != nil {
			return "", err
		}
		v.option = r.GetOption()
		return v.create(ctx, o, recipient, cmd.key, cmd.digest)
	})
}

func (cmd myCommand) canBook(ctx context.Context, db pgx.Tx) error {
	var name, phone string
	var birth *time.Time
	var today time.Time
	var occupied bool
	err := db.QueryRow(ctx, `SELECT full_name, phone, birth_date, (clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date,
		$2 AND EXISTS (SELECT FROM appointment WHERE account_id=$1 AND status='BOOKED' AND ends_at > clock_timestamp())
		FROM portal_account WHERE id=$1 AND active`, cmd.Account, cmd.Patient == "").Scan(&name, &phone, &birth, &today, &occupied)
	if err != nil {
		return err
	}
	if !present(name) || !present(phone) || birth == nil || !adultOn(*birth, today) {
		return state("Для записи нужны имя, телефон и дата рождения совершеннолетнего пациента")
	}
	if occupied {
		return state("До подключения карты доступна одна предстоящая запись")
	}
	return nil
}

func RescheduleMyAppointment(ctx context.Context, db pgx.Tx, recipient Recipient, r *pb.RescheduleMyAppointmentRequest) (string, error) {
	cmd := myCommand{Recipient: recipient, action: "RescheduleMyAppointment", key: r.GetRequestId(), name: r.GetName(), tag: r.GetEtag()}
	cmd.digest = commandDigest(cmd.action, recipient.Account, cmd.name, cmd.tag, r.GetStartsAt())
	return cmd.run(ctx, db, func(o *op, b booking) (string, error) {
		v, err := publicSlot(b.doctor, r.GetStartsAt())
		if err != nil {
			return "", err
		}
		if v.start.Equal(b.start) {
			return "", state("Выберите другое время")
		}
		return b.id, v.move(ctx, o, b.id, b.doctor, b.patient, b.status)
	})
}

func CancelMyAppointment(ctx context.Context, db pgx.Tx, recipient Recipient, r *pb.CancelAppointmentRequest) (string, error) {
	cmd := myCommand{Recipient: recipient, action: "CancelMyAppointment", key: r.GetRequestId(), name: r.GetName(), tag: r.GetEtag()}
	cmd.digest = commandDigest(cmd.action, recipient.Account, cmd.name, cmd.tag, r.GetReason())
	return cmd.run(ctx, db, func(o *op, b booking) (string, error) {
		if !present(r.GetReason()) {
			return "", invalid("Укажите причину отмены")
		}
		return b.id, cancelBooking(ctx, o.db, b.id, r.GetReason(), true)
	})
}
