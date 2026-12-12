import { Button, Checkbox } from "@gravity-ui/uikit";
import { useState } from "react";

import { type Appointment, isBooked, isInProgress } from "../../../entities/appointment";
import { fmt, today } from "../../../shared/lib";
import { Field, Notice, Pages } from "../../../shared/ui";
import { StatusPill } from "../../../shared/ui/controls/StatusPill";
import { ListSkeleton } from "./loading";

export function patientName(appointment?: Appointment): string {
  return appointment?.patientFullName?.trim() || "Пациент не указан";
}

type DayProps = {
  date: string;
  appoint: {
    items: Appointment[];
    loading: boolean;
    error?: string;
    page: number;
    hasNext: boolean;
    next: () => void;
    prev: () => void;
  };
  selected?: string;
  resuming?: string;
  onDate: (date: string) => void;
  onStart: (appointment: Appointment) => void;
  onResume: (appointment: Appointment) => void;
  onOpenPatient: (patient: string) => void;
};

export function Day({
  date,
  appoint,
  selected,
  resuming,
  onDate,
  onStart,
  onResume,
  onOpenPatient,
}: DayProps) {
  const [openOnly, setOpenOnly] = useState(false);
  const items = appoint.items
    .filter((a) => !openOnly || isInProgress(a.status))
    .sort((a, b) => Date.parse(a.startsAt ?? "") - Date.parse(b.startsAt ?? ""));

  return (
    <section aria-label="Мои записи">
      <div className="dr-date">
        <Field
          label="День приёма (МСК)"
          type="date"
          value={date}
          onChange={(v) => onDate(v || today())}
        />
        <Button size="l" onClick={() => onDate(today())}>
          Сегодня
        </Button>
      </div>
      <Checkbox checked={openOnly} onUpdate={setOpenOnly} content="Только открытые" />
      <Notice error={appoint.error} />
      {appoint.loading && <ListSkeleton />}
      {!appoint.loading && !appoint.error && !items.length && (
        <p>{openOnly ? "Открытых приёмов нет" : "На этот день записей нет"}</p>
      )}
      <ul className="dr-list" hidden={appoint.loading}>
        {items.map((r) => (
          <li key={r.name} aria-current={selected && selected === r.name ? true : undefined}>
            <div className="dr-row">
              <time dateTime={r.startsAt}>{fmt(r.startsAt).slice(11)}</time>
              <StatusPill entity="appointment" value={r.status ?? ""} />
            </div>
            <strong>{r.patient ? patientName(r) : "Запись без карты"}</strong>
            {r.service && (
              <span>
                {r.service.displayName || r.service.code}
                {r.service.ordinal ? ` · шаг ${r.service.ordinal}` : ""}
              </span>
            )}
            {!r.patient && isBooked(r.status) && <span>Нужна сверка карты в регистратуре</span>}
            {r.patient && (isBooked(r.status) || isInProgress(r.status)) && (
              <div className="dr-actions">
                {isBooked(r.status) ? (
                  <Button
                    view="action"
                    aria-label={`Начать приём по записи на ${fmt(r.startsAt)}`}
                    onClick={() => onStart(r)}
                  >
                    Начать приём
                  </Button>
                ) : (
                  <Button
                    view="outlined-action"
                    loading={Boolean(resuming && resuming === r.name)}
                    disabled={Boolean(resuming)}
                    onClick={() => onResume(r)}
                  >
                    Продолжить приём
                  </Button>
                )}
                <Button
                  view="flat"
                  aria-label={`Открыть карту по записи на ${fmt(r.startsAt)}`}
                  onClick={() => r.patient && onOpenPatient(r.patient)}
                >
                  Карта
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <Pages p={appoint} />
    </section>
  );
}
