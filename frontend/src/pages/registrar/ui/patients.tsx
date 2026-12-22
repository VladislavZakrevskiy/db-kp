import { Button, Icon, TextInput } from "@gravity-ui/uikit";
import { Magnifier } from "@gravity-ui/icons";
import { useRef, useState } from "react";
import { api } from "../../../shared/api";
import { useLiveList } from "../../../shared/lib/live";
import { today, useAction, useDraft, withRequestId } from "../../../shared/lib";
import { Btn, Field, Form, Notice, Pages, TableSkeleton } from "../../../shared/ui";
import { majorityDate, MinorVerification } from "./family-minor";
import { FamilyRepresentatives } from "./family-representatives";
import { PortalLink } from "./portal-link";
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
  const editor = useRef<HTMLElement>(null);
  const picked = useRef<HTMLSpanElement>(null);
  const [showMatches, setShowMatches] = useState(true);
  const patients = useLiveList({
    load: api.patients,
    query: filter,
    revision,
  });
  const [card, patch] = useDraft(EMPTY_CARD);
  const [dups, setDups] = useState<Patient[]>([]);
  const a = useAction();
  const [verifying, setVerifying] = useState(false);
  const clinicDate = today();
  const minor = !!card.birthDate && majorityDate(card.birthDate) > clinicDate;
  const childCard = selected
    ? !!selected.birthDate && majorityDate(selected.birthDate) > clinicDate
    : minor;
  const birthError =
    card.birthDate > clinicDate
      ? "Дата рождения не может быть в будущем."
      : card.birthDate && minor !== childCard
        ? "Нельзя менять тип карты. Проверьте дату рождения и выбранного пациента."
        : undefined;
  const editing =
    selected &&
    (card.fullName !== selected.fullName ||
      card.birthDate !== selected.birthDate ||
      card.phone !== (selected.phone ?? "") ||
      card.identityRef !== (selected.identityRef ?? ""));
  const handlePick = (p?: Patient) => {
    setVerifying(false);
    onPick(p);
    setShowMatches(!p);
    if (p) requestAnimationFrame(() => picked.current?.focus());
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
    if (birthError || isLocked || a.busy) return;
    if (childCard) {
      setVerifying(true);
      return;
    }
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
          if (!r.duplicates?.length) throw new Error("Создание не подтверждено сервером.");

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
      <section className="reg-search" aria-label="Поиск пациента">
        <Form
          onSubmit={() => {
            setFilter({ ...search });
            patients.reload();
            setShowMatches(true);
          }}
        >
          <div className="reg-fields">
            <label>
              Поиск по ФИО
              <TextInput
                size="l"
                hasClear
                placeholder="Фамилия, имя, отчество"
                startContent={<Icon data={Magnifier} />}
                controlProps={{ "aria-label": "Поиск по ФИО" }}
                value={search.query}
                onUpdate={(query) => patchSearch({ query })}
              />
            </label>
            <Field
              type="date"
              label="Дата рождения для поиска"
              value={search.birthDate}
              onChange={(birthDate) => patchSearch({ birthDate })}
            />
            <label>
              Документ
              <TextInput
                size="l"
                hasClear
                controlProps={{ "aria-label": "Документ для поиска" }}
                value={search.identityRef}
                onUpdate={(identityRef) => patchSearch({ identityRef })}
              />
            </label>
            <Button size="l" view="action" type="submit">
              Найти пациента
            </Button>
          </div>
        </Form>
        <Notice error={patients.error} />
        {showMatches && (
          <div className="reg-results">
            <div className="reg-matches" aria-busy={patients.loading}>
              {patients.loading && <TableSkeleton rows={3} cols={3} />}
              <table hidden={patients.loading} aria-label="Найденные пациенты">
                <tbody>
                  {patients.items.map((p) => (
                    <tr key={p.name}>
                      <th scope="row">
                        <button
                          type="button"
                          className="reg-name"
                          disabled={isLocked}
                          aria-label={`Выбрать пациента: ${p.fullName}`}
                          onClick={() => handlePick(p)}
                        >
                          {p.fullName}
                        </button>
                      </th>
                      <td>{p.birthDate}</td>
                      <td>{p.identityRef || "Без документа"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!patients.loading && !patients.error && !patients.items.length && (
                <p role="status">
                  Пациенты не найдены <Button onClick={handleResetSearch}>Сбросить поиск</Button>
                </p>
              )}
            </div>
            <Pages p={patients} />
          </div>
        )}
        <div className="reg-tools">
          {selected && (
            <span role="status" tabIndex={-1} ref={picked}>
              Выбран: {selected.fullName}
            </span>
          )}
          <Button view="flat" onClick={() => editor.current?.focus()}>
            {selected ? "Открыть карточку" : "Новый пациент"}
          </Button>
        </div>
      </section>

      <section
        className="reg-editor panel"
        ref={editor}
        tabIndex={-1}
        aria-labelledby="patient-editor"
      >
        <h2 id="patient-editor">{selected ? "Карточка пациента" : "Новая карточка пациента"}</h2>
        {selected && (
          <p>
            <strong>{selected.fullName}</strong>
          </p>
        )}
        <p className="hint">
          {childCard
            ? "Детская карта. Для сохранения нужна очная сверка. Права представителя оформляются отдельно."
            : "Для детской карты укажите дату рождения ребёнка. Перед сохранением проверьте совпадения в поиске."}
        </p>
        <Form onSubmit={() => handleSave()}>
          <div className="reg-card-fields">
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
              error={birthError}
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
            <Btn primary submit disabled={a.busy || isLocked || !!birthError}>
              {childCard
                ? "Сверить детскую карту…"
                : selected
                  ? "Сохранить карточку"
                  : "Создать пациента"}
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
                {p.fullName} · {p.birthDate} · {p.identityRef || "Документ не указан"}{" "}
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
        {verifying && (
          <MinorVerification
            card={card}
            selected={selected}
            onClose={() => setVerifying(false)}
            onSave={(saved) => {
              handlePick(saved);
              patients.reload();
              a.setNote("Детская карта сохранена после очной проверки.");
              requestAnimationFrame(() => editor.current?.focus());
            }}
          />
        )}
        {selected?.name &&
          (editing ? (
            <p role="status">
              Перед управлением доступом сохраните изменения карты или выберите её заново.
            </p>
          ) : childCard ? (
            <FamilyRepresentatives
              key={`${selected.name}:${selected.etag}`}
              patient={selected}
              name={selected.name}
            />
          ) : (
            <PortalLink
              key={`${selected.name}:${selected.etag}`}
              patient={selected}
              name={selected.name}
            />
          ))}
      </section>
    </>
  );
}
