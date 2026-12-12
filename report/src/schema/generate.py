"""Python 3.9+, Docker Compose v2. No host ports, project .env or existing DB."""
import json
import os
import subprocess
import uuid
from html import escape
from pathlib import Path

HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE.parents[2] / 'db/migrations'
COMPOSE = '''services:
  db:
    image: postgres:17-alpine
    network_mode: none
    environment: {POSTGRES_HOST_AUTH_METHOD: trust}
    tmpfs: [/var/lib/postgresql/data]
    healthcheck:
      test: [CMD, pg_isready, -h, localhost, -U, postgres]
      interval: 1s
      retries: 30
'''
# Preserve paired positions in composite FKs. A column can have multiple targets.
CATALOG = r'''
\o
WITH relations AS (
 SELECT c.oid, c.relname AS name, c.relkind AS kind, n.nspname AS ns
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ('public','bi_publish') AND c.relkind IN ('r','p','m','v')
   AND c.relname <> 'mis_schema_migration'
), keys AS (
 SELECT k.conrelid, k.contype, target.name AS dest,
        array_agg(a.attname ORDER BY i) AS cols, array_agg(b.attname ORDER BY i) AS refs
 FROM pg_constraint k JOIN relations r ON r.oid=k.conrelid
 CROSS JOIN LATERAL generate_subscripts(k.conkey,1) i
 JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=k.conkey[i]
 LEFT JOIN relations target ON target.oid=k.confrelid
 LEFT JOIN pg_attribute b ON b.attrelid=k.confrelid AND b.attnum=k.confkey[i]
 WHERE k.contype IN ('p','f','u') GROUP BY k.oid,target.name
)
SELECT json_build_array(ns,name,kind,
 (SELECT json_object_agg(a.attname,json_build_array(format_type(a.atttypid,a.atttypmod),NOT a.attnotnull)
                         ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped),
 (SELECT json_agg(json_build_array(contype,cols,dest,refs)) FROM keys WHERE conrelid=r.oid))
FROM relations r ORDER BY ns,name COLLATE "C";
'''


def catalog():
    project = 'schema' + uuid.uuid4().hex
    cmd = ['docker', 'compose', '--env-file', '/dev/null', '-p', project, '-f', '-']

    def compose(*args):
        return subprocess.check_output([*cmd, *args], input=COMPOSE, text=True,
                                       cwd=HERE, env=dict(os.environ, WEB_PORT='0')).strip()

    sql = ['\\o /dev/null', 'CREATE ROLE mis_app; CREATE TABLE mis_schema_migration(name text PRIMARY KEY);']
    for i in range(1, 32):
        path, = MIGRATIONS.glob(f'{i:03}_*.sql')
        sql.extend(['BEGIN;', path.read_text(encoding='utf8'),
                    f"INSERT INTO mis_schema_migration VALUES ('{path.name}'); COMMIT;"])
    try:
        compose('up', '--wait', '--wait-timeout', '60')
        db = compose('ps', '-q', 'db')
        data = subprocess.check_output(['docker', 'exec', '-i', db, 'psql', '-XqAt', '-U', 'postgres',
                                        '-v', 'ON_ERROR_STOP=1'], input='\n'.join(sql + [CATALOG]), text=True)
        return [json.loads(row) for row in data.splitlines()]
    finally:
        compose('down', '-v')


def dictionary(rows):
    lines = ['table\tcolumn\ttype\tnullable\tkey\treference']
    for ns, name, kind, fields, keys in rows:
        if ns != 'public' or kind not in ('r', 'p'):
            continue
        for col, (typ, nullable) in fields.items():
            flags, targets = set(), set()
            for k, cols, dest, refs in keys or []:
                if col in cols:
                    flags.add(k)
                    if k == 'f':
                        targets.add(dest + '.' + refs[cols.index(col)])
            key = '/'.join(label for k, label in [('p', 'PK'), ('f', 'FK'), ('u', 'UQ')] if k in flags)
            lines.append('\t'.join([name, col, typ, 'YES' if nullable else 'NO', key, ';'.join(sorted(targets))]))
    return '\n'.join(lines) + '\n'


# Two-column spreads. Each line selects attributes, not key flags or cardinalities.
# Edges: parent index, child index, optional outside lane. Dashed = logical join.
PAGES = {
    'registry': ('Регистратура и история', [
        'schedule_version schedule_id version operation recorded_at', 'schedule id doctor_id starts_at ends_at',
        'staff id login role public_key', 'appointment id schedule_id doctor_id patient_id account_id request_id',
        'appointment_command request_id actor_id appointment_id actor_account_id', 'patient id full_name birth_date minor_verified_by',
        'portal_account id login active', 'appointment_event id appointment_id actor_account_id event',
        'audit_entry id actor_id actor_account_id outcome', 'appointment_transition from_status to_status',
    ], ['10-', '21', '13', '23:doctor_id', '53', '24', '34', '64', '67', '37R-', '68']),
    'clinical': ('Приём и медицинская выдача', [
        'appointment id patient_id status', 'record_version id encounter_id version author_id',
        'encounter id appointment_id responsible_doctor_id closed_at', 'prescription id encounter_id author_id cancelled_at',
        'referral id encounter_id responsible_doctor_id study', 'patient_publication id patient_id record_id prescription_id referral_id result_id review_version',
        'result_version id referral_id version author_id', 'result_review result_id version doctor_id reviewed_at',
    ], ['02', '21', '23', '24', '35', '45', '46', '67', '75', '15R']),
    'access': ('Кабинет и полномочия', [
        'portal_session id account_id token_hash revoked_at', 'portal_challenge id account_id patient_id kind',
        'portal_account id login active birth_date', 'patient_account_link id account_id patient_id verified_by',
        'patient_representative id account_id patient_id ticket_id valid_until', 'patient id birth_date minor_verified_by',
        'representation_permission representation_id permission', 'audit_entry id actor_id actor_account_id action',
        'login_attempt id login ip at', 'staff id login role catalog_manage',
    ], ['20', '21', '23', '53', '51R', '24', '54', '46', '74', '97:actor_id']),
    'services': ('Услуги, курсы и выполнение', [
        'staff id public_key role', 'doctor_service id doctor_id service_id valid_from',
        'service_price id service_id price_kopecks duration_minutes', 'medical_service id code display_name active',
        'encounter id appointment_id responsible_doctor_id', 'procedure_course id encounter_id service_id patient_id status',
        'appointment id service_id procedure_step_id price_kopecks', 'procedure_step id course_id ordinal status',
        'service_performance id version appointment_id encounter_id procedure_step_id performer_id', 'patient_publication id patient_id course_id course_version',
    ], ['01', '31', '32', '35', '45', '64', '57', '76', '68', '78', '59R', '48L']),
}

INK, TEAL, LINE = '#152f42', '#00665e', '#335568'


class Sheet:
    def __init__(self, title, caption):
        self.parts = [f'<title>{escape(title)}</title>', '<rect width="100%" height="100%" fill="white"/>']
        self.text(26, 34, title, 28, bold=True)
        self.text(26, 62, caption, 17, TEAL)

    def text(self, x, y, value, size=19, color=INK, bold=False, anchor='start'):
        self.parts.append(f'<text x="{x}" y="{y}" font-size="{size}" fill="{color}" '
                          f'font-weight="{700 if bold else 400}" text-anchor="{anchor}">{escape(value)}</text>')

    def box(self, x, y, w, h, color='white', stroke=LINE):
        self.parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{color}" stroke="{stroke}"/>')

    def path(self, d, dashed=False):
        style = ' stroke-dasharray="6 4"' if dashed else ''
        self.parts.append(f'<path d="{d}" stroke="{LINE}" stroke-width="1.7" fill="none"{style}/>')

    def svg(self, height):
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="{height}" '
                f'viewBox="0 0 800 {height}" font-family="Arial, sans-serif">\n'
                + '\n'.join(self.parts) + '\n</svg>\n')


def er(title, cards, edges, tables):
    sheet = Sheet(title, 'public   /   Выбранные поля и связи. Кратность указана у конца связи.')
    names = [c.split()[0] for c in cards]
    centers, y = [], 84
    for i in range(0, len(cards), 2):
        height = 46 + 24 * max(len(c.split()) - 1 for c in cards[i:i+2])
        for j in (i, i+1):
            x, name = (42 if j % 2 == 0 else 442), names[j]
            fields, keys = tables[name]
            centers.append((x + 158, y + height // 2, height // 2))
            sheet.box(x, y, 316, height)
            sheet.box(x, y, 316, 34, INK, INK)
            sheet.text(x + 11, y + 24, name, 20, 'white', True)
            for n, col in enumerate(cards[j].split()[1:]):
                assert col in fields, (name, col)
                tags = {k for k, cols, _, _ in keys if col in cols}
                label = '/'.join(s for k, s in [('p', 'PK'), ('f', 'FK'), ('u', 'UQ')] if k in tags)
                sheet.text(x + 11, y + 58 + 24*n, label, 15, TEAL, True)
                sheet.text(x + 79, y + 58 + 24*n, col)
        y += height + 54

    for edge in edges:
        i, j = int(edge[0]), int(edge[1])
        fields, keys = tables[names[j]]
        logical = '-' in edge
        if logical:
            a, b = '0..1', '0..*'
        else:
            cols, = [c for k, c, dest, _ in keys if k == 'f' and dest == names[i]
                     and (':' not in edge or edge.split(':')[1] in c)]
            a = '0..1' if any(fields[c][1] for c in cols) else '1'
            b = '0..1' if any(k in ('u', 'p') and set(c) <= set(cols) for k, c, _, _ in keys) else '0..*'
        x, cy, h = centers[i]
        u, dy, g = centers[j]
        if 'R' in edge or 'L' in edge:
            side = 1 if 'R' in edge else -1
            x += side * 158
            sheet.path(f'M{x} {cy} h{side*33} V{dy} H{x}', logical)
            for yy, text in [(cy, a), (dy, b)]:
                sheet.text(x + side*16, yy-6, text, 15, anchor='middle')
        elif cy == dy:
            side = 1 if u > x else -1
            sheet.path(f'M{x+side*158} {cy} H{u-side*158}', logical)
            for xx, text in [(x+side*178, a), (u-side*178, b)]:
                sheet.text(xx, cy-6, text, 16, anchor='middle')
        else:
            sign = 1 if dy > cy else -1
            if x != u:
                x, u = (310, 490) if x < u else (490, 310)
            start, end = cy + sign*h, dy - sign*g
            sheet.path(f'M{x} {start} V{(start+end)//2} H{u} V{end}', logical)
            for xx, yy, text in [(x, start+sign*14, a), (u, end-sign*14, b)]:
                sheet.text(xx+6, yy+5, text, 16)
    sheet.text(42, y-24, 'PK — первичный ключ   ·   FK — внешний ключ   ·   UQ — участие в UNIQUE', 17)
    if any('-' in e for e in edges):
        sheet.text(42, y, 'Пунктир — связь по идентификатору без ограничения FK.', 17)
        y += 18
    return sheet.svg(y)


def analytics(tables):
    s = Sheet('Публикация аналитики', 'public   →   bi_publish   /   Основные источники, таблицы снимка и представления')
    flows = [
        ('mv_monthly_workload appointment', 'mart_monthly', 'clinic_monthly workload_monthly'),
        ('appointment_event', 'booking_daily_snapshot', 'booking_daily'),
        ('v_completed_slots', 'patient_flow_monthly_snapshot', 'patient_flow_monthly'),
        ('referral result_version result_review', 'result_queue_daily_snapshot', 'result_queue_daily'),
        ('result_version result_review', 'result_turnaround_monthly_snapshot', 'result_turnaround_monthly'),
        ('service_performance appointment', 'service_performance_monthly_snapshot', 'service_performance_monthly'),
        ('procedure_course procedure_step service_performance', 'course_progress_monthly_snapshot', 'course_progress_monthly'),
    ]
    for name in ['snapshot_run', 'snapshot_status', 'workload_refresh', 'doctor_monthly', 'snapshot']:
        assert name in tables
    s.box(25, 88, 750, 118, '#eef5f5')
    s.text(40, 116, 'publish_snapshot   /   публикация одной транзакцией', 21, INK, True)
    s.text(40, 142, 'snapshot_run   ·   PK id, refreshed_at, status, schema_version')
    s.text(40, 167, 'snapshot_status   ·   FK snapshot_id → snapshot_run.id')
    s.text(40, 192, 'snapshot   ·   состояние активного снимка и последнего запуска')
    s.text(25, 243, 'Источники public', 20, TEAL, True)
    s.text(300, 243, 'Таблица снимка → представление', 20, TEAL, True)
    for i, (src, dest, views) in enumerate(flows):
        y = 257 + i*105
        fields, keys = tables[dest]
        assert any(k == 'f' and c == ['snapshot_id'] and ref == 'snapshot_run' for k,c,ref,_ in keys)
        assert all(t in tables for t in (src+' '+views).split())
        s.box(25, y, 212, 90, '#f3f6f8')
        for j, t in enumerate(src.split()):
            s.text(34, y + 52 + 24*j - 12*(len(src.split())-1), t, 18)
        s.path(f'M237 {y+45} h61 m-10 -6 l10 6 -10 6')
        s.box(300, y, 475, 90)
        s.text(311, y+25, dest, 19, INK, True)
        pk, = [c for k,c,_,_ in keys if k == 'p']
        s.text(311, y+51, 'PK   ' + ', '.join(pk), 16)
        s.text(311, y+77, '→   ' + views.replace(' ', ',  '), 19, TEAL)
    s.text(25, 1010, 'Во всех семи таблицах snapshot_id — также FK на snapshot_run.id.', 18)
    s.text(25, 1038, 'Представления выбирают активный снимок через snapshot_status.', 18)
    s.text(25, 1066, 'workload_monthly → doctor_monthly   ·   детализация по врачам', 18)
    s.text(25, 1094, 'workload_refresh   ·   PK singleton, refreshed_at — обновление нагрузки в public', 17)
    return s.svg(1116)


def main():
    rows = catalog()
    tables = {name: (cols, keys or []) for _, name, _, cols, keys in rows}
    files = {'columns.tsv': dictionary(rows), 'analytics.svg': analytics(tables)}
    for name, page in PAGES.items():
        files[name+'.svg'] = er(*page, tables)
    for path, content in files.items():
        (HERE / path).write_text(content, encoding='utf8')


if __name__ == '__main__':
    main()
