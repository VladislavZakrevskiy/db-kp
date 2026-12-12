import { allSettled, fork } from "effector";
import { afterEach, expect, test, vi } from "vitest";

import { portal, unauthorized } from "./api";
import {
  $session,
  $token,
  codeSaved,
  passwordChanged,
  profileUpdated,
  sessionClosed,
  sessionOpened,
} from "./session";

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

test("после выхода запоздалые ответы старой сессии не меняют новый кабинет", async () => {
  const scope = fork();
  const first = { token: "one", profile: { login: "first", linked: true } };
  const second = { token: "two", profile: { login: "second" } };
  await allSettled(sessionOpened, { scope, params: first });
  sessionStorage.setItem("mis.patient.book.first", JSON.stringify({ name: "appointments/old" }));
  sessionStorage.setItem("staff", "untouched");
  await allSettled(sessionClosed, { scope, params: first.token });
  await allSettled(profileUpdated, { scope, params: first });
  expect(scope.getState($session)).toBeNull();
  await allSettled(sessionOpened, { scope, params: second });
  await allSettled(passwordChanged, { scope, params: { token: first.token, next: first } });
  await allSettled(unauthorized, { scope, params: first.token });
  expect(scope.getState($session)).toEqual(second);
  await allSettled(unauthorized, { scope, params: second.token });
  expect(scope.getState($session)).toBeNull();
  expect(scope.getState($token)).toBe("");
  expect(sessionStorage.getItem("mis.patient.book.first")).toBeNull();
  expect(sessionStorage.getItem("staff")).toBe("untouched");
});

test("проверка профиля не теряет одноразовый код и не возвращает его после подтверждения", async () => {
  const scope = fork();
  const profile = { token: "session", profile: { login: "user" } };
  await allSettled(sessionOpened, { scope, params: { ...profile, recoveryCode: "secret" } });
  await allSettled(profileUpdated, { scope, params: profile });
  expect(scope.getState($session)?.recoveryCode).toBe("secret");
  expect(JSON.stringify(sessionStorage)).not.toContain("secret");
  await allSettled(codeSaved, { scope });
  await allSettled(profileUpdated, { scope, params: profile });
  expect(scope.getState($session)?.recoveryCode).toBeUndefined();
});

test("повторное подключение: gRPC-код отказа сохраняется в Error", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ code: 7 }, { status: 403 }));
  await expect(portal("token", "/v1/me:confirmLink", { code: "spent" })).rejects.toMatchObject({
    name: "ApiError",
    code: 7,
  });
});
