import { Fragment, useEffect, useMemo, useState } from "react";
import { Button, Select as GravitySelect, Skeleton } from "@gravity-ui/uikit";

import { Btn, Empty, Notice } from "../../../shared/ui";
import { local } from "../../../shared/lib";
import { SlotGrid, slotsFor, type SlotPick, type Slot } from "./slot-grid";
import { ScheduleSkeleton } from "./loading";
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

  if (last >= 2 && last <= 4 && (tail < 12 || tail > 14)) return `${value} записи`;

  return `${value} записей`;
}

export function DayBoard({
  children,
  serviceSlots,
  serviceLoading,
  filter,
  onFilter,
  doctors,
  appts,
  schedules,
  schedulesLoading,
  schedulesError,
  pickedStart,
  pickedSchedule,
  patient,
  onSelect,
  locked,
  onPick,
  onReload,
}: {
  children?: React.ReactNode;
  serviceSlots?: Slot[];
  serviceLoading?: boolean;
  filter: { doctor: string; date: string };
  onFilter: (patch: Partial<{ doctor: string; date: string }>) => void;
  doctors: Staff[];
  appts: AppointmentsPage;
  schedules: Schedule[];
  schedulesLoading: boolean;
  schedulesError?: string;
  pickedStart?: string;
  pickedSchedule: string;
  patient?: string;
  onSelect: (appointment: Appointment) => void;
  locked: boolean;
  onPick: (pick: SlotPick) => void;
  onReload: () => void;
}) {
  const error = appts.error || schedulesError;
  const loading = appts.loading || schedulesLoading || serviceLoading;
  const reliable = !error && !loading;
  const slots = useMemo(
    () => reliable ? serviceSlots ?? slotsFor(filter.date, schedules, appts.items) : [],
    [reliable, filter.date, schedules, appts.items, serviceSlots],
  );
  const [clock, setClock] = useState(() => local(new Date().toISOString()));
  useEffect(() => {
    const timer = window.setInterval(() => setClock(local(new Date().toISOString())), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const free = useMemo(() => {
    const inactive = new Set(doctors.filter((d) => d.active === false).map((d) => d.name));
    return slots.filter(
      (slot) =>
        (slot.status === "free" || slot.status === "cancelled") && !inactive.has(slot.doctor),
    );
  }, [slots, doctors]);
  const nearest = free.find((slot) => slot.start >= clock);
  const firstFree = nearest ?? free[0];
  const summary = [
    dayTitle(filter.date),
    reliable ? records(appts.items.length) : "",
    reliable ? `${free.length} свободно` : "",
    reliable && filter.date === clock.slice(0, 10) ? `сейчас ${clock.slice(11)}` : "",
  ].filter(Boolean);

  return (
    <section className="day-board" role="region" aria-label="Доска дня">
      <div className="board-filters">
        <label>
          День расписания (МСК)
          <input
            type="date"
            aria-label="День расписания (МСК)"
            value={filter.date}
            onChange={(e) => onFilter({ date: e.target.value })}
          />
        </label>
        <div>
          Врач расписания
          <GravitySelect
            size="l"
            width="max"
            hasClear
            filterable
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
        </div>
        <Button size="l" onClick={onReload}>
          Перечитать расписание
        </Button>
      </div>

      {children}
      <div className="reg-summary">
        <div className="board-day" role="status" aria-live="polite">
          {summary.map((part, index) => (
            <Fragment key={part}>
              {index > 0 && <span aria-hidden="true">·</span>}
              <span className={index === 0 ? undefined : "now"}>{part}</span>
            </Fragment>
          ))}
          {loading && !error && <Skeleton variant="text" width={188} />}
        </div>
        {loading && !error && <Skeleton size="l" width={210} />}
        {reliable && firstFree && (
          <Button
            size="l"
            view="outlined-action"
            disabled={locked}
            aria-label={
              nearest && appts.items.length
                ? `Ближайшее время: ${firstFree.time}`
                : "Первый свободный слот"
            }
            onClick={() => onPick(firstFree)}
          >
            {nearest && appts.items.length ? "Ближайшее время" : "Первый свободный слот"} ·{" "}
            {firstFree.time}
          </Button>
        )}
      </div>
      {error && (
        <div className="board-error">
          <Notice error={error} />
          <Btn onClick={onReload}>Повторить</Btn>
        </div>
      )}
      {loading && !error && <ScheduleSkeleton single={Boolean(filter.doctor)} />}
      {!loading && !error && slots.length === 0 && (
        <Empty
          title="На этот день нет слотов"
          description={serviceSlots
            ? "Нет подходящего времени. Проверьте допуск врача, длительность и сроки курса или выберите другой день."
            : "Проверьте рабочие интервалы врача и выбранный день."}
          action={{ label: "Перечитать", onClick: onReload }}
        />
      )}
      {reliable && slots.length > 0 && !appts.items.length && <p>Записей нет</p>}
      {reliable && slots.length > 0 && (
        <SlotGrid
          slots={slots}
          doctors={doctors}
          pickedStart={pickedStart}
          pickedSchedule={pickedSchedule}
          patient={patient}
          onSelect={onSelect}
          locked={locked}
          onPick={onPick}
        />
      )}
    </section>
  );
}
