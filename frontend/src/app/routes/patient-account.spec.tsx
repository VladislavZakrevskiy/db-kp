import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { render } from "../../test/doctor-gravity";
import { createAppRouter } from "../router";

vi.stubGlobal("scrollTo", vi.fn());

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

test("прямая ссылка на профиль: регистрация, одноразовый код и отзыв в открытой вкладке", async () => {
  const profile = { login: "patient-test", fullName: "Тест Пациента", etag: "1" };
  let revoked = false;
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (path === "/v1/portal:register" && init.method === "POST") {
      return Response.json({ profile, token: "patient-token", recoveryCode: "single-use" });
    }
    if (
      path === "/v1/me" &&
      new Headers(init.headers).get("Authorization") === "Bearer patient-token" &&
      !revoked
    ) {
      return Response.json(profile);
    }
    return Response.json({ code: 16 }, { status: 401 });
  });
  const router = createAppRouter(createMemoryHistory({ initialEntries: ["/patient/profile"] }));
  render(<RouterProvider router={router} />);
  fireEvent.click(await screen.findByText("Регистрация", {}, { timeout: 5000 }));
  await screen.findByRole("heading", { name: "Создать аккаунт" });
  fireEvent.change(screen.getByLabelText("Логин"), { target: { value: profile.login } });
  fireEvent.change(screen.getByLabelText(/Новый пароль/), { target: { value: "test-password" } });
  const repeat = screen.getByLabelText("Повторите пароль");
  fireEvent.change(repeat, { target: { value: "different" } });
  const submit = screen.getByRole("button", { name: "Создать аккаунт" });
  fireEvent.click(submit);
  await screen.findByText("Пароли не совпадают.");
  fireEvent.change(repeat, { target: { value: "test-password" } });
  fireEvent.click(submit);
  await screen.findByText("single-use");
  fireEvent.click(screen.getByRole("button", { name: "Код сохранён, продолжить" }));
  await screen.findByDisplayValue(profile.fullName);
  expect(router.state.location.pathname).toBe("/patient/profile");
  expect(screen.queryByText("single-use")).toBeNull();
  revoked = true;
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() => expect(router.state.location.pathname).toBe("/patient/login"));
  expect(screen.queryByDisplayValue(profile.fullName)).toBeNull();
});
