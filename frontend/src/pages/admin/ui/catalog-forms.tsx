import { useState } from "react";
import { Button, Checkbox, Select, Text, TextArea, TextInput } from "@gravity-ui/uikit";
import type { Staff } from "../../../entities/staff";
import { Field } from "../../../shared/ui";
import {
  period,
  publication,
  publish,
  rubles,
  setGrant,
  type Grant,
  type Terms,
} from "../model/catalog";
import css from "./catalog.module.css";

export type Save = (
  action: () => Promise<{ note: string; affected?: number; date?: string }>,
) => void;

type FormProps = { date: string; busy: boolean; save: Save };

function usePeriod(start: string, end = "") {
  const [validFrom, setFrom] = useState(start);
  const [validTo, setTo] = useState(end);

  // Field не принимает name, поэтому добавляем даты к остальным полям при отправке.
  function formData(form: HTMLFormElement) {
    const data = new FormData(form);
    data.set("validFrom", validFrom);
    data.set("validTo", validTo);
    return data;
  }

  const fields = (
    <>
      <Field label="С (МСК)" type="date" required value={validFrom} onChange={setFrom} />
      <Field label="До (не включая, МСК)" type="date" value={validTo} onChange={setTo} />
      <Text className={css.wide} color="secondary">
        Без даты окончания — бессрочно.
      </Text>
    </>
  );
  return { fields, formData };
}

export function ServiceForm({ terms, date, busy, save }: FormProps & { terms?: Terms }) {
  const service = terms?.service;
  const price = terms?.price;
  const dates = usePeriod(date, price?.validTo);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const data = dates.formData(event.currentTarget);
        save(async () => {
          const body = publication(data, service?.etag);
          const result = await publish(body);
          return {
            note: `Услуга опубликована. Версия: ${result.version ?? "—"}`,
            date: body.price?.validFrom,
          };
        });
      }}
    >
      <fieldset className={css.fields} disabled={busy}>
        <legend>{service ? "Новая версия услуги" : "Новая услуга"}</legend>
        <label>
          Код
          <TextInput
            name="code"
            defaultValue={service?.code}
            controlProps={{ required: true, readOnly: !!service }}
          />
        </label>
        <label>
          Вид
          <TextInput name="kind" defaultValue={service?.kind} controlProps={{ required: true }} />
        </label>
        <label className={css.wide}>
          Название
          <TextInput
            name="displayName"
            defaultValue={service?.displayName}
            controlProps={{ required: true }}
          />
        </label>
        <label>
          Описание
          <TextArea name="description" defaultValue={service?.description} />
        </label>
        <label>
          Подготовка
          <TextArea name="preparation" defaultValue={service?.preparation} />
        </label>
        <label>
          Возраст от, лет
          <TextInput
            name="minAge"
            type="number"
            defaultValue={String(service?.minAge ?? 0)}
            controlProps={{ min: 0 }}
          />
        </label>
        <label>
          До включительно, лет
          <TextInput
            name="maxAge"
            type="number"
            placeholder="Без ограничения"
            defaultValue={service?.maxAge ? String(service.maxAge) : ""}
            controlProps={{ min: 1 }}
          />
        </label>
        <Checkbox className={css.wide} name="referral" defaultChecked={service?.requiresReferral}>
          Требуется назначение
        </Checkbox>
        <label>
          Цена, ₽
          <TextInput
            name="price"
            defaultValue={rubles(price?.priceKopecks)}
            controlProps={{ required: true, inputMode: "decimal" }}
          />
        </label>
        <label>
          Длительность, мин
          <TextInput
            name="duration"
            type="number"
            defaultValue={String(price?.durationMinutes ?? 15)}
            controlProps={{ required: true, min: 15, step: 15 }}
          />
        </label>
        {dates.fields}
        {service && (
          <Text className={css.wide} color="secondary">
            {service.active ? "" : "Публикация снова включит услугу. "}Цена заменит прежнюю с
            указанной даты. Условия уже созданных записей сохранятся.
          </Text>
        )}
        <div className={css.wide}>
          <Button type="submit" view="action" disabled={busy}>
            Опубликовать
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

export function GrantForm({
  code,
  grant,
  staff,
  date,
  busy,
  save,
}: FormProps & { code: string; grant?: Grant; staff: Staff[] }) {
  const [doctor, setDoctor] = useState(grant?.doctor ?? "");
  const dates = usePeriod(grant?.validFrom || date, grant?.validTo);
  const options = staff
    .filter((s) => s.role === "doctor" && s.active && s.name)
    .map((s) => ({
      value: s.name!,
      content: [s.fullName, s.specialty, s.login].filter(Boolean).join(" · "),
    }));
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const data = dates.formData(event.currentTarget);
        save(async () => {
          const result = await setGrant({
            resource: {
              code,
              doctor,
              name: grant?.name,
              etag: grant?.etag,
              revoked: false,
              ...period(data),
            },
          });
          return { note: "Допуск сохранён.", affected: result.affectedBookings };
        });
      }}
    >
      <fieldset className={css.fields} disabled={busy}>
        <legend>
          {grant
            ? `Период допуска · ${staff.find((s) => s.name === doctor)?.fullName ?? doctor}`
            : "Новый допуск"}
        </legend>
        {!grant && (
          <div className={css.wide}>
            <Select
              width="max"
              aria-label="Врач"
              filterable
              placeholder={options.length ? "Выберите врача" : "Нет действующих врачей"}
              disabled={busy || !options.length}
              options={options}
              value={doctor ? [doctor] : []}
              onUpdate={([value]) => setDoctor(value ?? "")}
            />
          </div>
        )}
        {dates.fields}
        <div className={css.wide}>
          <Button type="submit" view="action" disabled={busy || !doctor}>
            Сохранить допуск
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
