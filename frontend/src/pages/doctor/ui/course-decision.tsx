import { useState } from "react";
import { ApiError } from "../../../shared/api";
import { fmt, useAction } from "../../../shared/lib";
import { Confirm, Field, Notice } from "../../../shared/ui";
import { courseApi } from "../course-api";
import type { Decision } from "./course-card";

export function CourseDecision({
  encounter,
  decision: { course, step },
  close,
  saved,
}: {
  encounter: string;
  decision: Decision;
  close: () => void;
  saved: (message: string) => void;
}) {
  const [reason, setReason] = useState("");
  const action = useAction();
  const cancelled = course.steps?.filter((item) => item.status === "BOOKED") ?? [];
  const started = !step && course.steps?.some((s) => s.status === "IN_PROGRESS");
  const target = step ?? course;
  const changed = () =>
    saved("Состояние курса изменилось. Проверьте обновлённые шаги перед новым решением.");
  return (
    <Confirm
      open
      title={step ? `Разрешить повтор шага ${step.ordinal}?` : "Остановить курс?"}
      danger={!step}
      busy={action.busy}
      confirmLabel={step ? "Разрешить повтор" : "Остановить курс"}
      disabled={started || !reason.trim()}
      onClose={close}
      onConfirm={() =>
        action.run(async () => {
          if (started || !reason.trim() || !target.name || !target.etag) return;
          const body = { etag: target.etag, reason: reason.trim() };
          try {
            if (step) {
              await courseApi.reopen(target.name, body);
              saved("Повтор разрешён. Время нужно выбрать заново.");
            } else {
              // Состав и время броней могут измениться независимо от версии курса.
              const courses = await courseApi.list(encounter, new AbortController().signal);
              const latest = courses.find((item) => item.name === course.name);
              if (
                !latest ||
                latest.etag !== course.etag ||
                latest.steps?.some((s) => s.status === "IN_PROGRESS")
              )
                return changed();
              const current = latest.steps?.filter((item) => item.status === "BOOKED") ?? [];
              if (
                current.length !== cancelled.length ||
                current.some(
                  (item, i) =>
                    item.appointment !== cancelled[i]?.appointment ||
                    item.startsAt !== cancelled[i]?.startsAt ||
                    item.name !== cancelled[i]?.name ||
                    item.etag !== cancelled[i]?.etag,
                )
              )
                return changed();
              await courseApi.stop(target.name, body);
              saved("Курс остановлен. Выполненные процедуры сохранены.");
            }
          } catch (error) {
            if (error instanceof ApiError && error.code === 10) return changed();
            if (error instanceof ApiError && error.code === 9) {
              saved(error.message);
              return;
            }
            throw error;
          }
        })
      }
    >
      <strong>{course.displayName || course.code}</strong>
      {step ? (
        <p>
          Приём {fmt(step.startsAt)} завершён без подтверждения процедуры. Повтор не засчитает
          выполнение и не создаст запись.
        </p>
      ) : (
        <>
          <p>Невыполненные шаги будут отменены. Подтверждённые факты сохранятся.</p>
          {started && <p role="alert">Процедура начата. Остановка невозможна.</p>}
          {cancelled.length ? (
            <>
              <strong>Будут отменены записи (МСК):</strong>
              <ul>
                {cancelled.map((item) => (
                  <li key={item.name}>
                    Шаг {item.ordinal} · {fmt(item.startsAt)}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>Нет записей для отмены.</p>
          )}
        </>
      )}
      <Field
        label="Причина решения"
        area
        required
        disabled={action.busy}
        value={reason}
        onChange={setReason}
      />
      <Notice error={action.error} />
    </Confirm>
  );
}
