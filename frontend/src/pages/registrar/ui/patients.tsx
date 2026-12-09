import { useState } from "react";
import { api } from "../../../shared/api";
import { useLiveList } from "../../../features";
import { useAction, useDraft, withRequestId } from "../../../shared/lib";
import {
  Btn,
  Field,
  Form,
  Notice,
  Pages,
  Panel,
  Table,
} from "../../../shared/ui";
import type { Patient } from "./types";

const EMPTY_CARD = { fullName: "", birthDate: "", phone: "", identityRef: "" };

export function Patients({
  selected,
  revision,
  onPick,
  isLocked = false,
}: {
  selected?: Patient;
  revision: number;
  onPick: (p?: Patient) => void;
  isLocked?: boolean;
}) {
  const [search, patchSearch] = useDraft({
    query: "",
    birthDate: "",
    identityRef: "",
  });
  const [filter, setFilter] = useState(search);
  const patients = useLiveList({
    load: api.patients,
    query: filter,
    revision,
  });
  const [card, patch] = useDraft(EMPTY_CARD);
  const [dups, setDups] = useState<Patient[]>([]);
  const a = useAction();
  const handlePick = (p?: Patient) => {
    onPick(p);
    patch({
      fullName: p?.fullName ?? "",
      birthDate: p?.birthDate ?? "",
      identityRef: p?.identityRef ?? "",
      phone: p?.phone ?? "",
    });
    setDups([]);
  };
  const handleChange = (v: Partial<typeof card>) => {
    patch(v);
    setDups([]);
  };
  const handleResetSearch = () => {
    const empty = { query: "", birthDate: "", identityRef: "" };
    patchSearch(empty);
    setFilter(empty);
    patients.reload();
  };
  const handleSave = (confirmDistinct = false) => {
    void a.run(async () => {
      if (selected?.name) {
        const updated = await api.updatePatient(selected.name, {
          resource: { ...card, etag: selected.etag },
        });

        handlePick(updated);
        a.setNote("Карточка обновлена.");
      } else {
        const r = await withRequestId(
          "CreatePatient",
          { resource: card, confirmDistinct },
          (request) => api.createPatient(request),
        );

        if (!r.patient?.name) {
          if (!r.duplicates?.length)
            throw new Error("Создание не подтверждено сервером.");

          setDups(r.duplicates);
          return;
        }

        handlePick(r.patient);
        a.setNote("Создана отдельная карточка пациента.");
      }

      patients.reload();
    });
  };

  return (
    <>
      <Panel kicker="01 · Пациенты" title="Поиск пациента">
        <Form
          onSubmit={() => {
            setFilter({ ...search });
            patients.reload();
          }}
        >
          <div className="grid">
            <Field
              label="Поиск по ФИО"
              value={search.query}
              onChange={(query) => patchSearch({ query })}
            />
            <Field
              label="Дата рождения для поиска"
              type="date"
              value={search.birthDate}
              onChange={(birthDate) => patchSearch({ birthDate })}
            />
            <Field
              label="Документ для поиска"
              value={search.identityRef}
              onChange={(identityRef) => patchSearch({ identityRef })}
            />
          </div>
          <Btn submit>Найти пациента</Btn>
        </Form>
        <Notice error={patients.error} />
        <Table
          cols={["Пациент", "Дата рождения", "Документ", "Действие"]}
          rows={patients.items.map((p) => [
            p.fullName,
            p.birthDate,
            p.identityRef,
            <Btn
              disabled={isLocked}
              ariaLabel={`Выбрать пациента: ${p.fullName}`}
              onClick={() => handlePick(p)}
            >
              Выбрать пациента
            </Btn>,
          ])}
          loading={patients.loading}
          error={patients.error}
          empty="Пациенты не найдены"
          emptyAction={{ label: "Сбросить поиск", onClick: handleResetSearch }}
        />
        <Pages p={patients} />
      </Panel>

      <Panel title={selected ? "Карточка пациента" : "Новая карточка пациента"}>
        {selected && (
          <p>
            Выбран: <strong>{selected.fullName}</strong>
          </p>
        )}
        <Form onSubmit={() => handleSave()}>
          <div className="grid">
            <Field
              label="ФИО пациента"
              required
              value={card.fullName}
              onChange={(fullName) => handleChange({ fullName })}
            />
            <Field
              label="Дата рождения"
              required
              type="date"
              value={card.birthDate}
              onChange={(birthDate) => handleChange({ birthDate })}
            />
            <Field
              label="Телефон"
              type="tel"
              value={card.phone}
              onChange={(phone) => handleChange({ phone })}
            />
            <Field
              label="Реквизиты документа"
              value={card.identityRef}
              onChange={(identityRef) => handleChange({ identityRef })}
            />
          </div>

          <div className="actions">
            <Btn primary submit disabled={a.busy || isLocked}>
              {selected ? "Сохранить карточку" : "Создать пациента"}
            </Btn>
            {selected && (
              <Btn disabled={isLocked} onClick={() => handlePick()}>
                Новая карточка
              </Btn>
            )}
          </div>
        </Form>
        {dups.length > 0 && (
          <fieldset>
            <legend>Возможное совпадение ФИО и даты рождения</legend>
            <p>Сверьте реквизиты. Карточки не объединяются.</p>
            {dups.map((p) => (
              <p key={p.name}>
                {p.fullName} · {p.birthDate} ·{" "}
                {p.identityRef || "Документ не указан"}{" "}
                <Btn
                  disabled={isLocked}
                  ariaLabel={`Открыть найденную карточку: ${p.fullName}`}
                  onClick={() => handlePick(p)}
                >
                  Открыть найденную
                </Btn>
              </p>
            ))}
            <Btn disabled={a.busy || isLocked} onClick={() => handleSave(true)}>
              Подтверждаю: это другой человек
            </Btn>
          </fieldset>
        )}
        <Notice {...a} />
      </Panel>
    </>
  );
}
