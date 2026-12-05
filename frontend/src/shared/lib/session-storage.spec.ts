import { beforeEach, expect, test, vi } from "vitest";

import {
  clearStoredSession,
  parseSession,
  persistSession,
  restoreSession,
  SESSION_KEY,
  type Session,
} from "./session-storage";

const registrar: Session = {
  token: "token-registrar",
  staff: {
    name: "staff/u1",
    fullName: "Тестовый Регистратор",
    role: "registrar",
    login: "login-registrar",
  },
};

const newer: Session = {
  ...registrar,
  token: "token-registrar-2",
};

async function loadModel() {
  vi.resetModules();
  const { allSettled, fork } = await import("effector");
  const model = await import("./session-storage");
  return { allSettled, fork, ...model };
}

beforeEach(() => {
  sessionStorage.clear();
});

test("валидная сессия читается и переживает F5", async () => {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(registrar));

  const { $session } = await loadModel();

  expect($session.getState()).toEqual(registrar);
});

test("повреждённый JSON стирается при восстановлении", async () => {
  sessionStorage.setItem(SESSION_KEY, "{not json");

  const { $session } = await loadModel();

  expect($session.getState()).toBeNull();
  expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
});

test("неполная сессия считается повреждённой", () => {
  expect(parseSession(null)).toBeNull();
  expect(parseSession("token")).toBeNull();
  expect(parseSession({ token: "token-registrar" })).toBeNull();
  expect(
    parseSession({
      token: "token-registrar",
      staff: { role: "chef", name: "staff/u1", fullName: "Кто-то" },
    }),
  ).toBeNull();
  expect(parseSession({ token: "", staff: registrar.staff })).toBeNull();
  expect(
    parseSession({ token: "token-registrar", staff: { ...registrar.staff, name: "" } }),
  ).toBeNull();
  expect(parseSession(registrar)).toEqual(registrar);
});

test("вход пишет сессию, выход стирает", async () => {
  const { allSettled, fork, signedIn, signedOut, $session } = await loadModel();
  const scope = fork();

  await allSettled(signedIn, { scope, params: registrar });
  expect(scope.getState($session)).toEqual(registrar);
  expect(sessionStorage.getItem(SESSION_KEY)).toBe(JSON.stringify(registrar));

  await allSettled(signedOut, { scope });
  expect(scope.getState($session)).toBeNull();
  expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
});

test("401 по текущему токену разлогинивает и объясняет истечение", async () => {
  const { allSettled, fork, signedIn, unauthorized, $session, $sessionExpired } =
    await loadModel();
  const scope = fork();

  await allSettled(signedIn, { scope, params: registrar });
  await allSettled(unauthorized, { scope, params: registrar.token });

  expect(scope.getState($session)).toBeNull();
  expect(scope.getState($sessionExpired)).toBe(true);
  expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
});

test("401 старой сессии не разлогинивает новую", async () => {
  const { allSettled, fork, signedIn, unauthorized, $session, $sessionExpired } =
    await loadModel();
  const scope = fork();

  await allSettled(signedIn, { scope, params: newer });
  await allSettled(unauthorized, { scope, params: registrar.token });

  expect(scope.getState($session)).toEqual(newer);
  expect(scope.getState($sessionExpired)).toBe(false);
  expect(sessionStorage.getItem(SESSION_KEY)).toBe(JSON.stringify(newer));
});

test("предупреждение об истечении сбрасывается по dismiss и новому входу", async () => {
  const {
    allSettled,
    fork,
    signedIn,
    sessionExpired,
    sessionExpiredDismissed,
    $sessionExpired,
  } = await loadModel();
  const scope = fork();

  await allSettled(sessionExpired, { scope });
  expect(scope.getState($sessionExpired)).toBe(true);

  await allSettled(sessionExpiredDismissed, { scope });
  expect(scope.getState($sessionExpired)).toBe(false);

  await allSettled(sessionExpired, { scope });
  await allSettled(signedIn, { scope, params: registrar });
  expect(scope.getState($sessionExpired)).toBe(false);
});

test("запись и очистка хранилища", () => {
  persistSession(registrar);
  expect(sessionStorage.getItem(SESSION_KEY)).toBe(JSON.stringify(registrar));

  clearStoredSession();
  expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();

  expect(restoreSession()).toBeNull();
});
