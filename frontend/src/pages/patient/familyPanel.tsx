import { useEffect, useRef, useState } from "react";
import { Button } from "@gravity-ui/uikit";

import type { Model } from "../../shared/api";
import { Form } from "./Account";
import { portal } from "./api";
import type { Grant } from "./family";
import styles from "./family.module.css";

const rights = [
  ["BOOK", "Запись на приём"],
  ["MANAGE", "Перенос и отмена"],
  ["MEDICAL", "Выданные материалы и курсы"],
] as const;
const moscow = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Moscow",
});

export function FamilyPanel({
  token,
  selected,
  items,
  failed,
  choose,
  refresh,
  close,
}: {
  token: string;
  selected?: string;
  items?: Grant[];
  failed: boolean;
  choose: (grant?: Grant) => void;
  refresh: () => void;
  close: () => void;
}) {
  const [ticket, setTicket] = useState<Model<"LinkTicket">>();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (!ticket?.expiresAt) return;
    const timer = window.setTimeout(
      () => setTicket(undefined),
      Math.max(0, Date.parse(ticket.expiresAt) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [ticket]);
  return (
    <section className={styles.panel} aria-labelledby="family-heading">
      <div className={styles.row}>
        <h2 id="family-heading" tabIndex={-1} ref={heading}>
          Семья
        </h2>
        <Button size="l" onClick={close}>
          Закрыть
        </Button>
      </div>
      <p>
        Выберите, для кого открываете кабинет. При смене получателя несохранённый ввод и выбор
        времени сбросятся.
      </p>
      <div className={styles.row}>
        <Button size="xl" disabled={!selected} onClick={() => choose()}>
          Я
        </Button>
        <Button size="xl" onClick={refresh}>
          Обновить список
        </Button>
      </div>
      {failed ? (
        <p role="alert">Не удалось проверить полномочия. Обновите список.</p>
      ) : !items ? (
        <p role="status">Проверяем полномочия…</p>
      ) : !items.length ? (
        <p>Сейчас нет действующих полномочий.</p>
      ) : (
        <div className={styles.cards}>
          {items.map((item) => (
            <section key={item.name} className={styles.card}>
              <h3>
                <bdi>{item.displayName}</bdi>
              </h3>
              {item.basisRef && (
                <p>
                  Основание: <bdi>{item.basisRef}</bdi>
                </p>
              )}
              <p>
                До{" "}
                <time dateTime={item.validUntil}>
                  {moscow.format(new Date(item.validUntil))} МСК
                </time>
              </p>
              <ul>
                {rights.map(
                  ([key, text]) => item.permissions.includes(key) && <li key={key}>{text}</li>,
                )}
              </ul>
              <Button
                size="xl"
                disabled={selected === item.name}
                onClick={() => choose(item)}
                aria-label={`Выбрать: ${item.displayName}${item.basisRef ? `, ${item.basisRef}` : ""}`}
              >
                {selected === item.name ? "Текущий получатель" : "Выбрать"}
              </Button>
            </section>
          ))}
        </div>
      )}
      <h3>Как подключить ребёнка</h3>
      <p>
        Укажите свою дату рождения в профиле. Покажите номер в регистратуре и подтвердите личность и
        право представлять ребёнка. Сам номер доступа не даёт. После проверки обновите список.
      </p>
      {ticket && (
        <div role="status" className={styles.card}>
          Номер для регистратуры
          <code className={styles.ticket}>{ticket.ticket}</code>
          {ticket.expiresAt && <span>До {moscow.format(new Date(ticket.expiresAt))} МСК</span>}
        </div>
      )}
      <Form
        submit={ticket ? "Получить новый номер" : "Получить номер для регистратуры"}
        action={async () => {
          setTicket(await portal<Model<"LinkTicket">>(token, "/v1/me:beginRepresentation", {}));
        }}
      />
    </section>
  );
}
