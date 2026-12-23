#!/usr/bin/env python3

import json
import os
import sys
import time
from contextlib import contextmanager
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from bi_dashboards import provision_extra

ADMIN = "admin@clinic.example"
ANALYST = "analyst@clinic.example"
GROUP = "Аналитики клиники"
SOURCE = "Витрины клиники"
PUBLISHED = "Аналитика клиники"
RESEARCH = "Мои исследования"
DASHBOARD = "Мощность и спрос"
CLINIC = "clinic_monthly"
SNAPSHOT = "snapshot"
CLINIC_COLUMNS = [
    "month_start",
    "current_specialty",
    "working_minutes",
    "completed_minutes",
    "completed_count",
    "bookings",
    "booked",
    "in_progress",
    "completed",
    "cancelled",
    "is_complete",
    "refreshed_at",
]
SNAPSHOT_COLUMNS = [
    "snapshot_id",
    "refreshed_at",
    "age",
    "stale",
    "current_status",
    "status",
    "schema_version",
    "clinic_rows",
]
ALLOWED = {
    CLINIC: CLINIC_COLUMNS + ["specialty"],
    SNAPSHOT: SNAPSHOT_COLUMNS,
    "doctor_monthly": [
        "doctor_id",
        "doctor_name",
        "current_specialty",
        "month_start",
        "working_minutes",
        "completed_minutes",
        "completed_count",
        "bookings",
        "booked",
        "in_progress",
        "completed",
        "cancelled",
        "utilization",
        "delta",
        "is_complete",
        "refreshed_at",
    ],
    "booking_daily": ["snapshot_id", "day", "current_specialty", "event", "event_count"],
    "service_performance_monthly": ["month_start", "patients", "performances"],
    "course_progress_monthly": [
        "month_start",
        "performed",
        "cancelled",
        "patients",
        "courses",
        "steps",
    ],
    "patient_flow_monthly": [
        "snapshot_id",
        "month_start",
        "specialty",
        "is_complete",
        "visits",
        "patients",
        "first_visits",
        "repeat_visits",
        "median_gap_days",
    ],
    "result_queue_daily": [
        "snapshot_id",
        "day",
        "current_specialty",
        "study",
        "pending_count",
        "median_age_hours",
        "p90_age_hours",
        "oldest_age_hours",
        "overdue_count",
        "without_result_count",
        "sla_hours",
    ],
    "result_turnaround_monthly": [
        "snapshot_id",
        "month_start",
        "current_specialty",
        "study",
        "reviewed_count",
        "median_minutes",
        "p90_minutes",
        "within_sla_count",
        "sla_hours",
    ],
}
FILTERS = [
    {
        "id": "period",
        "slug": "period",
        "name": "Период (МСК)",
        "type": "date/all-options",
        "default": "past1months",
    },
    {
        "id": "specialty",
        "slug": "specialty",
        "name": "Текущая специальность",
        "type": "string/=",
        "sectionId": "string",
    },
]
FILTER_FIELDS = {"period": "month_start", "specialty": "current_specialty"}


class API:
    def __init__(self, base, session=None):
        self.base = base.rstrip("/")
        self.session = session

    def __call__(self, method, path, body=None):
        headers = {"Content-Type": "application/json"}
        if self.session:
            headers["X-Metabase-Session"] = self.session
        request = Request(
            self.base + "/api" + path,
            method=method,
            headers=headers,
            data=json.dumps(body).encode() if body is not None else None,
        )
        try:
            with urlopen(request, timeout=60) as response:
                data = response.read()
        except HTTPError as exc:
            raise RuntimeError(f"{method} /api{path}: HTTP {exc.code}") from None
        return json.loads(data) if data else None

    @contextmanager
    def authenticated(self, email, password, setup_token=None):
        if setup_token:
            session = self(
                "POST",
                "/setup",
                {
                    "token": setup_token,
                    "prefs": {"site_name": "Аналитика клиники", "site_locale": "en"},
                    "user": {
                        "email": email,
                        "password": password,
                        "first_name": "BI",
                        "last_name": "Administrator",
                    },
                },
            )
        else:
            session = self("POST", "/session", {"username": email, "password": password})
        api = API(self.base, session["id"])
        try:
            yield api
        finally:
            api("DELETE", "/session")


def named(items, name):
    matches = [item for item in items if item["name"] == name]
    if len(matches) > 1:
        raise RuntimeError(f"Неоднозначное имя в Metabase: {name}")
    return matches[0] if matches else None


def source(api, password):
    details = {
        "dbname": "clinic_bi",
        "host": "db",
        "port": 5432,
        "user": "bi_reader",
        "password": password,
        "ssl": False,
        "schema-filters-type": "inclusion",
        "schema-filters-patterns": "analytics",
    }
    databases = api("GET", "/database?include_stubs=true")["data"]
    db = named(databases, SOURCE)
    if len(databases) != int(db is not None):
        raise RuntimeError(
            "Обнаружен посторонний источник. Нужна отдельная установка без Sample Database."
        )

    sync_on_drift = db is not None
    if db:
        stored = api("GET", f"/database/{db['id']}")
        config = {k: v for k, v in stored["details"].items() if k != "password"}
        if stored["engine"] != "postgres" or config != {
            k: v for k, v in details.items() if k != "password"
        }:
            raise RuntimeError(
                "Конфигурация существующего источника отличается; изменения не внесены."
            )
    else:
        db = api("POST", "/database", {"name": SOURCE, "engine": "postgres", "details": details})

    if not api(
        "POST", "/database/validate", {"details": {"engine": "postgres", "details": details}}
    )["valid"]:
        raise RuntimeError("Metabase не может подключиться к clinic_bi под bi_reader.")

    deadline = time.monotonic() + 120
    while True:
        tables = api("GET", f"/database/{db['id']}/metadata?remove_inactive=true")["tables"]
        if any(t["schema"] != "analytics" or t["name"] not in ALLOWED for t in tables):
            raise RuntimeError("Источник содержит непредусмотренные таблицы.")

        fields = {t["name"]: {f["name"]: f["id"] for f in t["fields"]} for t in tables}
        drift = {
            t: sorted(set(cols) ^ fields.get(t, {}).keys())
            for t, cols in ALLOWED.items()
            if set(cols) != fields.get(t, {}).keys()
        }

        if not drift:
            break
        if sync_on_drift:
            api("POST", f"/database/{db['id']}/sync_schema")
            sync_on_drift = False
        if time.monotonic() >= deadline:
            raise RuntimeError(f"Metabase не синхронизировал курируемые витрины: {drift}")
        time.sleep(1)

    probe = (
        "SELECT EXISTS (SELECT 1 FROM analytics.clinic_monthly), "
        "EXISTS (SELECT 1 FROM analytics.snapshot)"
    )
    result = api(
        "POST", "/dataset", {"database": db["id"], "type": "native", "native": {"query": probe}}
    )
    if result["status"] != "completed" or not all(result["data"]["rows"][0]):
        raise RuntimeError(
            "Сохранённое подключение Metabase не может прочитать курируемые витрины."
        )
    return db["id"], fields


def grant_access(api, db_id, group_id, everyone_id, published_id, research_id):
    db, group, everyone = map(str, (db_id, group_id, everyone_id))
    graph = api("GET", "/permissions/graph")
    changes = {}

    for key, access in ((everyone, "no"), (group, "query-builder")):
        old = graph["groups"].get(key, {}).get(db, {})
        if old.get("details", "no") != "no" or old.get("data-model", {"schemas": "none"}) != {
            "schemas": "none"
        }:
            raise RuntimeError("Обнаружены расширенные полномочия группы BI.")
        if old.get("create-queries", "no") != access:
            changes[key] = {db: {"create-queries": access}}

    if changes:
        api("PUT", "/permissions/graph", {"groups": changes, "revision": graph["revision"]})

    graph = api("GET", "/collection/graph")
    changes = {}
    for key, published, research in ((everyone, "none", "none"), (group, "read", "write")):
        wanted = {"root": "none", str(published_id): published, str(research_id): research}
        diff = {k: v for k, v in wanted.items() if graph["groups"].get(key, {}).get(k, "none") != v}
        if diff:
            changes[key] = diff

    if changes:
        api("PUT", "/collection/graph", {"groups": changes, "revision": graph["revision"]})


UTILIZATION = "sum(completed_minutes) / nullif(sum(working_minutes), 0)"
CANCELLATIONS = "sum(cancelled) / nullif(sum(bookings), 0)"
PERCENT = {"column_settings": {'["name","Доля"]': {"number_style": "percent"}}}

STATUSES = """
SELECT v.status AS "Статус", v.bookings AS "Записи"
FROM (
    SELECT sum(booked) AS booked,
           sum(in_progress) AS in_progress,
           sum(completed) AS completed,
           sum(cancelled) AS cancelled
    FROM analytics.clinic_monthly
    WHERE TRUE [[AND {{period}}]] [[AND {{specialty}}]]
) AS t,
LATERAL (
    VALUES ('BOOKED', t.booked),
           ('IN_PROGRESS', t.in_progress),
           ('COMPLETED', t.completed),
           ('CANCELLED', t.cancelled)
) AS v(status, bookings)
ORDER BY "Записи" DESC, "Статус"
"""

SNAPSHOT_SQL = """
SELECT CASE
    WHEN s.refreshed_at IS NULL OR s.status = 'EMPTY' OR s.current_status = 'EMPTY'
        THEN 'Нет данных: пустая публикация'
    ELSE to_char(s.refreshed_at AT TIME ZONE 'Europe/Moscow', 'DD.MM.YYYY HH24:MI')
         || ' МСК' || ' · снимок ' || s.snapshot_id
         || ' · ' || coalesce(s.current_status, s.status)
         || CASE
             WHEN s.stale THEN ' · старше 24 часов ('
                 || greatest(1, round(extract(epoch FROM s.age) / 3600))::int || ' ч)'
             ELSE ' · актуален'
         END
END AS "Состояние снимка"
FROM analytics.snapshot AS s
"""

QUESTIONS = [
    ("Рабочие часы", CLINIC, "scalar", 'sum(working_minutes) / 60 AS "Часы"', "", {}, (0, 0, 6, 3)),
    (
        "Завершённые посещения",
        CLINIC,
        "scalar",
        'sum(completed_count) AS "Посещения"',
        "",
        {},
        (6, 0, 6, 3),
    ),
    (
        "Взвешенная загрузка",
        CLINIC,
        "scalar",
        UTILIZATION + ' AS "Доля"',
        "",
        PERCENT,
        (12, 0, 6, 3),
    ),
    ("Доля отмен", CLINIC, "scalar", CANCELLATIONS + ' AS "Доля"', "", PERCENT, (18, 0, 6, 3)),
    (
        "Часы по месяцам (МСК)",
        CLINIC,
        "line",
        (
            'month_start AS "Месяц", sum(working_minutes) / 60 AS "Рабочие часы", '
            'sum(completed_minutes) / 60 AS "Завершённые часы"'
        ),
        "GROUP BY month_start ORDER BY month_start",
        {"graph.dimensions": ["Месяц"], "graph.metrics": ["Рабочие часы", "Завершённые часы"]},
        (0, 3, 12, 6),
    ),
    (
        "Загрузка по текущей специальности",
        CLINIC,
        "bar",
        'current_specialty AS "Специальность", ' + UTILIZATION + ' AS "Доля"',
        'GROUP BY current_specialty ORDER BY "Доля" DESC NULLS LAST',
        {**PERCENT, "graph.dimensions": ["Специальность"], "graph.metrics": ["Доля"]},
        (12, 3, 12, 6),
    ),
    (
        "Распределение статусов записей",
        CLINIC,
        "bar",
        STATUSES,
        None,
        {"graph.dimensions": ["Статус"], "graph.metrics": ["Записи"]},
        (0, 9, 12, 5),
    ),
    (
        "Последнее обновление снимка (МСК)",
        SNAPSHOT,
        "scalar",
        SNAPSHOT_SQL,
        None,
        {},
        (12, 9, 12, 5),
    ),
]
RETIRED = ("Мощность: исходные агрегаты", "Записи: исходные агрегаты")
NOTES = (
    "Период по умолчанию — последний закрытый месяц; "
    "«Все месяцы» — очистите фильтр «Период (МСК)» (×). "
    "Текущий месяц неполный: смены ещё не отработаны. "
    "Месяц — по Москве; у записи это месяц её начала. "
    "Специальность врача — **текущая**, историческая не восстанавливается. "
    "Загрузка = завершённые минуты / рабочие минуты "
    "(отношение сумм). Доля отмен = отменённые / все записи, не доля неявок. "
    "При нулевом знаменателе процент не определён. "
    "Все карточки читают только `analytics.clinic_monthly` и `analytics.snapshot`; "
    "сырые витрины не используются и не соединяются. "
    "Снимок старше 24 часов устарел; пустая публикация — «нет данных», а не 0."
)


def build_query(db, table, fields, projection, grouping):
    if table == SNAPSHOT:
        return {
            "database": db,
            "type": "native",
            "native": {"query": projection, "template-tags": {}},
        }, []

    def field(column):
        return ["field", fields[table][column], None]

    tags, mappings = {}, []

    for p in FILTERS:
        slug = p["slug"]
        tags[slug] = {
            "id": p["id"],
            "name": slug,
            "display-name": p["name"],
            "type": "dimension",
            "dimension": field(FILTER_FIELDS[slug]),
            "widget-type": p["type"],
        }
        mappings.append({"parameter_id": p["id"], "target": ["dimension", ["template-tag", slug]]})

    sql = (
        f"SELECT {projection} FROM analytics.{table} WHERE TRUE "
        f"[[AND {{{{period}}}}]] [[AND {{{{specialty}}}}]] {grouping}"
        if grouping is not None
        else projection
    )
    return {
        "database": db,
        "type": "native",
        "native": {"query": sql, "template-tags": tags},
    }, mappings


def signature(parameters):
    return sorted((p["id"], p["name"], p["type"], p.get("default")) for p in parameters or [])


def placement(dashcards):
    return {
        c["card_id"]: (
            c["size_x"],
            c["size_y"],
            c["row"],
            c["col"],
            sorted(
                (m["parameter_id"], m["card_id"], json.dumps(m["target"], sort_keys=True))
                for m in c.get("parameter_mappings") or []
            ),
        )
        for c in dashcards
    }


def dashboard(api, db, fields, collection):
    items = api("GET", f"/collection/{collection}/items")["data"]
    cards = [i for i in items if i["model"] == "card"]
    card_names = {c["id"]: c["name"] for c in cards}
    existing = named((i for i in items if i["model"] == "dashboard"), DASHBOARD)
    dash = (
        api("GET", f"/dashboard/{existing['id']}")
        if existing
        else api(
            "POST",
            "/dashboard",
            {
                "name": DASHBOARD,
                "collection_id": collection,
                "description": NOTES,
                "parameters": FILTERS,
            },
        )
    )
    placed = {c["card_id"]: c for c in dash.get("dashcards", [])}
    layout = []
    for title, table, display, projection, grouping, settings, (
        col,
        row,
        width,
        height,
    ) in QUESTIONS:
        query, bindings = build_query(db, table, fields, projection, grouping)
        body = {
            "name": title,
            "collection_id": collection,
            "dataset_query": query,
            "display": display,
            "visualization_settings": settings,
        }
        card = named(cards, title)
        card = (
            (api("PUT", f"/card/{card['id']}", body) or card)
            if card
            else api("POST", "/card", body)
        )
        card_id = card["id"]
        layout.append(
            {
                "id": placed.get(card_id, {}).get("id", -len(layout) - 1),
                "card_id": card_id,
                "size_x": width,
                "size_y": height,
                "row": row,
                "col": col,
                "parameter_mappings": [dict(m, card_id=card_id) for m in bindings],
            }
        )
    layout.append(
        {
            "id": placed.get(None, {}).get("id", -len(layout) - 1),
            "card_id": None,
            "row": 14,
            "col": 0,
            "size_x": 24,
            "size_y": 2,
            "visualization_settings": {"virtual_card": {"display": "text"}, "text": NOTES},
        }
    )
    extra = set(placed) - {c["card_id"] for c in layout}
    if any(card_names.get(cid) not in RETIRED for cid in extra):
        raise RuntimeError("Дашборд был изменён. Пользовательские карточки не удалены.")
    update = {}
    if signature(dash.get("parameters")) != signature(FILTERS):
        update["parameters"] = FILTERS
    if dash.get("description") != NOTES:
        update["description"] = NOTES
    if (
        placement(dash.get("dashcards", [])) != placement(layout)
        or extra
        or not any(
            c["card_id"] is None and c.get("visualization_settings", {}).get("text") == NOTES
            for c in dash.get("dashcards", [])
        )
    ):
        update.update({"dashcards": layout, "tabs": []})
    if update:
        api("PUT", f"/dashboard/{dash['id']}", update)

    for card in cards:
        if card["name"] in RETIRED:
            api("DELETE", f"/card/{card['id']}")
    return dash["id"]


def provision():
    api = API(os.environ["METABASE_URL"])
    admin_password, analyst_password, reader_password = [
        os.environ[k] for k in ("BI_ADMIN_PASSWORD", "BI_ANALYST_PASSWORD", "BI_READER_PASSWORD")
    ]
    if (
        not all((admin_password, analyst_password, reader_password))
        or len({admin_password, analyst_password, reader_password}) != 3
    ):
        raise RuntimeError("Нужны три независимых непустых пароля BI.")
    props = api("GET", "/session/properties")
    if props["version"]["tag"] != "v0.65.7":
        raise RuntimeError("Требуется Metabase v0.65.7.")

    with api.authenticated(ADMIN, admin_password, props.get("setup-token")) as admin:
        settings = admin("GET", "/session/properties")
        if any(
            settings[key]
            for key in (
                "enable-public-sharing",
                "enable-embedding-static",
                "enable-embedding-interactive",
            )
        ):
            raise RuntimeError("Отключите публичный доступ и встраивание этой BI-студии.")

        users = admin("GET", "/user?query=analyst%40clinic.example&status=all")["data"]
        analyst = next((u for u in users if u["email"].lower() == ANALYST), None)
        groups = admin("GET", "/permissions/group")
        group = named(groups, GROUP)
        everyone = next(g["id"] for g in groups if g["magic_group_type"] == "all-internal-users")
        if analyst:
            if not analyst["is_active"] or analyst["is_superuser"] or not group:
                raise RuntimeError(
                    "Существующая учётная запись аналитика не соответствует назначенной роли."
                )
            with api.authenticated(ANALYST, analyst_password) as session:
                member = session("GET", "/user/current")
                if set(member["group_ids"]) != {group["id"], everyone}:
                    raise RuntimeError("Неожиданные группы у учётной записи аналитика.")

        db, fields = source(admin, reader_password)
        collections = [
            c
            for c in admin("GET", "/collection")
            if c.get("location") == "/" and not c.get("personal_owner_id")
        ]
        published, research = [
            named(collections, name) or admin("POST", "/collection", {"name": name})
            for name in (PUBLISHED, RESEARCH)
        ]

        if not group:
            group = admin("POST", "/permissions/group", {"name": GROUP})
        grant_access(admin, db, group["id"], everyone, published["id"], research["id"])
        dashboard_id = dashboard(admin, db, fields, published["id"])
        extra_ids = provision_extra(admin, db, published["id"])

        if not analyst:
            admin(
                "POST",
                "/user",
                {
                    "email": ANALYST,
                    "password": analyst_password,
                    "first_name": "Аналитик",
                    "last_name": "Клиники",
                    "user_group_memberships": [{"id": everyone}, {"id": group["id"]}],
                },
            )

        print(f"{DASHBOARD}: {api.base}/dashboard/{dashboard_id}")
        for name, dashboard_id in zip(
            ("Загрузка врачей", "Запись и отмены", "Поток пациентов", "Очередь результатов и SLA"),
            extra_ids,
        ):
            print(f"{name}: {api.base}/dashboard/{dashboard_id}")


if __name__ == "__main__":
    try:
        provision()
    except (RuntimeError, URLError, TimeoutError, KeyError) as error:
        sys.exit(f"bi-bootstrap: {error}")
