import { Button } from "@gravity-ui/uikit";
import type { Model } from "../../../shared/api";
import { fmt } from "../../../shared/lib";

const labels: Record<string, string> = {
  AVAILABLE: "Нужно выбрать время",
  BOOKED: "Запланировано",
  IN_PROGRESS: "Приём начат",
  NEEDS_REVIEW: "Нужна сверка",
  COMPLETED: "Выполнено",
  CANCELLED: "Отменено",
};

export type Decision = { course: Model<"Course">; step?: Model<"CourseStep"> };

export function CourseCard({
  course,
  decide,
  preview = false,
}: {
  course: Model<"Course">;
  decide?: (decision: Decision) => void;
  preview?: boolean;
}) {
  const steps = course.steps ?? [];
  const counts = new Map<string, number>();
  for (const { status } of steps) {
    if (status) counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  const stopped = course.status === "STOPPED";
  const active = course.status === "ACTIVE";
  const canStop =
    decide &&
    active &&
    course.name &&
    course.etag &&
    steps.some((s) => s.status !== "COMPLETED" && s.status !== "CANCELLED");
  const overdue = steps.some(
    (s) => s.status === "BOOKED" && s.startsAt && Date.parse(s.startsAt) <= Date.now(),
  );
  return (
    <article className="dr-course">
      <strong>{course.displayName || course.code}</strong>
      {!preview && (
        <p>
          {stopped
            ? "Курс прекращён"
            : course.publishedAt
              ? `Выдан ${fmt(course.publishedAt)} МСК`
              : "Не выдан"}
        </p>
      )}
      {course.preparation && <p className="dr-preview">Подготовка: {course.preparation}</p>}
      {steps.length > 1 && (
        <p>
          Интервал между началами: от {course.minIntervalMinutes ?? 0} мин
          {course.maxIntervalMinutes
            ? ` до ${course.maxIntervalMinutes} мин`
            : ", без верхней границы"}
        </p>
      )}
      {!preview && (
        <p>
          Выполнено {counts.get("COMPLETED") ?? 0} из {steps.length} · запланировано{" "}
          {counts.get("BOOKED") ?? 0} · нужно выбрать время: {counts.get("AVAILABLE") ?? 0}
        </p>
      )}
      <ol className="dr-list">
        {steps.map((step) => (
          <li key={step.name ?? step.ordinal}>
            <strong>
              Шаг {step.ordinal} · {labels[step.status ?? ""] ?? "Статус не указан"}
            </strong>
            <span>
              Окно: {fmt(step.window?.startsAt)} – {fmt(step.window?.endsAt)} МСК
            </span>
            {step.startsAt && <span>Запись: {fmt(step.startsAt)} МСК</span>}
            {step.performedAt && <span>Выполнение: {fmt(step.performedAt)} МСК</span>}
            {decide && active && step.status === "NEEDS_REVIEW" && step.name && step.etag && (
              <Button onClick={() => decide({ course, step })}>
                Разрешить повтор шага {step.ordinal}
              </Button>
            )}
          </li>
        ))}
      </ol>
      {canStop &&
        (counts.has("IN_PROGRESS") || overdue ? (
          <p role="status">
            {counts.has("IN_PROGRESS") ? "Процедура начата." : "Время записи уже наступило."} До
            сверки остановить курс нельзя.
          </p>
        ) : (
          <Button view="outlined-danger" onClick={() => decide({ course })}>
            Остановить курс
          </Button>
        ))}
      <p>
        Регистратура: <a href="tel:+78000000000">+7 800 000-00-00</a>
      </p>
    </article>
  );
}
