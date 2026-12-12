#!/usr/bin/env python3
"""HTTP portion of restore-check.sh. Keep credentials and responses in memory."""
import json
import os
import secrets
import socket
import subprocess as sp
import sys
import time
from contextlib import contextmanager
from http.client import HTTPConnection
from pathlib import Path


work = Path(sys.argv[1])
if str(work) != os.environ.get('PGHOST') or not (work / 'data/postmaster.pid').is_file():
    sys.exit('Run via scripts/restore-check.sh with its disposable cluster')
secret = secrets.token_hex(32)  # Deliberately unchanged across the restore.


def query(db, sql):
    return sp.check_output(['psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', sql],
                           text=True, stderr=sp.DEVNULL).strip()


@contextmanager
def server(db):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    env = dict(os.environ, HTTP_ADDR=f'127.0.0.1:{port}', GRPC_ADDR='127.0.0.1:0',
               TOKEN_SECRET=secret, PORTAL_BOOKING_PAUSED='false',
               DATABASE_URL=f'host={work} port={os.environ["PGPORT"]} user=mis_app dbname={db} sslmode=disable')
    with sp.Popen([work / 'mis-server'], env=env, stdout=sp.DEVNULL, stderr=sp.DEVNULL) as proc:
        try:
            def request(path, token='', body=None, expected=200):
                headers = {'Content-Type': 'application/json'}
                if token:
                    headers['Authorization'] = 'Bearer ' + token
                conn = HTTPConnection('127.0.0.1', port, timeout=5)
                try:
                    conn.request('POST' if body else 'GET', '/v1/' + path,
                                 json.dumps(body) if body else None, headers)
                    response = conn.getresponse()
                    if response.status != expected:
                        sys.exit(f'HTTP {response.status}, expected {expected} ({db}, {path.split("/")[0]})')
                    return json.loads(response.read())
                finally:
                    conn.close()

            deadline = time.monotonic() + 10
            while proc.poll() is None and time.monotonic() < deadline:
                try:
                    request('readyz')
                    break
                except ConnectionRefusedError:
                    time.sleep(0.05)
            else:
                sys.exit('Go server did not start')
            yield request
        finally:
            proc.terminate()


def login(api, account):
    session = api('portal:login', body={'login': account, 'password': 'restore-test'})
    if not session.get('token') or session['profile']['login'] != account:
        sys.exit('Invalid login response')
    return session['token']


def replay(api):
    state = '''SELECT a.id,d.public_key,c.request_id,
      (SELECT count(*) FROM appointment), (SELECT count(*) FROM appointment_command),
      (SELECT count(*) FROM appointment_event), (SELECT count(*) FROM audit_entry WHERE action='BookMyAppointment')
      FROM appointment_command c JOIN appointment a ON a.id=c.appointment_id AND a.request_id=c.request_id
      JOIN staff d ON d.id=a.doctor_id WHERE c.action='BookMyAppointment' '''
    before = query('raw_restore', state)
    visit, key, request_id, *_ = before.split('|')
    result = api('me/appointments', login(api, 'legacy'),
                 {'publicKey': key, 'requestId': request_id, 'startsAt': '2000-01-01T06:30:00Z'})
    if result.get('name') != 'appointments/' + visit or query('raw_restore', state) != before:
        sys.exit('Legacy booking replay changed the visit or journal')
    print('PASS: HTTP 025 -> 031 receipt returned original visit, no duplicate booking, event, receipt or audit')


active, revoked, course = query('mis', '''SELECT max(r.id::text) FILTER (WHERE r.status='ACTIVE'),
    max(r.id::text) FILTER (WHERE r.status='REVOKED'), c.id FROM patient_representative r
    JOIN procedure_course c ON c.patient_id=r.patient_id GROUP BY c.id''').split('|')
path = f'me/profiles/{active}/courses/{course}'
with server('mis') as api:
    old = login(api, 'other')
    published = api(path, old)
    if published.get('name') != 'courses/' + course or published['steps'][0]['status'] != 'COMPLETED':
        sys.exit('Expected published course with completed step before backup')

sp.run(['bash', work / 'scripts/backup.sh'], env=dict(os.environ, BACKUP_LOCAL='1'), check=True)
archive, = (work / 'backups').glob('mis-*.dump')
sp.run(['createdb', 'raw_restore'], check=True)
sp.run(['pg_restore', '-e', '-d', 'raw_restore', archive], check=True, stderr=sp.DEVNULL)
if query('raw_restore', 'SELECT (SELECT count(*) FROM portal_session)+(SELECT count(*) FROM portal_challenge)') != '0':
    sys.exit('Credentials survived restore')
with server('raw_restore') as api:
    api(path, old, expected=401)
    print('PASS: previously authorized session -> HTTP 401')
    denied = login(api, 'family')
    api(f'me/profiles/{revoked}/courses/{course}', denied, expected=403)
    print('PASS: revoked representative, new login -> HTTP 403')
    if api(path, login(api, 'other')) != published:
        sys.exit('Restored course differs from published course')
    print('PASS: active representative, new login -> HTTP 200, same course and steps')
    replay(api)
