import { Button } from "@gravity-ui/uikit";
import { useEffect, useRef, useState } from "react";
import { stamp, useAction, useRead } from "../../../shared/lib";
import { Confirm, Field, Notice, Select } from "../../../shared/ui";
import { courseApi } from "../course-api";
import { ListSkeleton } from "./loading";

const emptyWindow = { startsAt: "", endsAt: "" };

export function PrescribeCourse({
  encounter,
  close,
  saved,
}: {
  encounter: string;
  close: () => void;
  saved: (message: string) => void;
}) {
  const services = useRead(encounter, courseApi.services);
  const [code, setCode] = useState("");
  const [windows, setWindows] = useState([emptyWindow]);
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [preparation, setPreparation] = useState("");
  const action = useAction();
  const add = useRef<HTMLButtonElement>(null);
  const lastWindow = useRef<HTMLDivElement>(null);
  const added = useRef(false);
  useEffect(() => {
    if (added.current) lastWindow.current?.querySelector("input")?.focus();
    added.current = false;
  }, [windows.length]);
  const multiple = windows.length > 1;
  const minMinutes = multiple ? Number(min) : 0;
  const maxMinutes = multiple ? Number(max) : 0;
  const invalidInterval =
    multiple &&
    (!/^\d+$/.test(min) ||
      !/^\d*$/.test(max) ||
      minMinutes > 2147483647 ||
      maxMinutes > 2147483647 ||
      (maxMinutes > 0 && maxMinutes < minMinutes));
  const invalidWindow = windows.some(
    ({ startsAt, endsAt }) => !startsAt || !endsAt || startsAt >= endsAt,
  );
  const disabled = !code || invalidWindow || invalidInterval;

  function update(index: number, patch: Partial<typeof emptyWindow>) {
    setWindows((items) => items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  return (
    <Confirm
      open
      title="Новый курс процедур"
      confirmLabel="Назначить курс"
      danger={false}
      busy={action.busy}
      disabled={disabled}
      onClose={close}
      onConfirm={() => {
        if (disabled) return;
        action.run(async () => {
          await courseApi.prescribe({
            encounter,
            code,
            preparation: preparation.trim(),
            minIntervalMinutes: minMinutes,
            maxIntervalMinutes: maxMinutes,
            windows: windows.map(({ startsAt, endsAt }) => ({
              startsAt: stamp(startsAt),
              endsAt: stamp(endsAt),
            })),
          });
          saved("Курс назначен. Проверьте его при выдаче сводки.");
        });
      }}
    >
      {services.loading && <ListSkeleton rows={2} />}
      <Notice error={services.error || action.error} />
      {services.error && <Button onClick={services.refresh}>Повторить загрузку услуг</Button>}
      {services.data && !services.data.length && <p>Нет доступных услуг для назначения.</p>}
      {Boolean(services.data?.length) && (
        <fieldset className="dr-course-form" disabled={action.busy}>
          <legend>Шагов: {windows.length} · время МСК</legend>
          <Select
            label="Услуга курса"
            required
            options={services.data ?? []}
            value={code}
            onChange={setCode}
          />
          {windows.map(({ startsAt, endsAt }, i) => (
            <div
              className="dr-window"
              key={i}
              ref={i === windows.length - 1 ? lastWindow : undefined}
            >
              <Field
                type="datetime-local"
                label={`Шаг ${i + 1}: с`}
                required
                value={startsAt}
                onChange={(value) => update(i, { startsAt: value })}
              />
              <Field
                type="datetime-local"
                label={`Шаг ${i + 1}: до`}
                required
                value={endsAt}
                onChange={(value) => update(i, { endsAt: value })}
                error={
                  startsAt && endsAt && startsAt >= endsAt
                    ? "Конец окна должен быть позже начала"
                    : undefined
                }
              />
            </div>
          ))}
          <div className="dr-actions">
            <Button
              ref={add}
              onClick={() => {
                added.current = true;
                setWindows([...windows, emptyWindow]);
              }}
            >
              Добавить шаг
            </Button>
            {multiple && (
              <Button
                onClick={() => {
                  setWindows(windows.slice(0, -1));
                  add.current?.focus();
                }}
              >
                Убрать последний
              </Button>
            )}
          </div>
          {multiple && (
            <>
              <p>
                Интервал между началами процедур, в минутах. Максимум 0 или пустое поле — без
                ограничения.
              </p>
              <div className="dr-window">
                <Field label="Минимум (мин)" required value={min} onChange={setMin} />
                <Field label="Максимум (мин)" value={max} onChange={setMax} />
              </div>
              {invalidInterval && (
                <p role="alert">
                  Укажите целые неотрицательные минуты. Максимум не меньше минимума.
                </p>
              )}
            </>
          )}
          <Field
            label="Подготовка к процедурам"
            area
            value={preparation}
            onChange={setPreparation}
          />
          <p>Записи не создаются автоматически. Пациент увидит курс после выдачи сводки.</p>
        </fieldset>
      )}
    </Confirm>
  );
}
