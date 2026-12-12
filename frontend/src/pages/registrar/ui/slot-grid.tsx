import { useMemo, useState, type KeyboardEvent } from "react";

import { isBooked, isCancelled, isInProgress } from "../../../entities/appointment";
import { local } from "../../../shared/lib";
import type { Appointment, Schedule, Staff } from "./types";

const STEP = 30;
const pad = (value: number) => String(value).padStart(2, "0");

const minutes = (iso: string) => {
  const value = local(iso);
  return Number(value.slice(11, 13)) * 60 + Number(value.slice(14, 16));
};

const timeAt = (day: string, value: number) =>
  `${day}T${pad(Math.floor(value / 60))}:${pad(value % 60)}`;

type SlotStatus = "free" | "busy" | "cancelled" | "live" | "break";

export type Slot = {
  key: string;
  doctor: string;
  schedule: string;
  start: string;
  end: string;
  time: string;
  status: SlotStatus;
  appointment?: Appointment;
  patient?: string;
};

export type SlotPick = { start: string; end: string; schedule: string };

function statusOf(appointment: Appointment): SlotStatus {
  if (isCancelled(appointment.status)) return "cancelled";
  if (isInProgress(appointment.status)) return "live";
  return "busy";
}

export function slotsFor(day: string, schedules: Schedule[], appointments: Appointment[]): Slot[] {
  const groups = new Map<string, Schedule[]>();

  for (const schedule of schedules) {
    if (local(schedule.startsAt ?? "").slice(0, 10) !== day) continue;
    const doctor = schedule.doctor ?? "";
    const list = groups.get(doctor);
    if (list) list.push(schedule);
    else groups.set(doctor, [schedule]);
  }

  const slots: Slot[] = [];
  const visits = new Map<string, { start: string; end: string; item: Appointment }[]>();
  for (const item of appointments) {
    const doctor = item.doctor ?? "";
    const list = visits.get(doctor) ?? [];
    list.push({ start: local(item.startsAt), end: local(item.endsAt), item });
    visits.set(doctor, list);
  }

  for (const [doctor, list] of groups) {
    let cursor: number | null = null;
    const ordered = list.sort((a, b) => minutes(a.startsAt ?? "") - minutes(b.startsAt ?? ""));

    for (const schedule of ordered) {
      const from = minutes(schedule.startsAt ?? "");
      const to = minutes(schedule.endsAt ?? "");

      if (cursor !== null && from > cursor) {
        for (let m = cursor; m < from; m += STEP) {
          const start = timeAt(day, m);
          slots.push({
            key: `${doctor}-${start}-break`,
            doctor,
            schedule: schedule.name ?? "",
            start,
            end: timeAt(day, Math.min(m + STEP, from)),
            time: start.slice(11),
            status: "break",
          });
        }
      }

      for (let m = from; m < to; m += STEP) {
        const start = timeAt(day, m);
        const end = timeAt(day, Math.min(m + STEP, to));
        let appointment: Appointment | undefined;
        for (const visit of visits.get(doctor) ?? []) {
          if (visit.start >= end || visit.end <= start) continue;
          appointment = visit.item;
          if (!isCancelled(appointment.status)) break;
        }

        slots.push({
          key: `${doctor}-${start}`,
          doctor,
          schedule: schedule.name ?? "",
          start,
          end,
          time: start.slice(11),
          status: appointment ? statusOf(appointment) : "free",
          appointment,
          patient: appointment ? appointment.patientName || appointment.patientFullName : undefined,
        });
      }

      cursor = cursor === null ? to : Math.max(cursor, to);
    }
  }

  return slots.sort((a, b) => a.start.localeCompare(b.start) || a.doctor.localeCompare(b.doctor));
}

function slotLabel(slot: Slot): string {
  const who = slot.patient || "занято";
  if (slot.status === "free") return `${slot.time} свободно`;
  if (slot.status === "cancelled") return `${slot.time} ${who} · отменена`;
  if (slot.status === "live") return `${slot.time} ${who} · идёт приём`;
  if (slot.status === "break") return `${slot.time} перерыв`;
  return `${slot.time} ${who}${slot.appointment?.patient ? "" : " · Нужна сверка карты"}`;
}

export function SlotGrid({
  slots,
  doctors,
  pickedStart,
  pickedSchedule,
  onPick,
  onSelect,
  patient,
  locked,
}: {
  slots: Slot[];
  doctors: Staff[];
  pickedStart?: string;
  pickedSchedule: string;
  onPick: (pick: SlotPick) => void;
  onSelect: (appointment: Appointment) => void;
  patient?: string;
  locked: boolean;
}) {
  const [tab, setTab] = useState("");
  const { columns, rows } = useMemo(() => {
    const byTime = new Map<string, Map<string, Slot>>();
    const names = new Set<string>();
    for (const slot of slots) {
      names.add(slot.doctor);
      const row = byTime.get(slot.time) ?? new Map<string, Slot>();
      row.set(slot.doctor, slot);
      byTime.set(slot.time, row);
    }
    const columns = Array.from(names, (name) => ({
      name,
      staff: doctors.find((s) => s.name === name),
    }));
    return { columns, rows: Array.from(byTime) };
  }, [slots, doctors]);
  const active = slots.some((s) => s.key === tab) ? tab : slots[0]?.key;

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const current = event.target as HTMLElement;
    if (!current.hasAttribute("data-slot")) return;
    const nodes = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-slot]"));
    const index = nodes.indexOf(current);
    const previous = event.key === "ArrowUp" || event.key === "ArrowLeft";
    const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
    let next: HTMLElement | undefined;
    if (event.key === "Home") next = nodes[0];
    else if (event.key === "End") next = nodes.at(-1);
    else if (vertical || event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const axis = vertical ? "doctor" : "time";
      const step = previous ? -1 : 1;
      for (let i = index + step; i >= 0 && i < nodes.length; i += step) {
        const node = nodes[i];
        if (node && node.dataset[axis] === current.dataset[axis]) {
          next = node;
          break;
        }
      }
    } else return;
    event.preventDefault();
    next?.focus();
  }

  return (
    <div className="slot-grid" role="group" aria-label="Слоты дня" onKeyDown={navigate}>
      <table aria-label="Расписание врачей по времени">
        <thead>
          <tr>
            <th scope="col">МСК</th>
            {columns.map(({ name, staff }) => (
              <th scope="col" key={name}>
                {staff?.fullName ?? "Врач"}
                <small>
                  {staff?.specialty}
                  {staff?.active === false && " · отключён"}
                </small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([time, row]) => (
            <tr key={time} className="slot-row">
              <th className="slot-hour-title" scope="row">
                {time}
              </th>
              {columns.map(({ name, staff }) => {
                const slot = row.get(name);
                if (!slot) return <td key={name} className="slot-gap" />;
                const available = slot.status === "free" || slot.status === "cancelled";
                const picked =
                  available && slot.start === pickedStart && slot.schedule === pickedSchedule;
                const visit = slot.appointment;
                const selectable =
                  visit && isBooked(visit.status) && (!visit.patient || visit.patient === patient);
                const label = slotLabel(slot);
                return (
                  <td key={name}>
                    <button
                      type="button"
                      data-slot={slot.key}
                      data-doctor={name}
                      data-time={time}
                      className={`slot slot_${slot.status}${picked ? " slot_picked" : ""}`}
                      aria-label={
                        columns.length > 1 ? `${label} · ${staff?.fullName ?? "Врач"}` : label
                      }
                      aria-pressed={available ? picked : undefined}
                      aria-disabled={locked || (!available && !selectable)}
                      tabIndex={active === slot.key ? 0 : -1}
                      title={visit?.cancelReason}
                      onFocus={() => setTab(slot.key)}
                      onClick={() => {
                        if (locked) return;
                        if (available) onPick(slot);
                        else if (selectable) onSelect(visit);
                      }}
                    >
                      <span className="slot-name">
                        {slot.status === "free"
                          ? "Свободно"
                          : slot.status === "break"
                            ? "Перерыв"
                            : slot.patient || "Занято"}
                        {slot.status === "live" && " · идёт приём"}
                        {slot.status === "cancelled" && " · отменена"}
                      </span>
                      {visit && isBooked(visit.status) && !visit.patient && (
                        <small>Нужна сверка карты</small>
                      )}
                      {slot.status === "cancelled" && <small>Свободно</small>}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
