import { useMemo, useState, type KeyboardEvent } from "react";

import { isCancelled, isInProgress } from "../../../entities/appointment";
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

export function slotsFor(
  day: string,
  schedules: Schedule[],
  appointments: Appointment[],
): Slot[] {
  const groups = new Map<string, Schedule[]>();

  for (const schedule of schedules) {
    if (local(schedule.startsAt ?? "").slice(0, 10) !== day) continue;
    const doctor = schedule.doctor ?? "";
    groups.set(doctor, [...(groups.get(doctor) ?? []), schedule]);
  }

  const slots: Slot[] = [];

  for (const [doctor, list] of groups) {
    let cursor: number | null = null;
    const ordered = [...list].sort(
      (a, b) => minutes(a.startsAt ?? "") - minutes(b.startsAt ?? ""),
    );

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
            end: timeAt(day, m + STEP),
            time: start.slice(11),
            status: "break",
          });
        }
      }

      for (let m = from; m < to; m += STEP) {
        const start = timeAt(day, m);
        const appointment = appointments.find((item) => {
          if ((item.doctor ?? "") !== doctor) return false;
          const at = minutes(item.startsAt ?? "");
          return at >= m && at < m + STEP;
        });

        slots.push({
          key: `${doctor}-${start}`,
          doctor,
          schedule: schedule.name ?? "",
          start,
          end: timeAt(day, m + STEP),
          time: start.slice(11),
          status: appointment ? statusOf(appointment) : "free",
          appointment,
          patient: appointment
            ? appointment.patientName || appointment.patientFullName
            : undefined,
        });
      }

      cursor = cursor === null ? to : Math.max(cursor, to);
    }
  }

  return slots.sort(
    (a, b) => a.start.localeCompare(b.start) || a.doctor.localeCompare(b.doctor),
  );
}

function slotLabel(slot: Slot): string {
  const who = slot.patient ?? "занято";
  if (slot.status === "free") return `${slot.time} свободно`;
  if (slot.status === "cancelled") return `${slot.time} ${who} · отменена`;
  if (slot.status === "live") return `${slot.time} ${who} · идёт приём`;
  if (slot.status === "break") return `${slot.time} перерыв`;
  return `${slot.time} ${who}`;
}

export function SlotGrid({
  slots,
  doctors,
  pickedStart,
  onPick,
}: {
  slots: Slot[];
  doctors: Staff[];
  pickedStart?: string;
  onPick: (pick: SlotPick) => void;
}) {
  const [tab, setTab] = useState(0);
  const groups = useMemo(() => {
    const map = new Map<
      string,
      { key: string; doctor: string; hour: string; items: { slot: Slot; index: number }[] }
    >();

    slots.forEach((slot, index) => {
      const key = `${slot.doctor}|${slot.time.slice(0, 2)}`;
      const group =
        map.get(key) ??
        {
          key,
          doctor: slot.doctor,
          hour: `${slot.time.slice(0, 2)}:00`,
          items: [],
        };

      group.items.push({ slot, index });
      map.set(key, group);
    });

    return [...map.values()];
  }, [slots]);
  const multiDoctor = useMemo(
    () => new Set(slots.map((slot) => slot.doctor)).size > 1,
    [slots],
  );
  const firstTab = slots.findIndex((slot) => slot.status !== "break");
  const active =
    slots[tab] && slots[tab].status !== "break" ? tab : Math.max(firstTab, 0);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return;
    const nodes = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>("[data-slot]"),
    );
    const current = nodes.indexOf(event.target as HTMLElement);
    if (current < 0) return;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? nodes.length - 1
          : current + (event.key === "ArrowDown" ? 1 : -1);

    event.preventDefault();
    nodes[Math.max(0, Math.min(next, nodes.length - 1))]?.focus();
  }

  return (
    <div
      className="slot-grid"
      role="group"
      aria-label="Слоты дня"
      onKeyDown={onKeyDown}
    >
      {groups.map((group) => (
        <section className="slot-hour" key={group.key}>
          <h3 className="slot-hour-title">{group.hour}</h3>
          {multiDoctor && (
            <p className="slot-doctor">
              {doctors.find((s) => s.name === group.doctor)?.fullName ?? "Врач"}
            </p>
          )}
          <div className="slot-row">
            {group.items.map(({ slot, index }) => {
              const picked = slot.status === "free" && slot.start === pickedStart;
              const cancelled = slot.status === "cancelled";
              const live = slot.status === "live";
              const content = (
                <>
                  <span className="slot-time">{slot.time}</span>
                  <span className="slot-name">
                    {slot.status === "free"
                      ? "свободно"
                      : slot.status === "break"
                        ? "перерыв"
                        : (slot.patient ?? "занято")}
                    {cancelled && " · отменена"}
                    {live && " · идёт приём"}
                  </span>
                </>
              );

              if (slot.status === "break") {
                return (
                  <div
                    className="slot slot_break"
                    key={slot.key}
                    data-slot={index}
                    tabIndex={-1}
                  >
                    {content}
                  </div>
                );
              }

              return (
                <button
                  type="button"
                  key={slot.key}
                  data-slot={index}
                  className={`slot slot_${slot.status}${
                    picked ? " slot_picked" : ""
                  }`}
                  aria-label={slotLabel(slot)}
                  aria-pressed={slot.status === "free" ? picked : undefined}
                  tabIndex={index === active ? 0 : -1}
                  title={cancelled ? slot.appointment?.cancelReason : undefined}
                  onClick={() => {
                    if (slot.status === "free") onPick(slot);
                  }}
                  onFocus={() => setTab(index)}
                >
                  {content}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
