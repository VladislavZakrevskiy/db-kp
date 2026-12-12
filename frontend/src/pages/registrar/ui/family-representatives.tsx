import { Button, Checkbox, Skeleton } from "@gravity-ui/uikit";
import { useEffect, useRef, useState } from "react";

import type { Model } from "../../../shared/api";
import { fmt, local, stamp, useAction, useRead } from "../../../shared/lib";
import { Confirm, Field, Notice } from "../../../shared/ui";
import { familyApi, useFamilyRequestId } from "./family-api";
import { majorityDate } from "./family-minor";
import type { Patient } from "./types";

const rights: Record<string, string> = {
  BOOK: "Запись и организационные сведения",
  MANAGE: "Перенос и отмена визитов",
  MEDICAL: "Выданные медицинские материалы и курсы",
};

type Representation = Model<"Representation">;
type Operation = { type: "grant" } | { type: "SUSPENDED" | "REVOKED"; item: Representation };
type Recipient = { patient: Patient; name: string };

function Basis({ item }: { item: Representation }) {
  return (
    <div className="reg-family-basis">
      <strong>{item.basisRef}</strong> · <code>{item.name}</code>
      <p>
        С {fmt(item.validFrom)} до {fmt(item.validUntil)} МСК
      </p>
      <p>{item.permissions?.map((key) => rights[key] ?? key).join(" · ")}</p>
    </div>
  );
}

export function FamilyRepresentatives({ patient, name }: Recipient) {
  const list = useRead(name, (signal) => familyApi.list(name, signal));
  const [operation, setOperation] = useState<Operation>();
  const [note, setNote] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const [now, setNow] = useState(Date.now);
  const adultAt = stamp(`${majorityDate(patient.birthDate!)}T00:00`);
  const adult = now >= Date.parse(adultAt);
  const refresh = list.refresh;
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 15000);
    function onFocus() {
      tick();
      if (!operation) refresh();
    }
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [operation, refresh]);

  function open(next: Operation) {
    setNote("");
    setOperation(next);
  }

  return (
    <section className="reg-portal" aria-label="Представители ребёнка">
      <h3 ref={heading} tabIndex={-1}>
        Представители ребёнка · {patient.fullName}
      </h3>
      <p>
        Это не подключение личного кабинета. У каждого представителя своё основание. Доступ
        прекращается не позднее {fmt(adultAt)} МСК, в день совершеннолетия.
      </p>
      <div className="actions">
        <Button
          size="l"
          view="action"
          disabled={!list.data || adult}
          onClick={() => open({ type: "grant" })}
        >
          Выдать права…
        </Button>
        <Button size="l" disabled={list.loading} onClick={refresh}>
          Обновить основания
        </Button>
      </div>
      <Notice note={note} error={list.error} />
      {list.loading && <Skeleton className="reg-family-skeleton" />}
      {list.data && !list.data.items?.length && <p>Оснований пока нет.</p>}
      {list.data?.items?.map((item) => {
        const expired = adult || now >= Date.parse(item.validUntil!);
        const active = item.status === "ACTIVE" && !expired;
        const state =
          item.status === "REVOKED"
            ? "Отозвано"
            : item.status === "SUSPENDED"
              ? "Приостановлено"
              : expired
                ? "Срок истёк"
                : now < Date.parse(item.validFrom!)
                  ? "Ещё не действует"
                  : "Действует";
        return (
          <article
            key={item.name}
            className="panel"
            aria-label={`Основание ${item.basisRef} · ${item.name}`}
          >
            <h4>{state}</h4>
            <Basis item={item} />
            <div className="actions">
              {active && (
                <Button size="l" onClick={() => open({ type: "SUSPENDED", item })}>
                  Приостановить…
                </Button>
              )}
              {(active || item.status === "SUSPENDED") && (
                <Button
                  size="l"
                  view="outlined-danger"
                  onClick={() => open({ type: "REVOKED", item })}
                >
                  Отозвать…
                </Button>
              )}
            </div>
          </article>
        );
      })}
      {operation && (
        <FamilyCommand
          operation={operation}
          name={name}
          patient={patient}
          adultAt={adultAt}
          now={now}
          close={(message) => {
            setOperation(undefined);
            if (message !== undefined) {
              setNote(message);
              refresh();
              requestAnimationFrame(() => heading.current?.focus());
            }
          }}
        />
      )}
    </section>
  );
}

function FamilyCommand({
  operation,
  name,
  patient,
  adultAt,
  now,
  close,
}: Recipient & {
  operation: Operation;
  adultAt: string;
  now: number;
  close: (message?: string) => void;
}) {
  const [ticket, setTicket] = useState("");
  const [reference, setReference] = useState("");
  const [from, setFrom] = useState(() => local(new Date().toISOString()));
  const [until, setUntil] = useState("");
  const [permissions, setPermissions] = useState<string[]>([]);
  const command = useAction();
  const requestId = useFamilyRequestId();
  const grant = operation.type === "grant";
  const suspend = operation.type === "SUSPENDED";
  const periodError =
    from && from >= local(adultAt)
      ? "Начало должно быть до совершеннолетия."
      : until && until <= from
        ? "Конец должен быть позже начала."
        : until && until <= local(new Date(now).toISOString())
          ? "Срок уже истёк."
          : undefined;
  const invalid =
    !reference.trim() ||
    (grant &&
      (!ticket.trim() ||
        !from ||
        !until ||
        !!periodError ||
        !permissions.length ||
        now >= Date.parse(adultAt)));

  function submit() {
    void command.run(async () => {
      if (operation.type === "grant") {
        const body = {
          patient: name,
          ticket: ticket.trim(),
          basisRef: reference.trim(),
          validFrom: stamp(from),
          validUntil: stamp(until),
          permissions,
        };
        await familyApi.grant({ ...body, requestId: requestId(body) });
        close("Основание оформлено. Проверьте срок и права в списке.");
      } else {
        const body = {
          etag: operation.item.etag,
          status: operation.type,
          reason: reference.trim(),
        };
        await familyApi.change(operation.item.name!, { ...body, requestId: requestId(body) });
        close(suspend ? "Основание приостановлено." : "Основание отозвано.");
      }
    });
  }

  return (
    <Confirm
      open
      title={
        grant ? "Права представителя" : suspend ? "Приостановить основание?" : "Отозвать основание?"
      }
      confirmLabel={
        grant ? "Документы сверены, выдать права" : suspend ? "Приостановить" : "Отозвать"
      }
      danger={!grant}
      busy={command.busy}
      disabled={invalid}
      onConfirm={submit}
      onClose={() => close(command.error ? "" : undefined)}
    >
      <p>
        Ребёнок: <strong>{patient.fullName}</strong> · {patient.birthDate} ·{" "}
        {patient.identityRef || "без документа"}
      </p>
      {operation.type === "grant" ? (
        <>
          <p>
            Очно сверьте личность взрослого и документ о полномочиях. Попросите одноразовый номер из
            раздела «Семья», не код подключения своей карты.
          </p>
          <Field
            label="Номер подтверждения представителя"
            value={ticket}
            onChange={setTicket}
            required
            disabled={command.busy}
          />
          <Field
            label="Основание полномочий"
            value={reference}
            onChange={setReference}
            required
            disabled={command.busy}
          />
          <Field
            type="datetime-local"
            label="Действует с (МСК)"
            value={from}
            onChange={setFrom}
            required
            disabled={command.busy}
          />
          <Field
            type="datetime-local"
            label="Действует до (МСК)"
            value={until}
            onChange={setUntil}
            required
            disabled={command.busy}
          />
          {periodError && <p role="alert">{periodError}</p>}
          {until > local(adultAt) && (
            <p>Доступ прекратится раньше окончания срока: {fmt(adultAt)} МСК.</p>
          )}
          <p>
            Выберите хотя бы одно право. Запись сама по себе не открывает медицинские материалы.
          </p>
          {Object.entries(rights).map(([key, label]) => (
            <Checkbox
              key={key}
              content={label}
              checked={permissions.includes(key)}
              disabled={command.busy}
              onUpdate={(checked) =>
                setPermissions((prev) => (checked ? [...prev, key] : prev.filter((p) => p !== key)))
              }
            />
          ))}
        </>
      ) : (
        <>
          <Basis item={operation.item} />
          <p>
            Доступ прекратится только по этому основанию. Записи и права других представителей
            сохранятся. Для новой выдачи нужна повторная проверка.
          </p>
          <Field
            label="Причина"
            value={reference}
            onChange={setReference}
            required
            disabled={command.busy}
          />
        </>
      )}
      <Notice error={command.error} />
    </Confirm>
  );
}
