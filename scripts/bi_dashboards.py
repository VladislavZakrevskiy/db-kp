from __future__ import annotations


def _named(items, name):
    matches = [item for item in items if item["name"] == name]
    if len(matches) > 1:
        raise RuntimeError(f"Неоднозначное имя в Metabase: {name}")
    return matches[0] if matches else None


def _query(db: int, sql: str) -> dict:
    return {"database": db, "type": "native", "native": {"query": sql, "template-tags": {}}}


SPECS = [
    (
        "Загрузка врачей",
        "D2: месяц × врач; только врачи, имена — административный контур.",
        [
            (
                "Загрузка врачей по месяцам",
                (
                    "SELECT to_char(month_start, 'YYYY-MM') AS \"Месяц\", "
                    'doctor_name AS "Врач", '
                    'current_specialty AS "Специальность", '
                    'round(working_minutes / 60.0, 1) AS "Рабочие часы", '
                    'completed_count AS "Приёмы", '
                    'round(100 * completed_minutes / nullif(working_minutes, 0), 1) AS "Загрузка, %" '
                    "FROM analytics.doctor_monthly "
                    'ORDER BY month_start DESC, "Загрузка, %" DESC NULLS LAST'
                ),
                12,
                7,
            )
        ],
    ),
    (
        "Запись и отмены",
        "D3: события записи по дням; отмена не равна неявке.",
        [
            (
                "События записи за 30 дней",
                (
                    "SELECT to_char(day, 'DD.MM.YYYY') AS \"День\", "
                    'current_specialty AS "Специальность", '
                    'event AS "Событие", '
                    'event_count AS "Количество" '
                    "FROM analytics.booking_daily "
                    "WHERE day BETWEEN (now() AT TIME ZONE 'Europe/Moscow')::date - 29 "
                    "AND (now() AT TIME ZONE 'Europe/Moscow')::date "
                    "ORDER BY day DESC, event"
                ),
                12,
                7,
            )
        ],
    ),
    (
        "Поток пациентов",
        "D4: агрегаты без пациентских строк; ячейки меньше пяти пациентов подавлены.",
        [
            (
                "Новые и повторные визиты",
                (
                    "SELECT to_char(month_start, 'YYYY-MM') AS \"Месяц\", "
                    'specialty AS "Специальность", '
                    'patients AS "Пациенты", '
                    'visits AS "Визиты", '
                    'first_visits AS "Новые", '
                    'repeat_visits AS "Повторные", '
                    'round(median_gap_days, 1) AS "Интервал, дн" '
                    "FROM analytics.patient_flow_monthly "
                    "ORDER BY month_start DESC, specialty"
                ),
                12,
                7,
            )
        ],
    ),
    (
        "Очередь результатов и SLA",
        "D5: as-of снимок очереди и сроки заключений; без текстов результатов.",
        [
            (
                "Очередь результатов",
                (
                    "SELECT to_char(day, 'DD.MM.YYYY') AS \"День\", "
                    'current_specialty AS "Специальность", '
                    'study AS "Исследование", '
                    'pending_count AS "В очереди", '
                    'round(median_age_hours, 1) AS "Медиана, ч", '
                    'round(p90_age_hours, 1) AS "p90, ч", '
                    'overdue_count AS "Просрочено", '
                    'without_result_count AS "Без результата" '
                    "FROM analytics.result_queue_daily "
                    "ORDER BY day DESC, pending_count DESC"
                ),
                12,
                7,
            ),
            (
                "Сроки заключений",
                (
                    "SELECT to_char(month_start, 'YYYY-MM') AS \"Месяц\", "
                    'current_specialty AS "Специальность", '
                    'study AS "Исследование", '
                    'reviewed_count AS "Заключений", '
                    'round(median_minutes / 60.0, 1) AS "Медиана, ч", '
                    'round(p90_minutes / 60.0, 1) AS "p90, ч", '
                    'within_sla_count AS "В SLA" '
                    "FROM analytics.result_turnaround_monthly "
                    "ORDER BY month_start DESC, study"
                ),
                12,
                7,
            ),
        ],
    ),
]


def provision_extra(api, db: int, collection: int) -> list[int]:
    items = api("GET", f"/collection/{collection}/items")["data"]
    existing_dashboards = [item for item in items if item["model"] == "dashboard"]
    existing_cards = [item for item in items if item["model"] == "card"]
    result = []

    for name, description, cards in SPECS:
        dash = _named(existing_dashboards, name)
        dash = (
            api("GET", f"/dashboard/{dash['id']}")
            if dash
            else api(
                "POST",
                "/dashboard",
                {
                    "name": name,
                    "collection_id": collection,
                    "description": description,
                    "parameters": [],
                    "tabs": [],
                },
            )
        )

        layout = []
        for index, (card_name, sql, width, height) in enumerate(cards):
            body = {
                "name": card_name,
                "collection_id": collection,
                "dataset_query": _query(db, sql),
                "display": "table",
                "visualization_settings": {},
            }
            card = _named(existing_cards, card_name)
            card = (
                (api("PUT", f"/card/{card['id']}", body) or card)
                if card
                else api("POST", "/card", body)
            )
            layout.append(
                {
                    "id": -index - 1,
                    "card_id": card["id"],
                    "row": index * height,
                    "col": 0,
                    "size_x": width,
                    "size_y": height,
                    "parameter_mappings": [],
                }
            )

        api(
            "PUT",
            f"/dashboard/{dash['id']}",
            {
                "description": description,
                "parameters": [],
                "dashcards": layout,
                "tabs": [],
            },
        )

        result.append(dash["id"])
    return result
