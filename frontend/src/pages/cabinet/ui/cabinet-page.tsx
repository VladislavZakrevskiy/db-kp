import { useEffect } from "react";
import { Button, Label } from "@gravity-ui/uikit";
import { ShieldCheck } from "@gravity-ui/icons";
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
import {
  $session,
  bounds,
  fmt,
  signedOut,
  statusLabel,
  today,
  useRead,
} from "../../../shared/lib";
import { Meta, Table } from "../../../shared/ui";
import { createCabinetPageModel, type CabinetPageDeps } from "../model";
import styles from "../cabinet.module.css";
import {
  CabinetCard,
  ProfileCard,
  QuickActions,
  ShiftCard,
} from "./cards";
import { ROLE_NAMES, ROLE_PATHS } from "./roles";

const DAY_FORMAT = new Intl.DateTimeFormat("ru-RU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "Europe/Moscow",
});

function greeting() {
  const hour = Number(
    new Intl.DateTimeFormat("ru-RU", {
      timeZone: "Europe/Moscow",
      hour: "2-digit",
      hour12: false,
    }).format(new Date()),
  );

  if (hour < 6) return "Доброй ночи";
  if (hour < 12) return "Доброе утро";
  if (hour < 18) return "Добрый день";
  return "Добрый вечер";
}

const ROLE_HINTS: Record<string, string> = {
  registrar:
    "Запись, перенос и отмена. Каждое действие фиксируется в аудите, а конфликт слота не меняет прежнее время.",
  doctor:
    "Сегодняшние записи, открытый приём и очередь результатов. Полная карта открывается только по действующему основанию.",
  admin:
    "Сотрудники, передача ответственности, аудит и публикация аналитических витрин.",
};

const CABINET_DEPS: CabinetPageDeps = { appointments: appointmentApi };

const createCabinetModel = (domain: Domain) =>
  createCabinetPageModel(domain, CABINET_DEPS);

function Stat({
  cap,
  value,
  note,
}: {
  cap: string;
  value: string | number;
  note: string;
}) {
  return (
    <div className={`${styles.span4} ${styles.stat}`}>
      <span className={styles.cap}>{cap}</span>
      <b>{value}</b>
      <span>{note}</span>
    </div>
  );
}

function SecurityCard({ role }: { role: string }) {
  const nav = useNavigate();

  return (
    <CabinetCard
      title="Безопасность"
      icon={<ShieldCheck width={18} height={18} className={styles.icon} />}
    >
      <dl className={styles.metaList}>
        <div>
          <dt>Сессия</dt>
          <dd>
            <Label theme="success" size="s">
              Сессия активна
            </Label>
          </dd>
        </div>
        <div>
          <dt>Роль</dt>
          <dd>{ROLE_NAMES[role] ?? role}</dd>
        </div>
        <div>
          <dt>Карта пациента</dt>
          <dd>
            {role === "doctor"
              ? "Только по действующему основанию"
              : "Запрещена"}
          </dd>
        </div>
      </dl>

      <div className={styles.cardAction}>
        <Button
          view="outlined"
          size="m"
          onClick={() => {
            signedOut();
            void nav({ to: "/", replace: true });
          }}
        >
          Выйти
        </Button>
      </div>
    </CabinetCard>
  );
}

export function CabinetPage() {
  const session = useUnit($session);
  const nav = useNavigate();
  const model = useFactoryInstance(createCabinetModel);
  const [
    gate,
    dayItems,
    dayPending,
    dayError,
    dayHasNext,
    reloadDay,
    revision,
  ] = useUnit([
    model.gate,
    model.appointments.$items,
    model.appointments.$isPending,
    model.appointments.$error,
    model.appointments.$hasNext,
    model.appointments.reload,
    model.$revision,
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
    dayFilter === null
      ? null
      : JSON.stringify(["cabinet-day", day, dayFilter, revision]),
    (signal) =>
      api.appointments({ ...bounds(day), ...dayFilter, pageSize: 1 }, signal),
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

  const intervals = shifts.items
    .filter((item) => item.startsAt && item.endsAt)
    .sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""))
    .map((item) => `${fmt(item.startsAt).slice(11)}–${fmt(item.endsAt).slice(11)}`);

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

  const next = appointments.items
    .filter((a) => isBooked(a.status) || isInProgress(a.status))
    .sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""))[0];

  return (
    <div>
      <section className={styles.cabinetHero}>
        <div>
          <span className="eyebrow">Личный кабинет</span>
          <h1>{greeting()}.</h1>
          <p>{ROLE_HINTS[role] ?? "Рабочее место сотрудника клиники."}</p>
        </div>
        <div className={styles.cabinetRole}>
          <Label theme="info" size="m">
            {ROLE_NAMES[role] ?? role}
          </Label>
          {staff.specialty && (
            <span className={styles.roleNote}>{staff.specialty}</span>
          )}
          <Button view="action" size="m" onClick={openWorkplace}>
            Открыть рабочее место
          </Button>
        </div>
      </section>

      <div className={styles.cabinetGrid}>
        <Stat
          cap="Сегодня"
          value={doctor ? (dayTotal ?? appointments.items.length) : "—"}
          note={
            doctor
              ? dayTotal === undefined
                ? `на странице ${appointments.items.length}, итог неизвестен`
                : "записей в моём расписании"
              : "сводка доступна в рабочем месте"
          }
        />

        <Stat
          cap="Очередь результатов"
          value={doctor ? (queue.total ?? queue.items.length) : "—"}
          note={
            doctor
              ? queue.total === undefined
                ? `на странице ${queue.items.length}, итог неизвестен`
                : "направлений ждут заключения"
              : "доступно врачу по направлениям"
          }
        />

        <Stat
          cap="Ближайшая запись"
          value={
            next?.startsAt ? fmt(next.startsAt).slice(11) : doctor ? "нет" : "—"
          }
          note={
            next
              ? statusLabel(next.status)
              : doctor
                ? "нет запланированных"
                : "записи врача — в рабочем месте"
          }
        />

        <ProfileCard staff={staff} role={role} />
        <ShiftCard
          role={role}
          dayLabel={dayLabel}
          intervals={intervals}
          dayTotal={dayTotal}
          loading={shifts.loading}
          error={shifts.error ?? publication.error}
          publishedAt={publication.data?.refreshedAt}
          onOpen={openWorkplace}
        />
        <SecurityCard role={role} />
        <QuickActions role={role} />

        {doctor && (
          <>
            <CabinetCard
              title="Записи на сегодня"
              caption={dayLabel}
              className={styles.span8}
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
                rowKey={(_, index) =>
                  appointments.items[index]?.name ?? String(index)
                }
                loading={appointments.loading}
                error={appointments.error}
                empty="На сегодня записей нет."
                emptyAction={{ label: "К записям", onClick: openWorkplace }}
              />
              <div className={styles.tableMeta}>
                <Meta
                  page={1}
                  pageSize={25}
                  hasNext={appointments.hasNext}
                  total={dayTotal}
                />
              </div>
            </CabinetCard>

            <CabinetCard
              title="Очередь результатов"
              className={styles.span12}
              aside={
                <Button view="flat" size="s" onClick={queue.reload}>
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
            </CabinetCard>
          </>
        )}

        {role !== "doctor" && (
          <CabinetCard title="Что дальше" className={styles.span12}>
            <p className={styles.note}>
              {role === "admin"
                ? "В рабочем месте доступны сотрудники, передача ответственности, технический аудит и публикация витрин. Личный кабинет не дублирует управление — он показывает профиль и состояние доступа."
                : "В рабочем месте доступны поиск пациента, расписание и запись. Личный кабинет показывает профиль и состояние доступа, чтобы не смешивать личные и рабочие действия."}
            </p>
          </CabinetCard>
        )}
      </div>
    </div>
  );
}
