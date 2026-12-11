import { useEffect } from "react";
import { Button, Label } from "@gravity-ui/uikit";
import { useNavigate } from "@tanstack/react-router";
import type { Domain } from "effector";
import { useUnit } from "effector-react";

import {
  appointmentApi,
  appointmentStatusTheme,
  isBooked,
  isInProgress,
} from "../../../entities/appointment";
import { useLiveList, useLiveRead } from "../../../features";
import { api } from "../../../shared/api";
import { useFactoryInstance } from "../../../shared/effector/factories";
import { $session, bounds, fmt, statusLabel, today, useRead } from "../../../shared/lib";
import { Meta, Table } from "../../../shared/ui";
import { createCabinetPageModel, type CabinetPageDeps } from "../model";
import styles from "../cabinet.module.css";
import { Profile, Section } from "./cards";
import { ROLE_PATHS } from "./roles";

const DAY_FORMAT = new Intl.DateTimeFormat("ru-RU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "Europe/Moscow",
});

const CABINET_DEPS: CabinetPageDeps = { appointments: appointmentApi };

const createCabinetModel = (domain: Domain) => createCabinetPageModel(domain, CABINET_DEPS);

export function CabinetPage() {
  const session = useUnit($session);
  const nav = useNavigate();
  const model = useFactoryInstance(createCabinetModel);
  const [gate, dayItems, dayPending, dayError, dayHasNext, reloadDay, revision, refreshQueue] =
    useUnit([
      model.gate,
      model.appointments.$items,
      model.appointments.$isPending,
      model.appointments.$error,
      model.appointments.$hasNext,
      model.appointments.reload,
      model.$revision,
      model.touch,
    ]);
  const staff = session?.staff;
  const role = staff?.role ?? "";
  const doctor = role === "doctor" ? (staff?.name ?? "") : "";

  const day = today();
  const dayLabel = DAY_FORMAT.format(new Date(`${day}T12:00:00+03:00`));
  const appointments = {
    items: dayItems ?? [],
    loading: dayPending,
    error: dayError?.message,
    reload: reloadDay,
    hasNext: dayHasNext,
  };
  const queue = useLiveList({
    load: api.resultQueue,
    query: doctor ? {} : null,
    revision,
  });

  const dayFilter =
    role === "doctor" ? (doctor ? { doctor } : null) : role === "registrar" ? {} : null;
  const dayStats = useRead(
    dayFilter === null ? null : JSON.stringify(["cabinet-day", day, dayFilter, revision]),
    (signal) => api.appointments({ ...bounds(day), ...dayFilter, pageSize: 1 }, signal),
  );
  const dayTotal = dayStats.data?.totalCount;

  const shifts = useLiveList({
    load: api.schedules,
    query:
      role === "doctor"
        ? doctor
          ? { doctor, ...bounds(day) }
          : null
        : role === "registrar"
          ? { ...bounds(day) }
          : null,
    revision,
  });
  const publication = useLiveRead(
    role === "admin" ? "cabinet-publication" : null,
    api.analyticsStatus,
    revision,
  );

  const openWorkplace = () => void nav({ to: ROLE_PATHS[role] ?? "/" });
  const refreshDay = () => {
    reloadDay();
    dayStats.refresh();
  };

  useEffect(() => {
    gate({ doctor, date: day });
  }, [gate, doctor, day]);

  useEffect(() => {
    if (!session) void nav({ to: "/login", replace: true });
  }, [session, nav]);

  if (!session || !staff) return null;

  const intervals = doctor
    ? shifts.items
        .filter((item) => item.startsAt && item.endsAt)
        .sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""))
        .map((item) => `${fmt(item.startsAt).slice(11)}–${fmt(item.endsAt).slice(11)}`)
    : [];

  const appointmentRows = appointments.items.map((row) => [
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
    appointments.items.find((row) => isInProgress(row.status)) ??
    appointments.items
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
                {dayStats.error && (
                  <p role="alert" className="error">
                    {dayStats.error}
                  </p>
                )}
                <dl className={styles.facts}>
                  <div>
                    <dt>Сегодня</dt>
                    <dd>
                      {dayStats.loading ? (
                        "Загрузка…"
                      ) : dayTotal !== undefined ? (
                        <>
                          <b>{dayTotal}</b>{" "}
                          {doctor ? "записей в моём расписании" : "записей в клинике"}
                        </>
                      ) : doctor && !appointments.error && !appointments.loading ? (
                        <span>
                          на странице <b>{appointments.items.length}</b>, итог неизвестен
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
                          ) : appointments.hasNext ? (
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
                  <Button view="flat" size="s" onClick={refreshDay}>
                    Обновить
                  </Button>
                }
              >
                {appointments.error && appointments.items.length > 0 && (
                  <p role="alert" className="error">
                    {appointments.error}
                  </p>
                )}
                <Table
                  cols={["Время", "Статус"]}
                  rows={appointmentRows}
                  rowKey={(_, index) => appointments.items[index]?.name ?? String(index)}
                  loading={appointments.loading}
                  error={appointments.error}
                  empty="На сегодня записей нет."
                  emptyAction={{ label: "К записям", onClick: openWorkplace }}
                />
                <div className={styles.tableMeta}>
                  <Meta page={1} pageSize={25} hasNext={appointments.hasNext} total={dayTotal} />
                </div>
              </Section>

              <Section
                title="Очередь результатов"
                aside={
                  <Button view="flat" size="s" onClick={refreshQueue}>
                    Обновить
                  </Button>
                }
              >
                {queue.error && queue.items.length > 0 && (
                  <p role="alert" className="error">
                    {queue.error}
                  </p>
                )}
                <Table
                  cols={["Версия", "Результат", "Внесено"]}
                  rows={queueRows}
                  rowKey={(_, index) => queue.items[index]?.name ?? String(index)}
                  loading={queue.loading}
                  error={queue.error}
                  empty="Нерассмотренных результатов нет."
                  emptyAction={{ label: "Обновить", onClick: refreshQueue }}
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
