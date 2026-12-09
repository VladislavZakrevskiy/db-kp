import { useEffect, useState } from "react";
import { Button, Checkbox } from "@gravity-ui/uikit";

import type { Appointment } from "../../../entities/appointment";
import { isBooked, isInProgress } from "../../../entities/appointment";
import { fmt } from "../../../shared/lib";
import {
  Empty,
  Field,
  Notice,
  Pages,
  Panel,
  Table,
  TableSkeleton,
} from "../../../shared/ui";
import { StatusPill } from "../../../shared/ui/controls/StatusPill";

const NARROW = "(max-width: 620px)";

export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia(NARROW).matches,
  );

  useEffect(() => {
    const mql = window.matchMedia(NARROW);
    const onChange = (event: MediaQueryListEvent) => setNarrow(event.matches);
    setNarrow(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return narrow;
}

export type DayAppointments = {
  items: Appointment[];
  loading: boolean;
  error?: string;
  page: number;
  hasNext: boolean;
  next: () => void;
  prev: () => void;
  reload: () => void;
};

export function patientName(appointment?: Appointment): string {
  return appointment?.patientFullName?.trim() || "Пациент не указан";
}

function order(items: Appointment[]): Appointment[] {
  const rank = (a: Appointment) => (isInProgress(a.status) ? 0 : 1);
  const starts = (a: Appointment) => Date.parse(a.startsAt ?? "") || 0;
  return [...items].sort((a, b) => rank(a) - rank(b) || starts(a) - starts(b));
}

function Actions({
  appointment: r,
  onStart,
  onOpenPatient,
}: {
  appointment: Appointment;
  onStart: (appointment: Appointment) => void;
  onOpenPatient: (patient: string) => void;
}) {
  return (
    <div className="doctor-actions">
      {(isBooked(r.status) || isInProgress(r.status)) && (
        <Button
          size="s"
          view="outlined"
          aria-label={`Открыть карту по записи на ${fmt(r.startsAt)}`}
          disabled={!r.patient}
          onClick={() => {
            if (r.patient) onOpenPatient(r.patient);
          }}
        >
          Открыть карту
        </Button>
      )}
      {isBooked(r.status) && (
        <Button
          size="s"
          view="action"
          aria-label={`Начать приём по записи на ${fmt(r.startsAt)}`}
          onClick={() => onStart(r)}
        >
          Начать приём
        </Button>
      )}
    </div>
  );
}

export type DayProps = {
  date: string;
  appoint: DayAppointments;
  onDate: (date: string) => void;
  onStart: (appointment: Appointment) => void;
  onOpenPatient: (patient: string) => void;
};

export function Day({ date, appoint, onDate, onStart, onOpenPatient }: DayProps) {
  const [openOnly, setOpenOnly] = useState(false);
  const narrow = useNarrow();
  const ordered = order(appoint.items);
  const items = openOnly
    ? ordered.filter((a) => isInProgress(a.status))
    : ordered;
  const empty = openOnly ? "Открытых приёмов нет" : "На этот день записей нет";

  return (
    <Panel kicker="01 · Рабочий день" title="Мои записи">
      <Field
        label="День приёма (МСК)"
        type="date"
        value={date}
        onChange={onDate}
      />

      <div className="day-tools">
        <Checkbox
          checked={openOnly}
          onUpdate={setOpenOnly}
          content="Только открытые"
        />
      </div>
      <Notice error={appoint.error} />
      {!narrow && (
        <Table
          cols={["Начало (МСК)", "Пациент", "Статус", "Действия"]}
          rowKey={(_, index) => items[index]?.name ?? String(index)}
          rows={items.map((r) => [
            fmt(r.startsAt),
            patientName(r),
            <StatusPill entity="appointment" value={r.status ?? ""} />,
            <Actions
              appointment={r}
              onStart={onStart}
              onOpenPatient={onOpenPatient}
            />,
          ])}
          loading={appoint.loading}
          error={appoint.error}
          empty={empty}
          emptyAction={{ label: "Обновить рабочее место", onClick: appoint.reload }}
        />
      )}
      {narrow && items.length === 0 && appoint.loading && (
        <TableSkeleton cols={4} />
      )}
      {narrow && items.length === 0 && !appoint.loading && (
        <Empty
          title={empty}
          action={{
            label: "Обновить рабочее место",
            onClick: appoint.reload,
          }}
        />
      )}
      {narrow && items.length > 0 && (
        <ul className="day-cards">
          {items.map((r) => (
            <li className="doctor-card" key={r.name ?? fmt(r.startsAt)}>
              <div className="doctor-card-head">
                <span className="doctor-card-time">{fmt(r.startsAt)}</span>
                <StatusPill entity="appointment" value={r.status ?? ""} />
              </div>
              <p className="doctor-card-patient">{patientName(r)}</p>
              <Actions
                appointment={r}
                onStart={onStart}
                onOpenPatient={onOpenPatient}
              />
            </li>
          ))}
        </ul>
      )}
      <Pages p={appoint} />
    </Panel>
  );
}
