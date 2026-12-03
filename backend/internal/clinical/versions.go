package clinical

import "context"

func lockedVersion(ctx context.Context, u *operation, table, uid string) (int, error) {
	var v int
	e := u.db.QueryRow(ctx, "SELECT version FROM "+table+" WHERE id=$1 FOR UPDATE", uid).Scan(&v)
	return v, e
}

func verifyTag(ctx context.Context, u *operation, table, uid, tag string) error {
	v, e := lockedVersion(ctx, u, table, uid)
	if e != nil {
		return e
	}
	return checkTag(tag, v)
}
