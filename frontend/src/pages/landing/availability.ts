import { api } from "../../shared/api";
import { local } from "../../shared/lib";

export type Doctor = {
  key: string;
  fullName: string;
  specialty: string;
  shifts: { start: string; end: string }[];
  times: string[];
};

const dayLabel = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow",
  weekday: "short",
  day: "numeric",
  month: "long",
});

export function appointmentDates(first: string) {
  const midnight = Date.parse(`${first}T00:00:00+03:00`);
  return Array.from({ length: 8 }, (_, index) => {
    const date = new Date(midnight + index * 86_400_000);
    const prefix = index === 0 ? "Сегодня, " : index === 1 ? "Завтра, " : "";
    return { value: local(date.toISOString()).slice(0, 10), label: prefix + dayLabel.format(date) };
  });
}

export async function loadDay(date: string, signal: AbortSignal) {
  const { items } = await api.publicAvailability(date, signal);
  const doctors: Doctor[] = [];
  const names = new Map<string, number>();
  for (const { publicKey, fullName, specialty, startsAt, shifts } of items ?? []) {
    if (!publicKey || !fullName || !specialty) continue;
    const intervals: Doctor["shifts"] = [];
    for (const shift of shifts ?? []) {
      if (shift.startsAt && shift.endsAt)
        intervals.push({ start: shift.startsAt, end: shift.endsAt });
    }
    if (!intervals.length) continue;
    names.set(fullName, (names.get(fullName) ?? 0) + 1);
    doctors.push({
      key: publicKey,
      fullName,
      specialty,
      shifts: intervals,
      times: startsAt ?? [],
    });
  }
  for (const doctor of doctors) {
    if (names.get(doctor.fullName) !== 1) doctor.fullName += ` · код ${doctor.key}`;
  }
  return doctors;
}
