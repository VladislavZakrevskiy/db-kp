import { Button, Dialog, Skeleton } from "@gravity-ui/uikit";
import { useEffect, useState } from "react";

import type { Model } from "../../../shared/api";
import { fmt, useAction, useRead } from "../../../shared/lib";
import { Confirm, Field, Notice } from "../../../shared/ui";
import { portalApi } from "../portal-api";
import type { Patient } from "./types";

const actions = {
  link: "Подключить кабинет",
  recovery: "Выдать код восстановления",
  suspend: "Приостановить связь",
  revoke: "Отозвать связь",
};
type Action = keyof typeof actions;

export function PortalLink({ patient, name }: { patient: Patient; name: string }) {
  const link = useRead(name, (signal) => portalApi.link(name, signal));
  const [action, setAction] = useState<Action>();
  const [note, setNote] = useState("");
  const active = link.data?.status === "active";
  const suspended = link.data?.status === "suspended";

  function trigger(kind: Action) {
    return (
      <Button
        size="l"
        view={kind === "revoke" ? "outlined-danger" : "normal"}
        onClick={() => {
          setNote("");
          setAction(kind);
        }}
      >
        {actions[kind]}…
      </Button>
    );
  }

  return (
    <section aria-label="Кабинет пациента" className="reg-portal">
      <h3>Кабинет пациента</h3>
      {link.loading && <Skeleton className="reg-link-skeleton" />}
      {link.data && (
        <p role="status">
          {active ? "Карта подключена" : suspended ? "Связь приостановлена" : "Карта не подключена"}
          {link.data.login && ` · ${link.data.login}`}
        </p>
      )}
      <Notice error={link.error} note={note} />
      <div className="actions">
        {link.data && !link.data.status && trigger("link")}
        {active && trigger("recovery")}
        {active && trigger("suspend")}
        {(active || suspended) && trigger("revoke")}
        <Button
          size="l"
          disabled={link.loading}
          onClick={() => {
            setNote("");
            link.refresh();
          }}
        >
          Проверить связь
        </Button>
      </div>
      {action && link.data && (
        <PortalCommand
          action={action}
          patient={patient}
          name={name}
          link={link.data}
          close={(message) => {
            setAction(undefined);
            if (message !== undefined) {
              setNote(message);
              link.refresh();
            }
          }}
        />
      )}
    </section>
  );
}

function PortalCommand({
  action,
  patient,
  name,
  link,
  close,
}: {
  action: Action;
  patient: Patient;
  name: string;
  link: Model<"ChartLink">;
  close: (message?: string) => void;
}) {
  const [input, setInput] = useState("");
  const [issued, setIssued] = useState<Model<"PortalCode">>();
  const [visible, setVisible] = useState(false);
  const command = useAction();
  const recovery = action === "recovery";
  const issuing = recovery || action === "link";
  const suspend = action === "suspend";
  const card = (
    <p>
      {patient.fullName} · {patient.birthDate} · {patient.identityRef || "без документа"} · {name}
    </p>
  );

  useEffect(() => {
    if (!issued?.expiresAt) return;
    const timer = window.setTimeout(
      () => close("Срок действия кода истёк."),
      Date.parse(issued.expiresAt) - Date.now(),
    );
    return () => window.clearTimeout(timer);
  }, [issued, close]);

  function submit() {
    void command.run(async () => {
      if (issuing) {
        const result = await portalApi.issue(
          name,
          recovery ? { recovery: true } : { ticket: input.trim() },
        );
        setInput("");
        if (recovery && result.login !== link.login) {
          close("Связь изменилась. Код не передавайте, повторите сверку.");
          return;
        }
        setIssued(result);
      } else {
        await portalApi.revoke(name, { etag: link.etag, reason: input.trim(), suspend });
        close(
          suspend ? "Связь приостановлена. Сеансы завершены." : "Связь отозвана. Сеансы завершены.",
        );
      }
    });
  }

  if (issued) {
    const title = recovery ? "Одноразовый код восстановления" : "Одноразовый код подключения";
    return (
      <Dialog open aria-label={title} maxWidth="s" onClose={() => close("")} hasCloseButton>
        <Dialog.Header caption={title} />
        <Dialog.Body>
          {card}
          <p>
            Сверьте с пациентом логин: <strong>{issued.login}</strong>. При несовпадении закройте
            окно, не передавая код.
          </p>
          {visible ? (
            <div role="status">
              <strong>{issued.code}</strong> · до {fmt(issued.expiresAt)} МСК
              <p>
                {recovery
                  ? "Пациент сам задаёт новый пароль при восстановлении."
                  : "Пациент вводит код в профиле. Затем проверьте связь с картой."}
              </p>
            </div>
          ) : (
            <Button size="l" onClick={() => setVisible(true)}>
              Логин сверен, показать код
            </Button>
          )}
        </Dialog.Body>
        <Dialog.Footer textButtonApply="Закрыть" onClickButtonApply={() => close("")} />
      </Dialog>
    );
  }

  return (
    <Confirm
      open
      title={actions[action]}
      danger={!issuing}
      busy={command.busy}
      confirmLabel={issuing ? "Личность проверена, выдать код" : actions[action]}
      disabled={(!recovery && !input.trim()) || (!issuing && !link.etag)}
      onClose={() => close(command.error ? "" : undefined)}
      onConfirm={submit}
    >
      {card}
      {link.login && <p>Логин: {link.login}</p>}
      {issuing ? (
        <>
          <p>
            Только после очной проверки документа. Передайте код лично. Новая выдача аннулирует
            предыдущий код.
          </p>
          {!recovery && (
            <p>
              Пациент начинает подключение в профиле. Сначала назначьте карту его будущим броням,
              при пересечении согласуйте перенос или отмену.
            </p>
          )}
        </>
      ) : (
        <p>
          Доступ к карте и текущие сеансы прекратятся. Записи сохранятся.{" "}
          {suspend
            ? "До разбора спора новое подключение заблокировано."
            : "Для повторного подключения потребуется новая сверка."}
        </p>
      )}
      {!recovery && (
        <Field
          label={issuing ? "Номер сверки из профиля" : "Причина"}
          value={input}
          onChange={setInput}
          required
          disabled={command.busy}
        />
      )}
      <Notice error={command.error} />
    </Confirm>
  );
}
