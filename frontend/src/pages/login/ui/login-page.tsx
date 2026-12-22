import { useEffect, useState } from "react";
import { Alert, Button, TextInput } from "@gravity-ui/uikit";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useUnit } from "effector-react";

import { api } from "../../../shared/api";
import { $session, isRole, parseSession, signedIn } from "../../../shared/lib";
import { RitmBrand, ThemeSwitcher } from "../../../shared/ui";
import styles from "../login.module.css";

export function LoginPage() {
  const nav = useNavigate();
  const search = useSearch({ from: "/login" });
  const session = useUnit($session);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const role = session?.staff?.role;
    if (!isRole(role)) return;
    if (search.next) window.location.replace(search.next);
    else void nav({ to: `/${role}`, replace: true });
  }, [session, nav, search.next]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !login.trim() || !password) return;
    setBusy(true);
    setError("");

    try {
      const s = parseSession(await api.login({ login, password }));
      if (!s) {
        throw new Error("В ответе нет действующей сессии сотрудника.");
      }

      signedIn(s);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось выполнить вход. Повторите попытку.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className={styles.auth}>
      <div className={styles.content}>
        <div className={styles.brand}>
          <RitmBrand />
          <ThemeSwitcher />
        </div>
        <h1>Продолжить работу</h1>
        <form onSubmit={handleSubmit} noValidate aria-busy={busy}>
          <div>
            <label htmlFor="login">Логин</label>
            <TextInput
              id="login"
              size="l"
              value={login}
              onUpdate={setLogin}
              autoComplete="username"
              hasClear
            />
          </div>
          <div>
            <label htmlFor="password">Пароль</label>
            <TextInput
              id="password"
              size="l"
              type="password"
              value={password}
              onUpdate={setPassword}
              autoComplete="current-password"
            />
          </div>
          {error && (
            <div role="alert">
              <Alert theme="danger" view="outlined" message={error} />
            </div>
          )}
          <Button
            type="submit"
            view="action"
            size="l"
            width="max"
            loading={busy}
            disabled={!login.trim() || !password}
          >
            Войти
          </Button>
        </form>
        <a href="/">На главную</a>
      </div>
    </main>
  );
}
