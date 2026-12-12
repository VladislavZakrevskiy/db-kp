-- Uses the assertion helpers from privileges.sql.
BEGIN;
SET LOCAL ROLE mis_app;
SELECT id AS registrar, login AS username FROM staff WHERE role='registrar' LIMIT 1 \gset
INSERT INTO portal_account(login,password_hash) VALUES(lower(:'username'),'hash') RETURNING id AS owner_id \gset
INSERT INTO portal_account(login,password_hash) VALUES('second.test','hash') RETURNING id AS other_id \gset
SELECT pg_temp.reject($q$INSERT INTO portal_account(login,password_hash) VALUES('second.test','hash')$q$,'23505');
SELECT pg_temp.reject($q$INSERT INTO portal_account(login,password_hash) VALUES('Second.Test','hash')$q$,'23514');
SELECT pg_temp.reject($q$INSERT INTO portal_account(login,password_hash) VALUES(' second.test','hash')$q$,'23514');

INSERT INTO portal_session(account_id,token_hash,expires_at) VALUES
 (:'owner_id','hash1',now()+interval '1 hour'),(:'owner_id','hash2',now()+interval '1 hour'),(:'other_id','hash3',now()+interval '1 hour');
UPDATE portal_session SET revoked_at=now() WHERE account_id=:'owner_id';
SELECT pg_temp.check_that((SELECT count(*)=1 AND bool_and(account_id=:'other_id') FROM portal_session
 WHERE revoked_at IS NULL AND expires_at>now() AND token_hash IN ('hash1','hash2','hash3')), 'logout is account scoped');

INSERT INTO patient(full_name,birth_date) VALUES('А','1980-01-01') RETURNING id AS chart \gset
INSERT INTO patient(full_name,birth_date) VALUES('Б','1980-01-01') RETURNING id AS other_chart \gset
INSERT INTO portal_challenge(account_id,kind,code_hash) VALUES(:'owner_id','recovery','hash');
INSERT INTO portal_challenge(account_id,kind,code_hash,patient_id,expires_at)
 VALUES(:'owner_id','link','hash4',:'chart',now()+interval '5 min') RETURNING id AS challenge \gset
SELECT pg_temp.reject(format('INSERT INTO portal_challenge(account_id,kind,code_hash,patient_id,expires_at)
 SELECT account_id,kind,code_hash,patient_id,expires_at FROM portal_challenge WHERE id=%L',:'challenge'),'23505');
UPDATE portal_challenge SET used_at=now() WHERE id=:'challenge' AND used_at IS NULL AND expires_at>now();
WITH retry AS (UPDATE portal_challenge SET used_at=now() WHERE id=:'challenge' AND used_at IS NULL RETURNING id)
SELECT pg_temp.check_that(NOT EXISTS(TABLE retry),'code cannot be consumed twice');

INSERT INTO patient_account_link(account_id,patient_id,verified_by) VALUES(:'owner_id',:'chart',:'registrar');
SELECT pg_temp.reject(format('INSERT INTO patient_account_link(account_id,patient_id,verified_by) VALUES(%L,%L,%L)',
 :'owner_id',:'other_chart',:'registrar'),'23505','patient_account_link_active_account_idx');
SELECT pg_temp.reject(format('INSERT INTO patient_account_link(account_id,patient_id,verified_by) VALUES(%L,%L,%L)',
 :'other_id',:'chart',:'registrar'),'23505','patient_account_link_active_patient_idx');
UPDATE patient_account_link SET status='suspended' WHERE account_id=:'owner_id';
INSERT INTO patient_account_link(account_id,patient_id,verified_by) VALUES(:'other_id',:'chart',:'registrar');
SELECT pg_temp.reject('DELETE FROM patient_account_link','42501');
ROLLBACK;
