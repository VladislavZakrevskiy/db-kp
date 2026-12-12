import { Button, Label } from "@gravity-ui/uikit";

import type { Model } from "../../shared/api";
import type { MyAppointment } from "./api";
import styles from "./Visits.module.css";

const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const timeFormat = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow",
  hour: "2-digit",
  minute: "2-digit",
});

export function momentLabel(value?: string | number) {
  return value ? dateFormat.format(new Date(value)) : "Время не указано";
}

export function updated(visit: MyAppointment) {
  let time = Date.parse(visit.updatedAt ?? "") || 0;
  for (const event of visit.events ?? [])
    time = Math.max(time, Date.parse(event.occurredAt ?? "") || 0);
  time = Math.max(time, Date.parse(visit.summary?.publishedAt ?? "") || 0);
  for (const study of visit.summary?.studies ?? [])
    time = Math.max(
      time,
      Date.parse(study.publishedAt ?? "") || 0,
      Date.parse(study.changedAt ?? "") || 0,
    );
  return time;
}

export function statusLabel(visit: MyAppointment, now: number) {
  switch (visit.status) {
    case "BOOKED":
      return Date.parse(visit.startsAt ?? "") > now ? "Вы записаны" : "Начало приёма не отмечено";
    case "IN_PROGRESS":
      return "Врач начал приём";
    case "COMPLETED":
      return "Приём завершён";
    case "CANCELLED":
      return "Запись отменена";
    default:
      return "Уточните статус в регистратуре";
  }
}

export function VisitIssue({
  error,
  checked,
  reload,
}: {
  error: string;
  checked?: number;
  reload?: () => void;
}) {
  return (
    <div role="alert" className={styles.issue}>
      <span>
        {error} {checked && `Показаны данные на ${momentLabel(checked)} МСК.`}
      </span>
      {reload && <Button onClick={reload}>Обновить</Button>}
    </div>
  );
}

export function RegistryPhone() {
  return (
    <p className={styles.phone}>
      Регистратура: <a href="tel:+78000000000">+7 800 000-00-00</a>
    </p>
  );
}

function ServiceTerms({ service }: { service: Model<"BookedService"> }) {
  const { displayName, priceKopecks, currency, durationMinutes, ordinal, needsAttention } = service;
  const price =
    priceKopecks &&
    new Intl.NumberFormat("ru-RU", {
      style: "currency",
      currency: currency || "RUB",
      minimumFractionDigits: Number(priceKopecks) % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    }).format(Number(priceKopecks) / 100);
  return (
    <div className={styles.terms}>
      <b>
        {displayName}
        {ordinal ? ` · Шаг ${ordinal}` : ""}
      </b>
      <span>
        {[durationMinutes && `${durationMinutes} мин`, price].filter(Boolean).join(" · ")}
      </span>
      {needsAttention && <p>Уточните условия записи в регистратуре.</p>}
    </div>
  );
}

export function VisitHeading({ visit, now }: { visit: MyAppointment; now: number }) {
  const future = Date.parse(visit.startsAt ?? "") > now;
  return (
    <div className={styles.heading}>
      <Label theme={visit.status === "CANCELLED" ? "normal" : "info"}>
        {statusLabel(visit, now)}
      </Label>
      <strong>
        {momentLabel(visit.startsAt)}
        {visit.endsAt && ` – ${timeFormat.format(new Date(visit.endsAt))}`} МСК
      </strong>
      <span>
        {visit.specialty} · {visit.doctorFullName}
      </span>
      {visit.service && <ServiceTerms service={visit.service} />}
      {visit.performedAt && <span>Услуга оказана: {momentLabel(visit.performedAt)} МСК</span>}
      {visit.service?.step && visit.status === "COMPLETED" && !visit.performedAt && (
        <p>Выполнение процедуры не подтверждено. Уточните у врача.</p>
      )}
      {visit.status === "BOOKED" && future && visit.needsVerification && (
        <p>Перед приёмом подойдите в регистратуру с документом.</p>
      )}
      {visit.status === "BOOKED" && !future && <p>Уточните в регистратуре, что с вашей записью.</p>}
      {visit.status === "IN_PROGRESS" && <p>Дождитесь завершения приёма.</p>}
    </div>
  );
}

const eventLabels: Record<string, string> = {
  BOOKED: "Запись создана",
  RESCHEDULED: "Запись перенесена",
  PATIENT_ASSIGNED: "Карта проверена в регистратуре",
  CANCELLED: "Запись отменена",
  STARTED: "Приём начат",
  COMPLETED: "Приём завершён",
};
const studyLabels: Record<string, string> = {
  WAITING: "Ожидаем результат",
  REVIEW: "У врача на проверке",
  AVAILABLE: "Заключение доступно",
  CORRECTION: "Исправление на проверке",
  CANCELLED: "Направление отменено",
};

export function StudyStatus({ study }: { study: Model<"VisitStudy"> }) {
  return (
    <>
      <strong>{study.study}</strong>
      <span>{studyLabels[study.status ?? ""] ?? "Уточните статус в клинике"}</span>
      {study.status === "CORRECTION" && (
        <span className={styles.meta}>Предыдущее заключение больше не актуально.</span>
      )}
    </>
  );
}

export function Releases({
  visits,
  onVisit,
}: {
  visits: MyAppointment[];
  onVisit: (name: string) => void;
}) {
  const releases: {
    name: string;
    title: string;
    time: string;
    version?: number;
    doctor?: string;
  }[] = [];
  for (const { name, summary, doctorFullName } of visits) {
    if (!name || !summary) continue;
    if (summary.publishedAt) {
      releases.push({
        name,
        title: "Итог приёма",
        time: summary.publishedAt,
        version: summary.version,
        doctor: doctorFullName,
      });
    }
    for (const study of summary.studies ?? []) {
      if (study.status === "AVAILABLE" && study.publishedAt) {
        releases.push({
          name,
          title: study.study || "Заключение",
          time: study.publishedAt,
          version: study.version,
          doctor: doctorFullName,
        });
      }
    }
  }
  if (!releases.length) return null;
  releases.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
  return (
    <section className={styles.block}>
      <h2>Новые материалы</h2>
      <ul className={styles.list}>
        {releases.slice(0, 3).map((item, index) => (
          <li key={index}>
            <button type="button" className={styles.entry} onClick={() => onVisit(item.name)}>
              <strong>
                {item.title}
                {item.version ? ` · Версия ${item.version}` : ""}
              </strong>
              <span className={styles.meta}>
                {momentLabel(item.time)} МСК · {item.doctor}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function VisitMaterials({ visit }: { visit: MyAppointment }) {
  const { summary, events } = visit;
  return (
    <>
      {summary && (
        <section className={styles.block}>
          <h2>Итог приёма</h2>
          <span className={styles.meta}>
            {summary.version && `Версия ${summary.version}`}
            {summary.publishedAt && ` · ${momentLabel(summary.publishedAt)} МСК`}
          </span>
          {summary.diagnosis && (
            <p>
              <b>Диагноз:</b> {summary.diagnosis}
            </p>
          )}
          {summary.recommendations && (
            <p>
              <b>Рекомендации:</b> {summary.recommendations}
            </p>
          )}
          {!!summary.prescriptions?.length && (
            <>
              <h3>Назначения</h3>
              <ul className={styles.list}>
                {summary.prescriptions.map((item, index) => (
                  <li className={styles.fact} key={index}>
                    <b>{item.cancelled ? "Отменено" : "Действует"}</b>
                    <span>{item.text}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!!summary.studies?.length && (
            <>
              <h3>Исследования</h3>
              <ul className={styles.list}>
                {summary.studies.map((item, index) => (
                  <li className={styles.fact} key={index}>
                    <StudyStatus study={item} />
                    {item.status === "AVAILABLE" && item.publishedAt && (
                      <>
                        <span className={styles.meta}>
                          {item.version && `Версия ${item.version}`}
                          {item.publishedAt && ` · ${momentLabel(item.publishedAt)} МСК`}
                        </span>
                        {item.resultText && (
                          <p>
                            <b>Результат:</b> {item.resultText}
                          </p>
                        )}
                        {item.conclusion && (
                          <p>
                            <b>Заключение:</b> {item.conclusion}
                          </p>
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
      {!!events?.length && (
        <section className={styles.block}>
          <h2>История визита</h2>
          <ol className={styles.list}>
            {[...events]
              .sort((a, b) => Date.parse(b.occurredAt ?? "") - Date.parse(a.occurredAt ?? ""))
              .map((event, index) => (
                <li className={styles.fact} key={index}>
                  <span className={styles.meta}>
                    {momentLabel(event.occurredAt)} МСК · {event.byMe ? "Вы" : "Клиника"}
                  </span>
                  <strong>{eventLabels[event.action ?? ""] ?? "Запись изменена"}</strong>
                  {event.action === "RESCHEDULED" && event.previousStartsAt && event.startsAt && (
                    <span>
                      {momentLabel(event.previousStartsAt)} → {momentLabel(event.startsAt)} МСК
                    </span>
                  )}
                </li>
              ))}
          </ol>
        </section>
      )}
    </>
  );
}
