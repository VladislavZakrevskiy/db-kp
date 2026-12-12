import { Button, Select, Skeleton, TextInput } from "@gravity-ui/uikit";
import { useEffect, useRef, useState } from "react";

import type { Model } from "../../shared/api";
import { local, today } from "../../shared/lib";
import { type Offer, offerOf, publicCatalog, ServiceInfo, termsIssue } from "./BookService";
import styles from "./Booking.module.css";

export type Choice = { publicKey: string; startsAt: string; offer?: Offer };

type Doctor = {
  key: string;
  name: string;
  specialty: string;
  slots: string[];
};

type MoveAvailability = (date: string, signal: AbortSignal) => Promise<Model<"ServiceAvailability">>;

type Schedule = {
  code: string;
  terms: Map<string, Offer>;
  days: string[];
  doctors: Map<string, Doctor>;
  failed: Set<string>;
  updated: string;
};

const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "long", weekday: "short", timeZone: "Europe/Moscow",
});
export const when = (iso: string) => `${dateFormat.format(new Date(iso))}, ${local(iso).slice(11)}`;

// The public endpoint returns only doctors with shifts on the requested Moscow day.
async function loadSchedule(code: string, signal: AbortSignal, move?: MoveAvailability, visit?: Model<"MyAppointment">): Promise<Schedule> {
  const start = Date.parse(today());
  const days = Array.from({ length: 8 }, (_, i) =>
    new Date(start + i * 86400000).toISOString().slice(0, 10),
  );
  const path = code ? `services/${encodeURIComponent(code)}/availability` : "public/availability";
  const responses = await Promise.allSettled(days.map(async (day) => {
    if (move) return move(day, signal);
    const init = { method: "GET", anonymous: true } as const;
    const result = await publicCatalog<Model<"ServiceAvailability">>(`${path}?date=${day}`, init, signal);
    // Service availability may omit names. Join only by public key, never borrow general slots.
    if (code && result.items?.some((item) => !item.fullName)) {
      const roster = await publicCatalog<Model<"PublicAvailability">>(`public/availability?date=${day}`, init, signal);
      const names = new Map(roster.items?.map((item) => [item.publicKey, item.fullName]));
      for (const item of result.items) item.fullName ||= names.get(item.publicKey);
    }
    return result;
  }));
  const terms = new Map<string, Offer>();
  const failed = new Set<string>();
  const doctors = new Map<string, Doctor>();
  const now = Date.now();
  for (const [i, date] of days.entries()) {
    const response = responses[i];
    if (response?.status !== "fulfilled") {
      failed.add(date);
      continue;
    }
    const offer = move ? undefined : offerOf(response.value.terms);
    if (offer && offer.code === code) terms.set(date, offer);
    for (const item of response.value.items ?? []) {
      const key = item.publicKey;
      if (visit && key !== visit.publicKey) continue;
      const name = item.fullName || visit?.doctorFullName;
      const specialty = item.specialty || visit?.specialty;
      if (!key || !name || !specialty) continue;
      const doctor = doctors.get(key) ?? { key, name, specialty, slots: [] as string[] };
      for (const time of item.startsAt ?? []) {
        if (visit?.startsAt && Date.parse(time) === Date.parse(visit.startsAt)) continue;
        if (Date.parse(time) > now && local(time).slice(0, 10) === date) doctor.slots.push(time);
      }
      doctors.set(key, doctor);
    }
  }
  const counts = new Map<string, number>();
  for (const { name } of doctors.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  for (const doctor of doctors.values()) {
    if (counts.get(doctor.name) !== 1) doctor.name += ` · код ${doctor.key}`;
  }
  return { code, terms, days, doctors, failed, updated: local(new Date(now).toISOString()).slice(11) };
}

export function useSchedule(enabled: boolean, code: string, profileVersion?: string,
  move?: MoveAvailability, visit?: Model<"MyAppointment">) {
  const [result, setResult] = useState<{ schedule: Schedule; move?: MoveAvailability }>();
  const schedule = result?.move === move ? result?.schedule : undefined;
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let running = false;
    async function refresh() {
      if (running || document.hidden) return;
      running = true;
      setLoading(true);
      const next = await loadSchedule(code, controller.signal, move, visit);
      if (controller.signal.aborted) return;
      setResult({ schedule: next, move });
      setLoading(false);
      running = false;
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled, revision, profileVersion, code, move, visit]);
  return { schedule: schedule?.code === code ? schedule : undefined, loading, reload: () => {
    setLoading(true);
    setRevision((n) => n + 1);
  } };
}

export function BookSkeleton() {
  return <div className={styles.stack} role="status" aria-label="Загружаем расписание">
    <Skeleton className={styles.filterSkeleton} />
    <div className={styles.layout}>
      {[0, 1].map((i) => <Skeleton className={styles.panelSkeleton} key={i} />)}
    </div>
  </div>;
}

type Props = {
  schedule: Schedule;
  loading: boolean;
  reload: () => void;
  selected: string;
  fixed: boolean;
  snapshot?: Model<"BookedService">;
  prescribed: boolean;
  requireService: boolean;
  day: string;
  onDoctor: (key: string) => void;
  onDay: (day: string) => void;
  onSlot: (slot: Choice, origin: HTMLElement) => void;
};

export function BookCatalog({ schedule, loading, reload, selected, fixed, snapshot, prescribed,
  requireService, day, onDoctor, onDay, onSlot }: Props) {
  const [query, setQuery] = useState("");
  const [specialty, setSpecialty] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const { doctors, days, failed, updated } = schedule;
  const current = doctors.get(selected);
  const all = Array.from(doctors.values());
  const specialties = Array.from(new Set(all.map((doctor) => doctor.specialty))).sort();
  const search = query.trim().toLocaleLowerCase("ru");
  const matches = all.filter((doctor) => (!specialty || doctor.specialty === specialty) &&
    `${doctor.name} ${doctor.specialty}`.toLocaleLowerCase("ru").includes(search));
  const first = current?.slots[0];
  const date = days.includes(day) ? day : first ? local(first).slice(0, 10) : days[0];
  const times = current?.slots.filter((time) => local(time).slice(0, 10) === date) ?? [];
  const unavailable = failed.size === days.length;
  const offer = snapshot ?? schedule.terms.get(date ?? "");
  const issue = schedule.code ? termsIssue(offer, prescribed || fixed, fixed) :
    requireService ? "Выберите услугу, чтобы увидеть время для записи." : undefined;

  return <div className={styles.stack}>
    {!fixed && <div className={styles.filters}>
      <label>Поиск врача
        <TextInput size="xl" value={query} onUpdate={setQuery} hasClear
          placeholder="Фамилия или специальность" controlProps={{ "aria-label": "Поиск врача" }} />
      </label>
      <div>Специальность
        <Select size="xl" width="max" aria-label="Специальность" placeholder="Все специальности"
          hasClear value={specialty ? [specialty] : []} onUpdate={([value]) => setSpecialty(value ?? "")}
          options={specialties.map((value) => ({ value, content: value }))} />
      </div>
    </div>}
    <div className={styles.row}>
      {failed.size ? <span role="alert">{unavailable ? "Не удалось загрузить расписание." :
        "Часть расписания недоступна. Показаны только полученные данные."}</span> :
        <span>Время московское · обновлено в {updated}</span>}
      <Button size="l" view="flat" loading={loading} onClick={reload}>Обновить расписание</Button>
    </div>
    {fixed && unavailable && <p>Перенос онлайн недоступен. Обратитесь в регистратуру.</p>}
    {schedule.code && !unavailable && !all.some((doctor) => doctor.slots.length) && <p role="status">
      Нет подходящего времени на ближайшие дни. {prescribed && "Шаг остаётся без записи. "}
      Обратитесь в регистратуру.
    </p>}
    {!unavailable && <div className={fixed ? styles.stack : styles.layout}>
      {!fixed && <section className={styles.panel} aria-label="Врачи">
        <h2>Врачи</h2>
        {!matches.length && <p role="status">{all.length ? "Врачи не найдены. Измените фильтры." :
          "Пока нет расписания на эти дни."}</p>}
        <div className={styles.doctors}>
          {matches.map((doctor) => <button key={doctor.key} type="button" className={styles.doctor}
            aria-pressed={selected === doctor.key} onClick={() => {
              onDoctor(doctor.key);
              heading.current?.focus();
            }}>
            <strong>{doctor.name}</strong>
            <span>{doctor.specialty}</span>
            {(!requireService || schedule.code) && <span>{doctor.slots[0] ? `Ближайшее: ${when(doctor.slots[0])}` : "Нет свободного времени"}</span>}
          </button>)}
        </div>
      </section>}
      <section className={styles.panel} aria-label="Расписание врача">
        <h2 ref={heading} tabIndex={-1}>{current?.name ?? (selected ? "Нет расписания врача" : "Выберите врача")}</h2>
        {!selected && <p>Покажем свободное время на сегодня и ближайшие семь дней.</p>}
        {selected && !current && <p role="status">У выбранного врача нет доступных смен в полученном расписании.</p>}
        {current && <>
          <p>{current.specialty}{!schedule.code && !requireService && " · 30 минут"}</p>
          <div className={styles.days} role="group" aria-label="День приёма">
            {days.map((value) => <button key={value} type="button" className={styles.day}
              aria-pressed={value === date} disabled={failed.has(value)} onClick={() => onDay(value)}>
              {dateFormat.format(new Date(value))}
            </button>)}
          </div>
          {offer && <ServiceInfo offer={offer} />}
          <h3>Свободное время (МСК)</h3>
          {issue ? <p role="status">{issue}</p> : times.length ? <div className={styles.slots}>
            {times.map((startsAt) => <Button key={startsAt} size="xl" view="outlined-action"
              onClick={(event) => onSlot({ publicKey: current.key, startsAt, offer }, event.currentTarget)}>
              {local(startsAt).slice(11)}
            </Button>)}
          </div> : <div className={styles.stack} role="status">
            <p>{date && failed.has(date) ? "Нет данных на выбранный день." : "На этот день свободного времени нет."}</p>
            {first ? <Button size="xl" onClick={() => onDay(local(first).slice(0, 10))}>
              {when(first)}
            </Button> : <p>{fixed ? "Для смены врача обратитесь в регистратуру." : "Можно выбрать другого врача."}</p>}
          </div>}
        </>}
      </section>
    </div>}
    <p>Регистратура: <a href="tel:+78000000000">+7 800 000-00-00</a></p>
  </div>;
}
