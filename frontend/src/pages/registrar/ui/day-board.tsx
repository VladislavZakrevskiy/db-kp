import { Fragment, useMemo } from "react";
import { Select as GravitySelect } from "@gravity-ui/uikit";

import { Btn, Empty, Field, Notice } from "../../../shared/ui";
import { today } from "../../../shared/lib";
import { SlotGrid, slotsFor, type SlotPick } from "./slot-grid";
import type { Appointment, Schedule, Staff } from "./types";

type AppointmentsPage = {
  items: Appointment[];
  loading: boolean;
  error?: string;
};

function dayTitle(day: string) {
  const date = new Date(`${day}T12:00:00+03:00`);
  if (Number.isNaN(+date)) return day;

  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    timeZone: "Europe/Moscow",
  }).format(date);
}

function records(value: number) {
  const last = value % 10;
  const tail = value % 100;
  if (last === 1 && tail !== 11) return `${value} запись`;

  if (last >= 2 && last <= 4 && (tail < 12 || tail > 14))
    return `${value} записи`;

  return `${value} записей`;
}

function nowClock() {
  return new Intl.DateTimeFormat("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  }).format(new Date());
}

export function DayBoard({
  filter,
  onFilter,
  doctors,
  appts,
  schedules,
  schedulesLoading,
  schedulesError,
  pickedStart,
  onPick,
  onReload,
}: {
  filter: { doctor: string; date: string };
  onFilter: (patch: Partial<{ doctor: string; date: string }>) => void;
  doctors: Staff[];
  appts: AppointmentsPage;
  schedules: Schedule[];
  schedulesLoading: boolean;
  schedulesError?: string;
  pickedStart?: string;
  onPick: (pick: SlotPick) => void;
  onReload: () => void;
}) {
  const slots = useMemo(
    () => slotsFor(filter.date, schedules, appts.items),
    [filter.date, schedules, appts.items],
  );
  const free = slots.filter((slot) => slot.status === "free");
  const firstFree = free[0];
  const error = appts.error || schedulesError;
  const loading = appts.loading || schedulesLoading;
  const reliable = !error && !loading;
  const summary = [
    dayTitle(filter.date),
    reliable ? records(appts.items.length) : "",
    reliable ? `${free.length} свободно` : "",
    reliable && filter.date === today() ? `сейчас ${nowClock()}` : "",
  ].filter(Boolean);

  return (
    <section className="day-board" role="region" aria-label="Доска дня">
      <div className="board-filters">
        <Field
          label="День расписания (МСК)"
          type="date"
          value={filter.date}
          onChange={(date) => onFilter({ date })}
        />
        <GravitySelect
          size="l"
          width="max"
          hasClear
          label="Врач расписания"
          aria-label="Врач расписания"
          placeholder="Все врачи"
          value={filter.doctor ? [filter.doctor] : []}
          onUpdate={(value) => onFilter({ doctor: value[0] ?? "" })}
          options={doctors.map((s) => ({
            value: s.name ?? "",
            content: `${s.fullName} · ${s.specialty}${s.active ? "" : " (отключён)"}`,
            disabled: s.active === false,
          }))}
        />
        <div className="actions">
          <Btn onClick={onReload}>Перечитать расписание</Btn>
        </div>
      </div>

      <p className="board-day" role="status" aria-live="polite">
        {summary.map((part, index) => (
          <Fragment key={part}>
            {index > 0 && <span aria-hidden="true">·</span>}
            <span className={index === 0 ? undefined : "now"}>{part}</span>
          </Fragment>
        ))}
      </p>
      {error && (
        <div className="board-error">
          <Notice error={error} />
          <Btn onClick={onReload}>Повторить</Btn>
        </div>
      )}
      {loading && !error && (
        <p className="hint" role="status">
          Загрузка дня…
        </p>
      )}
      {!loading && !error && slots.length === 0 && (
        <Empty
          title="На этот день нет слотов"
          description="Проверьте рабочие интервалы врача и выбранный день."
          action={{ label: "Перечитать", onClick: onReload }}
        />
      )}
      {!error && slots.length > 0 && appts.items.length === 0 && (
        <div className="board-empty">
          <span>Записей нет</span>
          {firstFree ? (
            <Btn onClick={() => onPick(firstFree)}>Первый свободный слот</Btn>
          ) : (
            <Btn onClick={onReload}>Перечитать</Btn>
          )}
        </div>
      )}
      {!error && slots.length > 0 && (
        <SlotGrid
          slots={slots}
          doctors={doctors}
          pickedStart={pickedStart}
          onPick={onPick}
        />
      )}
    </section>
  );
}
