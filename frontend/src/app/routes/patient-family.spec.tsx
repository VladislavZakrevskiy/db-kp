import { webcrypto } from "node:crypto";
import {
  createControlledPromise,
  createMemoryHistory,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { fork } from "effector";
import { Provider } from "effector-react";
import { afterEach, expect, test, vi } from "vitest";

import { render } from "../../test/doctor-gravity";
import { $session, $token } from "../../pages/patient/session";
import { createAppRouter } from "../router";

const anna = {
  name: "profiles/00000000-0000-4000-8000-000000000001",
  kind: "CHILD",
  displayName: "Анна",
  permissions: ["BOOK"],
  etag: "1",
  validUntil: "2099-01-02T00:00:00Z",
};
const petr = {
  ...anna,
  name: "profiles/00000000-0000-4000-8000-000000000002",
  displayName: "Пётр",
  permissions: ["MANAGE", "MEDICAL"],
};
const profile = { login: "adult", etag: "1" };

function setup(initial = "/patient") {
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("crypto", webcrypto);
  const data = { items: [anna, petr], delayed: undefined as Promise<Response> | undefined };
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    calls.push(`${init.method} ${path}`);
    if (path === "/v1/me") return Response.json(profile);
    if (path === "/v1/me/profiles") return Response.json({ items: data.items });
    if (path === "/v1/me:beginRepresentation") return Response.json({ ticket: "номер-сверки" });
    if (path.startsWith(`/v1/me/${anna.name}/appointments`) && data.delayed) return data.delayed;
    return Response.json({ items: [] });
  });
  const session = { token: "token", profile };
  const scope = fork({
    values: [
      [$session, session],
      [$token, session.token],
    ],
  });
  const router = createAppRouter(createMemoryHistory({ initialEntries: [initial] }));
  render(
    <Provider value={scope}>
      <RouterProvider router={router} />
    </Provider>,
  );
  return { router, data, calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
});

async function openFamily() {
  fireEvent.click(await screen.findByRole("button", { name: "Я / близкие" }, { timeout: 5000 }));
  await screen.findByRole("button", { name: "Выбрать: Анна" });
}

async function choose(label: string) {
  fireEvent.click(screen.getByRole("button", { name: `Выбрать: ${label}` }));
  await screen.findByText(`Пациент: ${label}`);
}

test("номер не выбирает ребёнка, несохранённый профиль можно не закрывать", async () => {
  const { calls, data } = setup("/patient/profile");
  data.items.push({ ...petr, displayName: "Истёкший", validUntil: "2000-01-01T00:00:00Z" });
  const input = await screen.findByLabelText("Телефон", {}, { timeout: 5000 });
  fireEvent.input(input, { target: { value: "123" } });
  await openFamily();
  expect(screen.queryByText("Истёкший")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Получить номер для регистратуры" }));
  await screen.findByText("номер-сверки");
  expect(calls).toContain("POST /v1/me:beginRepresentation");
  vi.stubGlobal(
    "confirm",
    vi.fn(() => false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Выбрать: Анна" }));
  expect(window.confirm).toHaveBeenCalledOnce();
  expect(input).toHaveValue("123");
  expect(calls.some((path) => path.includes(anna.name))).toBe(false);
});

test("после ухода с формы переключение не предупреждает о потерянном вводе", async () => {
  setup("/patient/profile");
  const input = await screen.findByLabelText("Телефон");
  fireEvent.input(input, { target: { value: "123" } });
  fireEvent.click(screen.getByRole("button", { name: "Главная" }));
  await screen.findByText("Пациент: Я");
  vi.stubGlobal("confirm", vi.fn(() => false));
  await openFamily();
  await choose("Анна");
  expect(window.confirm).not.toHaveBeenCalled();
});

test("BOOK не открывает здоровье; поздний отказ и история Анны не затрагивают Петра", async () => {
  const { data, calls, router } = setup();
  const delayed = createControlledPromise<Response>();
  data.delayed = delayed;
  await openFamily();
  await choose("Анна");
  expect(screen.queryByText("Моё здоровье")).toBeNull();
  expect(calls.some((path) => path.includes(`${anna.name}/appointments`))).toBe(true);
  expect(calls.some((path) => path.includes(`${anna.name}/courses`))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Профиль" }));
  await screen.findByRole("button", { name: "Выбрать получателя" });
  await openFamily();
  await choose("Пётр");
  expect(screen.getByText("Моё здоровье")).toBeInTheDocument();
  expect(screen.queryByText("Записаться")).toBeNull();
  expect(calls.some((path) => path.includes(`${petr.name}/courses`))).toBe(true);
  await act(async () => {
    delayed.resolve(Response.json({ code: 7 }, { status: 403 }));
  });
  await act(async () => {
    router.history.back();
  });
  await screen.findByText("Пациент: Пётр");
  expect(screen.queryByText(/Анна/)).toBeNull();
  expect(router.state.location.href).toBe("/patient");
});

test("отзыв при возврате на вкладку закрывает данные до явного выбора Я", async () => {
  const { data } = setup();
  await openFamily();
  await choose("Анна");
  data.items = [petr];
  fireEvent(document, new Event("visibilitychange"));
  await screen.findByText(/Доступ к профилю прекращён/);
  expect(screen.queryByText(/Анна/)).toBeNull();
  expect(screen.queryByText("Пациент: Я")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Вернуться в свой профиль" }));
  await screen.findByText("Пациент: Я");
});

test("истечение полномочия закрывает экран без следующего запроса", async () => {
  const { data } = setup();
  const end = Date.now() + 60_000;
  data.items = [{ ...anna, validUntil: new Date(end).toISOString() }];
  await openFamily();
  await choose("Анна");
  vi.useFakeTimers();
  vi.setSystemTime(end - 500);
  await act(async () => {
    fireEvent(window, new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByText("Пациент: Анна")).toBeInTheDocument();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(501);
  });
  expect(screen.getByText(/Доступ к профилю прекращён/)).toBeInTheDocument();
  expect(screen.queryByText(/Анна/)).toBeNull();
});

test("публичный слот возвращает Я и не отправляет команду записи", async () => {
  const { router, calls } = setup();
  await openFamily();
  await choose("Пётр");
  act(() => {
    router.history.push(
      "/patient/book?doctor=00000000-0000-4000-8000-000000000010&start=2099-01-01T12:00:00Z",
    );
  });
  await waitFor(() => expect(screen.getByText("Я")).toBeInTheDocument());
  expect(screen.queryByText(/Пётр/)).toBeNull();
  expect(calls.filter((path) => path.startsWith("POST"))).toEqual([]);
});
