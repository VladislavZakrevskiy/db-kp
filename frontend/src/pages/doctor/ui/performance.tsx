import { Button } from "@gravity-ui/uikit";
import { useState } from "react";
import { ApiError, type Model } from "../../../shared/api";
import { fmt, local, stamp, useAction } from "../../../shared/lib";
import { Confirm, Field, Notice } from "../../../shared/ui";
import { courseApi } from "../course-api";

export function Performance({
  encounter,
  service,
  fact,
  closed,
  saved,
}: {
  encounter: string;
  service?: Model<"BookedService">;
  fact: Model<"Performance"> | null;
  closed: boolean;
  saved: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState("");
  const [reason, setReason] = useState("");
  const action = useAction();
  const invalid = !time || Boolean(fact && (!reason.trim() || time === local(fact.performedAt)));
  const label = service?.displayName || service?.code || fact?.code;
  return (
    <section className="dr-course" aria-label="Выполнение услуги">
      <strong>
        {label}
        {service?.ordinal ? ` · шаг ${service.ordinal}` : ""}
      </strong>
      {fact ? (
        <p>
          Выполнено: {fmt(fact.performedAt)} МСК · исполнитель: {fact.performer} · версия{" "}
          {fact.etag}
        </p>
      ) : (
        <p>Выполнение не подтверждено.{!closed && " Завершение приёма не засчитает процедуру."}</p>
      )}
      {(fact ? fact.name && fact.etag : !closed && service?.code) && (
        <Button
          onClick={() => {
            setTime(local(fact?.performedAt));
            setReason("");
            setOpen(true);
          }}
        >
          {fact ? "Исправить время выполнения" : "Подтвердить выполнение"}
        </Button>
      )}
      {open && (
        <Confirm
          open
          title={fact ? "Исправить время выполнения?" : "Подтвердить выполнение услуги?"}
          danger={false}
          confirmLabel={fact ? "Сохранить исправление" : "Записать выполнение"}
          disabled={invalid}
          busy={action.busy}
          onClose={() => setOpen(false)}
          onConfirm={() =>
            action.run(async () => {
              if (invalid) return;
              const performedAt = stamp(time);
              if (Date.parse(performedAt) > Date.now())
                throw new Error("Укажите фактическое время не позднее текущего.");
              try {
                if (fact) {
                  if (!fact.name || !fact.etag) return;
                  await courseApi.correct(fact.name, {
                    etag: fact.etag,
                    performedAt,
                    correctionReason: reason.trim(),
                  });
                } else {
                  if (closed || !service?.code) return;
                  await courseApi.record({ encounter, performedAt });
                }
                saved(fact ? "Исправление сохранено." : "Выполнение подтверждено.");
              } catch (error) {
                if (error instanceof ApiError && error.code === 10) {
                  saved("Факт изменился. Проверьте актуальные сведения.");
                  return;
                }
                throw error;
              }
            })
          }
        >
          <strong>{label}</strong>
          <Field
            type="datetime-local"
            label="Фактическое время (МСК)"
            value={time}
            onChange={setTime}
            required
            disabled={action.busy}
          />
          {fact && (
            <Field
              label="Причина исправления"
              value={reason}
              onChange={setReason}
              required
              area
              disabled={action.busy}
            />
          )}
          <Notice error={action.error} />
        </Confirm>
      )}
    </section>
  );
}
