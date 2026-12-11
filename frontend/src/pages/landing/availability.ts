import { createEffect, createEvent, createStore, type Domain, sample } from "effector";

import { api } from "../../shared/api";
import { createAbortableEffect } from "../../shared/effector/abortable";
import { local, today } from "../../shared/lib";

export type Doctor = {
  key: string;
  fullName: string;
  specialty: string;
  shifts: { start: string; end: string }[];
  times: string[];
};

type State =
  | { status: "loading" | "error"; date: string }
  | { status: "ready"; date: string; doctors: Doctor[] };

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

async function loadDay({ params: date, signal }: { params: string; signal: AbortSignal }) {
  const { items } = await api.publicAvailability(date, signal);
  const doctors: Doctor[] = [];
  const occurrences = new Map<string, number>();
  for (const { fullName, specialty, startsAt, shifts } of items ?? []) {
    if (!fullName || !specialty) continue;
    const intervals: Doctor["shifts"] = [];
    for (const shift of shifts ?? []) {
      if (shift.startsAt && shift.endsAt)
        intervals.push({ start: shift.startsAt, end: shift.endsAt });
    }
    if (!intervals.length) continue;
    // В публичном ответе нет ID. Различаем тёзок в порядке ответа.
    const identity = `${specialty}:${fullName}`;
    const index = occurrences.get(identity) ?? 0;
    occurrences.set(identity, index + 1);
    doctors.push({
      key: `${identity}:${index}`,
      fullName,
      specialty,
      shifts: intervals,
      times: startsAt ?? [],
    });
  }
  return { date, doctors };
}

export function createAvailabilityModel(domain: Domain) {
  const first = today();
  const refresh = createEvent<string>({ domain });
  const selectDate = createEvent<string>({ domain });
  const reset = createEvent({ domain });
  const $today = createStore(first, { domain });
  const $state = createStore<State>({ status: "loading", date: first }, { domain });
  const loadFx = createAbortableEffect({
    effectFx: createEffect({ domain, handler: loadDay }),
    reset: [reset],
  });

  sample({ clock: refresh, target: $today });
  sample({
    clock: refresh,
    source: $state,
    fn: ({ date }, now) => (date < now ? now : date),
    target: selectDate,
  });
  sample({
    clock: selectDate,
    source: $state,
    filter: (state, date) => state.date !== date || state.status === "error",
    fn: (_, date): State => ({ status: "loading", date }),
    target: $state,
  });
  sample({ clock: selectDate, target: loadFx });
  sample({
    clock: loadFx.latestDoneData,
    fn: ({ date, doctors }): State => ({ status: "ready", date, doctors }),
    target: $state,
  });
  sample({
    clock: loadFx.latestFailData,
    source: $state,
    fn: ({ date }): State => ({ status: "error", date }),
    target: $state,
  });

  return { $state, $dates: $today.map(appointmentDates), selectDate, refresh, reset };
}
