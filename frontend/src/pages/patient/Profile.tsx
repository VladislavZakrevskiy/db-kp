import { useState } from "react";
import { Button } from "@gravity-ui/uikit";
import { useUnit } from "effector-react";

import { ApiError, type Model } from "../../shared/api";
import { Field, Form, NewPassword, newPassword } from "./Account";
import { portal, type PortalProfile, updateProfile } from "./api";
import { useFamily, useRecipient } from "./family";
import { passwordChanged, profileUpdated, readSession, type Session } from "./session";
import styles from "./Account.module.css";

function Chart({ token, profile }: Session) {
  const [ticket, setTicket] = useState<Model<"LinkTicket">>();
  const update = useUnit(profileUpdated);
  return (
    <section className={`${styles.panel} ${styles.stack}`}>
      <h2>Медкарта {profile.linked ? "подключена" : "не подключена"}</h2>
      {profile.linked ? (
        <p>Доступны записи из регистратуры и выданные врачом материалы.</p>
      ) : (
        <>
          <p>
            Можно записаться без карты. Чтобы видеть историю, покажите документ и номер подключения
            в регистратуре. Затем введите выданный лично код.
          </p>
          {ticket && (
            <>
              <p>Номер подключения</p>
              <code className={styles.code}>{ticket.ticket}</code>
              {ticket.expiresAt && (
                <p>
                  До{" "}
                  {new Date(ticket.expiresAt).toLocaleString("ru-RU", {
                    timeZone: "Europe/Moscow",
                  })}{" "}
                  (Москва)
                </p>
              )}
            </>
          )}
          <Form
            submit={ticket ? "Получить новый номер" : "Начать подключение"}
            action={async () => {
              setTicket(await portal<Model<"LinkTicket">>(token, "/v1/me:beginLink", {}));
            }}
          />
          <Form
            key={ticket?.ticket}
            submit="Подключить карту"
            action={async (data) => {
              const code = String(data.get("code")).trim();
              try {
                update({
                  token,
                  profile: await portal<PortalProfile>(token, "/v1/me:confirmLink", { code }),
                });
              } catch (error) {
                if (error instanceof ApiError && error.code === 7) {
                  throw new Error(
                    "Код недействителен или уже использован. Запросите новый в регистратуре.",
                  );
                }
                if (error instanceof ApiError && error.code === 9) {
                  throw new Error(
                    "Не удалось подключить карту. Сверьте код и возможные пересечения записей в регистратуре.",
                  );
                }
                throw error;
              }
            }}
          >
            <Field
              name="code"
              label="Одноразовый код из регистратуры"
              autoComplete="one-time-code"
            />
          </Form>
        </>
      )}
      <p>
        Если данные чужие или в них ошибка, сразу обратитесь в регистратуру лично или по телефону.
      </p>
    </section>
  );
}

export function Profile({
  session,
  onLogout,
  onSaved,
}: {
  session: Session;
  onLogout: (all: boolean) => void;
  onSaved?: () => void;
}) {
  const { token, profile } = session;
  const [saved, setSaved] = useState(false);
  const [update, rotate] = useUnit([profileUpdated, passwordChanged]);
  const { open } = useFamily();
  const { self } = useRecipient();
  if (!self)
    return (
      <section className={`${styles.panel} ${styles.stack}`}>
        <h1>Семья</h1>
        <p>
          Профиль и безопасность относятся к вашему аккаунту. Для изменения данных выберите «Я».
        </p>
        <Button size="xl" onClick={open}>
          Выбрать получателя
        </Button>
      </section>
    );
  return (
    <div className={styles.stack}>
      <h1>Профиль и безопасность</h1>
      <div className={styles.row}>
        <Button size="xl" onClick={open}>
          Семья
        </Button>
        <span>Подключение ребёнка, права и сроки доступа</span>
      </div>
      <div className={styles.columns}>
        <section className={`${styles.panel} ${styles.stack}`}>
          <h2>Личные данные</h2>
          <p>
            Логин: <bdi>{profile.login}</bdi>
          </p>
          <p>Самостоятельная запись доступна с 18 лет. Эти данные не меняют медкарту.</p>
          <Form
            key={profile.etag}
            submit={onSaved ? "Сохранить и вернуться к записи" : "Сохранить данные"}
            action={async (data) => {
              setSaved(false);
              const next = await updateProfile(token, {
                fullName: String(data.get("fullName")).trim(),
                phone: String(data.get("phone")).trim(),
                birthDate: String(data.get("birthDate")),
                etag: profile.etag,
              });
              update({ token, profile: next });
              setSaved(true);
              onSaved?.();
            }}
          >
            <Field
              name="fullName"
              label="Фамилия, имя и отчество (если есть)"
              autoComplete="name"
              value={profile.fullName}
            />
            <Field
              name="phone"
              label="Телефон"
              type="tel"
              autoComplete="tel"
              value={profile.phone}
            />
            <Field
              name="birthDate"
              label="Дата рождения"
              type="date"
              autoComplete="bday"
              value={profile.birthDate}
            />
          </Form>
          {saved && <p role="status">Данные сохранены.</p>}
        </section>
        <Chart key={profile.etag} {...session} />
        <section className={`${styles.panel} ${styles.stack}`}>
          <h2>Смена пароля</h2>
          <p>
            Старый код восстановления перестанет действовать. На других устройствах понадобится
            войти заново.
          </p>
          <Form
            submit="Сменить пароль"
            action={async (data) => {
              const response = await portal<Model<"PortalSession">>(
                token,
                "/v1/me:changePassword",
                {
                  currentPassword: String(data.get("currentPassword")),
                  newPassword: newPassword(data),
                },
              );
              rotate({ token, next: readSession(response) });
            }}
          >
            <Field
              name="currentPassword"
              label="Текущий пароль"
              type="password"
              autoComplete="current-password"
            />
            <NewPassword />
          </Form>
        </section>
        <section className={`${styles.panel} ${styles.stack}`}>
          <h2>Сеансы</h2>
          <Button size="xl" onClick={() => onLogout(false)}>
            Выйти на этом устройстве
          </Button>
          <Button size="xl" view="outlined-danger" onClick={() => onLogout(true)}>
            Выйти на всех устройствах
          </Button>
        </section>
      </div>
    </div>
  );
}
