import { Button, Label } from "@gravity-ui/uikit";
import { useNavigate } from "@tanstack/react-router";
import { useUnit } from "effector-react";

import {
  appointmentStatusTheme,
  isBooked,
  isInProgress,
} from "../../../entities/appointment";
import { useLiveList } from "../../../shared/lib/live";
import { api } from "../../../shared/api";
import { $session, bounds, fmt, isRole, statusLabel, today, useRead } from "../../../shared/lib";
import { Meta, Table } from "../../../shared/ui";
import styles from "../cabinet.module.css";
import { Profile, Section } from "./cards";

const DAY_FORMAT = new Intl.DateTimeFormat("ru-RU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "Europe/Moscow",
});

export function CabinetPage() {
  const session = useUnit($session);
  const nav = useNavigate();
  const staff = session?.staff;
  const role = staff?.role ?? "";
  const doctor = role === "doctor" ? (staff?.name ?? "") : "";

  const day = today();
  const dayLabel = DAY_FORMAT.format(new Date(`${day}T12:00:00+03:00`));
  const dayFilter = doctor ? { doctor, ...bounds(day) } : role === "registrar" ? bounds(day) : null;
  const appointments = useRead(dayFilter && JSON.stringify(dayFilter), (signal) =>
    api.appointments({ ...dayFilter, pageSize: doctor ? 25 : 1 }, signal),
  );
  const dayTotal = appointments.data?.totalCount;
  const rows = appointments.data?.items ?? [];
  const hasNext = Boolean(appointments.data?.nextPageToken);
  const queue = useLiveList({ load: api.resultQueue, query: doctor ? {} : null });
  const shifts = useLiveList({ load: api.schedules, query: dayFilter });
  const publication = useRead(role === "admin" ? "cabinet-publication" : null, api.analyticsStatus);

  const openWorkplace = () => void nav({ to: isRole(role) ? `/${role}` : "/" });
  if (!session || !staff) return null;

  const intervals = doctor
    ? shifts.items
        .filter((item) => item.startsAt && item.endsAt)
        .sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""))
        .map((item) => `${fmt(item.startsAt).slice(11)}–${fmt(item.endsAt).slice(11)}`)
    : [];

  const appointmentRows = rows.map((row) => [
    `${fmt(row.startsAt).slice(11)}–${fmt(row.endsAt).slice(11)}`,
    <Label size="s" theme={appointmentStatusTheme(row.status)}>
      {statusLabel(row.status)}
    </Label>,
  ]);
  const queueRows = queue.items.map((row) => [
    row.version ?? "—",
    <span>
      {(row.resultText ?? "").slice(0, 90)}
      {(row.resultText ?? "").length > 90 ? "…" : ""}
    </span>,
    fmt(row.enteredAt),
  ]);

  const now = Date.now();
  const next =
    rows.find((row) => isInProgress(row.status)) ??
    rows
      .filter((row) => isBooked(row.status) && row.startsAt && Date.parse(row.startsAt) >= now)
      .sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""))[0];
  const openAdmin = (section: "snapshots" | "analytics") =>
    void nav({ to: "/admin/$section", params: { section } });

  const shift = role === "admin" ? publication : shifts;
  return (
    <div className={styles.cabinet}>
      <div className={styles.heading}>
        <h1>Личный кабинет</h1>
        <Button view="action" size="l" onClick={openWorkplace}>
          {role === "registrar"
            ? "Открыть расписание"
            : role === "admin"
              ? "К сотрудникам"
              : "Открыть рабочее место"}
        </Button>
      </div>
      <div className={styles.columns}>
        <Profile staff={staff} />
        <div>
          <Section
            title={role === "admin" ? "Витрины" : "Смена сегодня"}
            aside={<span className={styles.date}>{dayLabel} · МСК</span>}
          >
            {shift.error ? (
              <p role="alert" className="error">
                {shift.error}
              </p>
            ) : shift.loading ? (
              <p role="status">Загрузка…</p>
            ) : role === "admin" ? (
              <p>
                {publication.data?.refreshedAt
                  ? `Последняя публикация: ${fmt(publication.data.refreshedAt)}`
                  : "Витрины не публиковались"}
              </p>
            ) : doctor ? (
              <p className={styles.name}>{intervals.join(", ") || "Смена не опубликована"}</p>
            ) : (
              <p>
                Интервалов смен: <b>{shifts.total ?? shifts.items.length}</b>
                {shifts.total === undefined && shifts.hasNext && " на странице"}
              </p>
            )}
            {role === "admin" ? (
              <div className={styles.actions}>
                <Button view="outlined" onClick={() => openAdmin("snapshots")}>
                  К витринам
                </Button>
                <Button view="flat" onClick={() => openAdmin("analytics")}>
                  Открыть аналитику
                </Button>
              </div>
            ) : (
              <>
                {!doctor && appointments.error && (
                  <p role="alert" className="error">
                    {appointments.error}
                  </p>
                )}
                <dl className={styles.facts}>
                  <div>
                    <dt>Сегодня</dt>
                    <dd>
                      {appointments.loading ? (
                        "Загрузка…"
                      ) : dayTotal !== undefined ? (
                        <>
                          <b>{dayTotal}</b>{" "}
                          {doctor ? "записей в моём расписании" : "записей в клинике"}
                        </>
                      ) : doctor && !appointments.error ? (
                        <span>
                          на странице <b>{rows.length}</b>, итог неизвестен
                        </span>
                      ) : (
                        "Итог неизвестен"
                      )}
                    </dd>
                  </div>
                  {doctor && (
                    <>
                      <div>
                        <dt>Очередь результатов</dt>
                        <dd>
                          {queue.loading ? (
                            "Загрузка…"
                          ) : queue.error ? (
                            "Не загружена"
                          ) : (
                            <>
                              <b>{queue.total ?? queue.items.length}</b>
                              {queue.total === undefined && " на странице"}
                            </>
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Ближайшая запись</dt>
                        <dd>
                          {appointments.loading ? (
                            "Загрузка…"
                          ) : appointments.error ? (
                            "Не загружена"
                          ) : next?.startsAt ? (
                            <>
                              <b>{fmt(next.startsAt).slice(11)}</b> · {statusLabel(next.status)}
                            </>
                          ) : hasNext ? (
                            "Нет на странице"
                          ) : (
                            "Нет запланированных"
                          )}
                        </dd>
                      </div>
                    </>
                  )}
                </dl>
              </>
            )}
          </Section>
          {doctor && (
            <>
              <Section
                title="Записи на сегодня"
                aside={
                  <Button view="flat" size="s" onClick={appointments.refresh}>
                    Обновить
                  </Button>
                }
              >
                <Table
                  cols={["Время", "Статус"]}
                  rows={appointmentRows}
                  rowKey={(_, index) => rows[index]?.name ?? String(index)}
                  loading={appointments.loading}
                  error={appointments.error}
                  empty="На сегодня записей нет."
                  emptyAction={{ label: "К записям", onClick: openWorkplace }}
                />
                <div className={styles.tableMeta}>
                  <Meta page={1} pageSize={25} hasNext={hasNext} total={dayTotal} />
                </div>
              </Section>

              <Section
                title="Очередь результатов"
                aside={
                  <Button view="flat" size="s" onClick={queue.reload}>
                    Обновить
                  </Button>
                }
              >
                <Table
                  cols={["Версия", "Результат", "Внесено"]}
                  rows={queueRows}
                  rowKey={(_, index) => queue.items[index]?.name ?? String(index)}
                  loading={queue.loading}
                  error={queue.error}
                  empty="Нерассмотренных результатов нет."
                  emptyAction={{ label: "Обновить", onClick: queue.reload }}
                />
                <div className={styles.tableMeta}>
                  <Meta
                    page={queue.page}
                    pageSize={25}
                    hasNext={queue.hasNext}
                    total={queue.total}
                  />
                </div>
              </Section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
