/** @vitest-environment-options {"url":"https://landing.db-kp.ru/"} */
import { webcrypto } from "node:crypto";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { fork } from "effector";
import { Provider } from "effector-react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { render } from "../../test/doctor-gravity";
import { createAppRouter } from "../router";
import { LandingPage } from "../../pages/LandingPage";

const doctor = "00000000-0000-4000-8000-000000000001";
const start = "2026-12-14T08:30:00Z";
const next = "2026-12-14T09:00:00Z";
const search = new URLSearchParams({ doctor, start });
const item = {
  publicKey: doctor,
  fullName: "Иван Иванов",
  specialty: "Терапевт",
  shifts: [{ startsAt: start, endsAt: "2026-12-14T10:00:00Z" }],
  startsAt: [start, next],
};
const namesake = { ...item, publicKey: "00000000-0000-4000-8000-000000000002" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T06:00:00Z"));
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

test("лендинг: отдельный домен, только публичные параметры, врач не меняется при перестановке тёзок", async () => {
  let items = [item, namesake];
  vi.stubGlobal("fetch", async () => Response.json({ items }));
  render(<LandingPage />);
  const slot = await screen.findByRole("link", { name: /11:30 МСК/ });
  expect(slot).toHaveAttribute("href", `https://db-kp.ru/patient/book?${search}`);
  expect(screen.getByRole("link", { name: "Кабинет пациента" })).toHaveAttribute(
    "href",
    "https://db-kp.ru/patient",
  );
  expect(screen.getByRole("link", { name: "Сотрудникам" })).toHaveAttribute(
    "href",
    "https://db-kp.ru/login",
  );
  expect(screen.getAllByRole("link", { name: /800 000/ })[0]).toHaveAttribute(
    "href",
    "tel:+78000000000",
  );
  items = [namesake, { ...item, startsAt: [next] }];
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() => expect(slot).not.toBeInTheDocument());
  expect(screen.getByRole("link", { name: /12:00 МСК/ })).toHaveAttribute(
    "href",
    expect.stringContaining(doctor),
  );
});

function openSlot(taken: boolean) {
  let profile = { login: "patient", etag: "1" };
  const commands: string[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (path === "/v1/portal:login" || path === "/v1/portal:register") {
      return Response.json({
        token: "token",
        profile,
        recoveryCode: path.endsWith(":register") ? "single-use" : "",
      });
    }
    if (path === "/v1/me") {
      if (init.method === "PATCH")
        profile = { ...profile, ...JSON.parse(String(init.body)), etag: "2" };
      return Response.json(profile);
    }
    if (path.startsWith("/v1/public/availability")) {
      const items = path.endsWith("2026-12-14")
        ? [namesake, taken ? { ...item, startsAt: [next] } : item]
        : [];
      return Response.json({ items });
    }
    commands.push(path);
    return Response.json({ code: 9 }, { status: 400 });
  });
  const router = createAppRouter(
    createMemoryHistory({
      initialEntries: [`/patient/book?${search}&next=https://example.org&patient=other`],
    }),
  );
  render(
    <Provider value={fork()}>
      <RouterProvider router={router} />
    </Provider>,
  );
  return { router, commands, savedProfile: () => profile };
}

function fill(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

test("регистрация и заполнение профиля возвращают на подтверждение без автозаписи", async () => {
  const { router, commands, savedProfile } = openSlot(false);
  fireEvent.click(await screen.findByText("Регистрация", {}, { timeout: 5000 }));
  await screen.findByRole("heading", { name: "Создать аккаунт" });
  fill(/Логин/, "patient");
  fill(/Новый пароль/, "password-test");
  fill(/Повторите пароль/, "password-test");
  fireEvent.click(screen.getByRole("button", { name: "Создать аккаунт" }));
  fireEvent.click(await screen.findByRole("button", { name: "Код сохранён, продолжить" }));
  fireEvent.click(await screen.findByRole("button", { name: "Перейти в профиль" }));
  await screen.findByLabelText(/Фамилия/);
  fill(/Фамилия/, "Тест Пациента");
  fill(/Телефон/, "+78000000000");
  fill(/Дата рождения/, "1990-01-01");
  fireEvent.click(screen.getByRole("button", { name: "Сохранить и вернуться к записи" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Подтвердить запись" })).toBeEnabled(),
  );
  expect(savedProfile()).toMatchObject({ birthDate: "1990-01-01" });
  expect(screen.getByText(/11:30 МСК · 30 минут/)).toBeInTheDocument();
  expect(screen.getByText(new RegExp(`код ${doctor} · Терапевт`))).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/patient/book");
  expect(router.state.location.search).toEqual({ doctor, start });
  expect(commands).toEqual([]);
});

test("вход после занятия слота показывает другие старты выбранного врача, не его тёзки", async () => {
  const { commands } = openSlot(true);
  await screen.findByLabelText("Логин");
  fill(/Логин/, "patient");
  fill(/Пароль/, "password-test");
  fireEvent.click(screen.getByRole("button", { name: "Войти" }));
  await screen.findByText(/Выбранное время больше недоступно/);
  const schedule = within(screen.getByRole("region", { name: "Расписание врача" }));
  expect(schedule.getByRole("heading", { name: new RegExp(doctor) })).toBeInTheDocument();
  expect(schedule.getByRole("button", { name: "12:00" })).toBeEnabled();
  expect(schedule.queryByRole("button", { name: "11:30" })).toBeNull();
  expect(commands).toEqual([]);
});
