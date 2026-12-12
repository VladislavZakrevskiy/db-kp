package clinical

import (
	"context"

	pb "github.com/VladislavZakrevskiy/db-kp/backend/gen/mis/v1"
	"github.com/VladislavZakrevskiy/db-kp/backend/internal/clinical/sql"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"
)

// Keep legacy receipts valid only for commands without publication.
func publicationDigest(publish bool, action string, parts ...string) string {
	if publish {
		parts = append(parts, "publish_to_patient")
	}
	return commandDigest(action, parts...)
}

// Called under the same encounter lock as creation, cancellation and transfer.
// Stored names are unique, so matching every row and the count rejects duplicates too.
func (u *operation) checkOrderPreview(ctx context.Context, encounter string, preview []string) error {
	var matches bool
	err := u.db.QueryRow(ctx, `SELECT count(*)=$3 AND count(*) FILTER (WHERE token=ANY($2::text[]))=$3
		FROM (
			SELECT 'prescriptions/'||id||'@'||version AS token FROM prescription WHERE encounter_id=$1
			UNION ALL
			SELECT 'referrals/'||id||'@'||version FROM referral WHERE encounter_id=$1
		) orders`, encounter, preview, len(preview)).Scan(&matches)
	if err != nil {
		return err
	}
	if !matches {
		return stale()
	}
	return nil
}

// The encounter lock serializes changes to the protocol and its orders. A later
// correction confirms only the new record, never previously withheld orders.
func (u *operation) publishRecord(ctx context.Context, encounter string, version int, includeOrders bool) error {
	_, err := u.db.Exec(ctx, `INSERT INTO patient_publication
		(patient_id,doctor_id,record_id,prescription_id,referral_id,order_version)
		SELECT a.patient_id,$1,t.* FROM encounter e JOIN appointment a ON a.id=e.appointment_id
		CROSS JOIN LATERAL (
			SELECT id,NULL::uuid,NULL::uuid,NULL::integer FROM record_version WHERE encounter_id=e.id AND version=$3
			UNION ALL SELECT NULL,id,NULL,version FROM prescription WHERE $4 AND encounter_id=e.id
			UNION ALL SELECT NULL,NULL,id,version FROM referral WHERE $4 AND encounter_id=e.id
		) t WHERE e.id=$2`, u.actor, encounter, version, includeOrders)
	return err
}

// Check the account and authority that the caller resolved in this transaction.
func VisitMaterials(ctx context.Context, db pgx.Tx, account, patientID, representation string, appointmentIDs []string) (map[string]*pb.VisitSummary, error) {
	out := make(map[string]*pb.VisitSummary)
	if patientID == "" || len(appointmentIDs) == 0 {
		return out, nil
	}
	rows, err := db.Query(ctx, sql.VisitMaterials, patientID, appointmentIDs, account, representation)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var raw []byte
		if err := rows.Scan(&id, &raw); err != nil {
			return nil, err
		}
		summary := new(pb.VisitSummary)
		if err := protojson.Unmarshal(raw, summary); err != nil {
			return nil, err
		}
		out[id] = summary
	}
	return out, rows.Err()
}
