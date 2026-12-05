import { allSettled, fork } from "effector";
import { expect, test } from "vitest";

import {
  $session,
  $sessionExpired,
  type Session,
  sessionExpired,
  sessionExpiredDismissed,
  signedIn,
  signedOut,
} from "./session";

const registrar: Session = {
  token: "token-registrar",
  staff: {
    name: "staff/u1",
    fullName: "Тестовый Регистратор",
    role: "registrar",
    login: "login-registrar",
  },
};

test("вход и выход обновляют $session через публичный фасад", async () => {
  const scope = fork();

  await allSettled(signedIn, { scope, params: registrar });
  expect(scope.getState($session)).toEqual(registrar);

  await allSettled(signedOut, { scope });
  expect(scope.getState($session)).toBeNull();
});

test("истечение и dismiss управляют $sessionExpired", async () => {
  const scope = fork();

  await allSettled(sessionExpired, { scope });
  expect(scope.getState($sessionExpired)).toBe(true);

  await allSettled(sessionExpiredDismissed, { scope });
  expect(scope.getState($sessionExpired)).toBe(false);

  await allSettled(sessionExpired, { scope });
  await allSettled(signedIn, { scope, params: registrar });
  expect(scope.getState($sessionExpired)).toBe(false);
});
