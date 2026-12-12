import { createContext, type ReactNode, useContext, useLayoutEffect, useState } from "react";
import { Alert, Button, TextInput } from "@gravity-ui/uikit";
import { Link } from "@tanstack/react-router";
import { useUnit } from "effector-react";

import { ApiError, type Model } from "../../shared/api";
import { Field as SharedField, RitmBrand, ThemeSwitcher } from "../../shared/ui";
import { portal } from "./api";
import { codeSaved, readSession, sessionOpened } from "./session";
import styles from "./Account.module.css";

export function message(error: unknown) {
  if (error instanceof ApiError && error.code === 8)
    return "Слишком много попыток. Попробуйте позже.";
  return error instanceof Error
    ? error.message
    : "Не удалось выполнить операцию. Попробуйте ещё раз.";
}

// SharedField управляет датой без name, поэтому FormData не собирает её автоматически.
const DateValues = createContext<Map<string, string> | null>(null);

function DateField({
  name,
  label,
  value,
  autoComplete,
}: {
  name: string;
  label: string;
  value?: string;
  autoComplete: string;
}) {
  const values = useContext(DateValues);
  const [date, setDate] = useState(value ?? "");
  useLayoutEffect(() => {
    values?.set(name, date);
    return () => {
      values?.delete(name);
    };
  }, [values, name, date]);
  return (
    <SharedField
      type="date"
      label={label}
      value={date}
      onChange={setDate}
      autoComplete={autoComplete}
      required
    />
  );
}

export function Form({
  children,
  submit,
  action,
}: {
  children?: ReactNode;
  submit: string;
  action: (data: FormData) => Promise<void>;
}) {
  const [dates] = useState(() => new Map<string, string>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className={styles.stack}
      aria-busy={busy}
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const data = new FormData(event.currentTarget);
        for (const [name, value] of dates) data.set(name, value);
        setBusy(true);
        setError("");
        try {
          await action(data);
        } catch (reason) {
          setError(message(reason));
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy} className={styles.stack}>
        <DateValues.Provider value={dates}>{children}</DateValues.Provider>
      </fieldset>
      {error && (
        <div role="alert">
          <Alert theme="danger" message={error} />
        </div>
      )}
      <Button type="submit" size="xl" view="action" loading={busy}>
        {submit}
      </Button>
    </form>
  );
}

export function Field({
  name,
  label,
  type = "text",
  autoComplete,
  value,
}: {
  name: string;
  label: string;
  type?: "text" | "tel" | "password" | "date";
  autoComplete: string;
  value?: string;
}) {
  if (type === "date") {
    return <DateField name={name} label={label} value={value} autoComplete={autoComplete} />;
  }
  return (
    <div className={styles.field}>
      <label htmlFor={name}>{label}</label>
      <TextInput
        id={name}
        name={name}
        type={type}
        size="xl"
        defaultValue={value}
        autoComplete={autoComplete}
        controlProps={{ required: true }}
      />
    </div>
  );
}

export function NewPassword() {
  return (
    <>
      <Field
        name="password"
        label="Новый пароль (от 12 символов)"
        type="password"
        autoComplete="new-password"
      />
      <Field name="repeat" label="Повторите пароль" type="password" autoComplete="new-password" />
    </>
  );
}

export function newPassword(data: FormData) {
  const password = String(data.get("password"));
  if (password !== data.get("repeat")) throw new Error("Пароли не совпадают.");
  return password;
}

function AccessCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className={styles.access}>
      <section className={`${styles.panel} ${styles.stack}`}>
        <div className={styles.row}>
          <RitmBrand />
          <ThemeSwitcher />
        </div>
        <h1>{title}</h1>
        {children}
      </section>
    </main>
  );
}

export function RecoveryCode({ code }: { code: string }) {
  const saved = useUnit(codeSaved);
  return (
    <AccessCard title="Сохраните код восстановления">
      <p>
        Показываем его только один раз. Он заменяет SMS при восстановлении доступа. Храните код
        отдельно от пароля.
      </p>
      <code className={styles.code}>{code}</code>
      <Button size="xl" view="action" onClick={() => saved()}>
        Код сохранён, продолжить
      </Button>
    </AccessCard>
  );
}

const actions = { login: "Войти", register: "Создать аккаунт", recover: "Восстановить доступ" };
export type AccessMode = keyof typeof actions;

export function Account({ mode, notice }: { mode: AccessMode; notice: string }) {
  const open = useUnit(sessionOpened);
  async function submit(data: FormData) {
    const login = String(data.get("login")).trim();
    if (!login) throw new Error("Укажите логин.");
    const password = mode === "login" ? String(data.get("password")) : newPassword(data);
    const body =
      mode === "recover"
        ? { login, code: String(data.get("code")).trim(), newPassword: password }
        : { login, password };
    try {
      open(readSession(await portal<Model<"PortalSession">>("", `/v1/portal:${mode}`, body)));
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === 6 && mode === "register")
          throw new Error("Этот логин уже занят. Выберите другой.");
        if (error.code === 16 || error.code === 5 || error.code === 7) {
          throw new Error(
            mode === "recover"
              ? "Проверьте логин и одноразовый код."
              : "Неверный логин или пароль.",
          );
        }
      }
      throw error;
    }
  }
  return (
    <AccessCard title={mode === "login" ? "Кабинет пациента" : actions[mode]}>
      {notice && <Alert theme="warning" message={notice} />}
      {mode === "recover" && (
        <p>
          Введите одноразовый код. Если код утрачен, а карта подключена, обратитесь с документом в
          регистратуру. По телефону восстановить доступ нельзя.
        </p>
      )}
      <Form submit={actions[mode]} action={submit}>
        <Field name="login" label="Логин" autoComplete="username" />
        {mode === "recover" && (
          <Field name="code" label="Код восстановления" autoComplete="one-time-code" />
        )}
        {mode === "login" ? (
          <Field name="password" label="Пароль" type="password" autoComplete="current-password" />
        ) : (
          <NewPassword />
        )}
      </Form>
      <div className={styles.row}>
        {mode !== "login" && <Link to="/patient/login">Войти</Link>}
        {mode !== "register" && <Link to="/patient/register">Регистрация</Link>}
        {mode === "login" && <Link to="/patient/recover">Забыли пароль?</Link>}
      </div>
      <div className={styles.row}>
        <a href="/">На главную</a>
        <Link to="/login">Сотрудникам</Link>
      </div>
    </AccessCard>
  );
}
