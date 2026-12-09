import { useEffect, useState } from "react";
import { Alert, Button, TextInput } from "@gravity-ui/uikit";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useUnit } from "effector-react";
import { CircleCheck, Lock, ShieldCheck, Stethoscope } from "@gravity-ui/icons";
import { api } from "../../../shared/api";
import { $session, signedIn } from "../../../shared/lib";
import styles from "../login.module.css";

const ROLES = {
  registrar: "Регистратура",
  doctor: "Кабинет врача",
  admin: "Администрирование",
} as const;

type Role = keyof typeof ROLES;

const isRole = (value: unknown): value is Role =>
  typeof value === "string" && Object.hasOwn(ROLES, value);

export function LoginPage() {
  const nav = useNavigate();
  const search = useSearch({ from: "/login" });
  const session = useUnit($session);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const handleLeave = (role: Role) => {
    if (search.next) window.location.replace(search.next);
    else void nav({ to: `/${role}`, replace: true });
  };

  useEffect(() => {
    if (!session) return;
    const role = session.staff?.role ?? "";
    if (isRole(role)) handleLeave(role);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, nav]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");

    try {
      const s = await api.login({ login, password });
      const role = s.staff?.role ?? "";

      if (!s.token || !s.staff?.fullName || !isRole(role)) {
        throw new Error("В ответе нет действующей сессии сотрудника.");
      }

      signedIn(s);
      handleLeave(role);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Не удалось выполнить вход. Повторите попытку.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.auth}>
      <aside className={styles.aside}>
        <a className="landing-brand" href="/" style={{ color: "#eef3ed" }}>
          <span className="mark" aria-hidden="true">
            +
          </span>
          Амбулатория
        </a>
        <div>
          <h2>Рабочее место начинается с одного входа.</h2>
          <p style={{ marginTop: 18 }}>
            Роль сотрудника проверяется на сервере при каждом запросе.
            Отключение действует сразу, даже если токен уже выдан.
          </p>
        </div>
        <ul className={styles.points}>
          <li>
            <Stethoscope width={20} height={20} />
            <span>
              Регистратор записывает, врач ведёт приём, администратор управляет
              доступом и публикацией витрин.
            </span>
          </li>
          <li>
            <ShieldCheck width={20} height={20} />
            <span>
              Полная карта открывается только по основанию: сегодняшняя запись,
              открытый приём или действующее направление.
            </span>
          </li>
          <li>
            <Lock width={20} height={20} />
            <span>
              Демонстрационные данные синтетические. Стенд не предназначен для
              реальных пациентов.
            </span>
          </li>
        </ul>
        <span style={{ color: "#9fb8ab", fontSize: 12 }}>
          МИС амбулаторного приёма · учебный стенд
        </span>
      </aside>

      <main className={styles.main}>
        <div className={styles.card}>
          <span className="eyebrow">Вход для сотрудника</span>
          <h1>Продолжить работу</h1>
          <p>Введите логин и пароль, выданные администратором клиники.</p>

          <form onSubmit={handleSubmit} noValidate>
            <div className={styles.fields}>
              <TextInput
                size="l"
                label="Логин"
                value={login}
                onUpdate={setLogin}
                autoComplete="username"
                hasClear
              />
              <TextInput
                size="l"
                type="password"
                label="Пароль"
                value={password}
                onUpdate={setPassword}
                autoComplete="current-password"
              />
            </div>

            {error && (
              <div style={{ marginTop: 16 }} role="alert">
                <Alert theme="danger" view="outlined" message={error} />
              </div>
            )}

            <div className={styles.actions}>
              <Button
                type="submit"
                view="action"
                size="l"
                loading={busy}
                disabled={!login.trim() || !password}
              >
                Войти
              </Button>
              <a href="/" style={{ fontSize: 13, color: "var(--brand)" }}>
                На главную
              </a>
            </div>
          </form>

          <div className={styles.hint}>
            <CircleCheck
              width={14}
              height={14}
              style={{ verticalAlign: "-2px", color: "var(--brand)" }}
            />{" "}
            Демонстрационный пароль — значение <code>DEMO_PASSWORD</code> из
            локального <code>.env</code>. Ошибка входа не различает неверный
            логин и пароль.
          </div>
        </div>
      </main>
    </div>
  );
}
