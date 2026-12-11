import { useState } from "react";
import { api } from "../../../shared/api";
import { useAction, useDraft, fmt, local, stamp, withRequestId } from "../../../shared/lib";
import { Btn, Confirm, Field, Form, Notice, Table } from "../../../shared/ui";
import type { Schedule, Staff } from "./types";

export function Intervals({
  doctor,
  doctors,
  schedules,
  loading,
  error,
  reload,
}: {
  doctor: string;
  doctors: Staff[];
  schedules: Schedule[];
  loading: boolean;
  error?: string;
  reload: () => void;
}) {
  const [row, setRow] = useState<Schedule>();
  const [d, patch] = useDraft({ start: "", end: "" });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const a = useAction();
  const handlePick = (s?: Schedule) => {
    setRow(s);
    patch({ start: local(s?.startsAt), end: local(s?.endsAt) });
  };

  return (
    <section className="intervals" aria-label="Рабочие интервалы">
      {error && (
        <div className="intervals-error">
          <Notice error={error} />
          <Btn onClick={reload}>Повторить</Btn>
        </div>
      )}
      <details className="panel">
        <summary>Ведение рабочих интервалов</summary>
        <Table
          cols={["Врач", "Начало (МСК)", "Конец (МСК)", "Действие"]}
          rowKey={(_, index) => schedules[index]?.name ?? String(index)}
          rows={schedules.map((s) => [
            doctors.find((d) => d.name === s.doctor)?.fullName ?? "Врач не указан",
            fmt(s.startsAt),
            fmt(s.endsAt),
            <Btn
              ariaLabel={`Редактировать интервал ${fmt(s.startsAt)}`}
              onClick={() => handlePick(s)}
            >
              Редактировать интервал
            </Btn>,
          ])}
          loading={loading}
          empty="Рабочих интервалов на этот день нет"
          emptyAction={{ label: "Перечитать интервалы", onClick: reload }}
        />

        <Form
          onSubmit={() =>
            a.run(async () => {
              const resource = {
                doctor: row?.doctor ?? doctor,
                startsAt: stamp(d.start),
                endsAt: stamp(d.end),
              };
              const r = row?.name
                ? await api.updateSchedule(row.name, {
                    resource: { ...resource, etag: row.etag },
                  })
                : await withRequestId("CreateSchedule", { resource }, (request) =>
                    api.createSchedule(request),
                  );

              handlePick(r);
              reload();
              a.setNote("Рабочий интервал сохранён.");
            })
          }
        >
          <div className="grid">
            <Field
              required
              type="datetime-local"
              label="Начало рабочего интервала (МСК)"
              value={d.start}
              onChange={(start) => patch({ start })}
            />
            <Field
              required
              type="datetime-local"
              label="Конец рабочего интервала (МСК)"
              value={d.end}
              onChange={(end) => patch({ end })}
            />
          </div>
          <div className="bar">
            <Btn submit disabled={!(row?.doctor ?? doctor) || a.busy}>
              {row ? "Сохранить интервал" : "Создать рабочий интервал"}
            </Btn>
            {row && <Btn onClick={() => handlePick()}>Новый интервал</Btn>}
          </div>
        </Form>
        {row?.name && (
          <fieldset>
            <legend>Удаление рабочего интервала</legend>
            <p>
              Удалить можно только интервал без записей, включая отменённые. Действие необратимо.
            </p>
            <Btn
              disabled={a.busy}
              ariaLabel={`Удалить рабочий интервал ${fmt(row.startsAt)}`}
              onClick={() => setConfirmDelete(true)}
            >
              Удалить рабочий интервал
            </Btn>
          </fieldset>
        )}
        <Notice {...a} />
        <Confirm
          open={confirmDelete}
          title="Удалить рабочий интервал?"
          confirmLabel="Удалить интервал"
          busy={a.busy}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() =>
            a.run(async () => {
              if (!row?.name) return;
              await api.deleteSchedule(row.name, { etag: row.etag });
              handlePick();
              reload();
              setConfirmDelete(false);
              a.setNote("Рабочий интервал удалён. Время снова свободно.");
            })
          }
        >
          <p>
            Интервал {fmt(row?.startsAt)} — {fmt(row?.endsAt)} будет удалён безвозвратно.
          </p>
          <p>
            Если у интервала есть записи, включая отменённые, сервер откажет: сначала перенесите или
            снимите записи.
          </p>
          {a.error && <p role="alert">{a.error}</p>}
        </Confirm>
      </details>
    </section>
  );
}
