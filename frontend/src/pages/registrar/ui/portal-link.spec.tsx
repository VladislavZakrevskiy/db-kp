import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { renderRegistrar as render } from "./registrar-test";
import { portalApi } from "../portal-api";
import { PortalLink } from "./portal-link";

const name = "patients/1";
const patient = { name, fullName: "Орлов", birthDate: "1990-01-01" };
const active = { status: "active", login: "orlov", etag: "link:active" };

it("для карты без связи требует номер сверки из профиля и не предлагает восстановление", async () => {
  vi.spyOn(portalApi, "link").mockResolvedValue({});
  const issue = vi.spyOn(portalApi, "issue").mockRejectedValue(new Error("Номер истёк"));
  render(<PortalLink name={name} patient={patient} />);
  fireEvent.click(await screen.findByText("Подключить кабинет…"));
  expect(screen.queryByText("Выдать код восстановления…")).toBeNull();
  const apply = await screen.findByRole("button", { name: "Личность проверена, выдать код" });
  expect(apply).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: " ticket " } });
  fireEvent.click(apply);
  expect(await screen.findByRole("alert")).toHaveTextContent("Номер истёк");
  expect(issue).toHaveBeenCalledWith(name, { ticket: "ticket" });
  expect(screen.queryByText("Логин сверен, показать код")).toBeNull();
});

it("приостановка блокирует выдачу кода, но оставляет возможность отзыва", async () => {
  vi.spyOn(portalApi, "link")
    .mockResolvedValueOnce(active)
    .mockResolvedValue({
      ...active,
      status: "suspended",
      etag: "link:suspended",
    });
  const revoke = vi.spyOn(portalApi, "revoke").mockResolvedValue({});
  render(<PortalLink name={name} patient={patient} />);
  fireEvent.click(await screen.findByText("Приостановить связь…"));
  fireEvent.change(await screen.findByRole("textbox"), { target: { value: "Спор" } });
  fireEvent.click(screen.getByRole("button", { name: "Приостановить связь" }));
  expect(await screen.findByText(/Связь приостановлена · orlov/)).toBeVisible();
  expect(screen.queryByText("Выдать код восстановления…")).toBeNull();
  expect(screen.getByText("Отозвать связь…")).toBeVisible();
  expect(revoke).toHaveBeenCalledWith(name, { etag: active.etag, reason: "Спор", suspend: true });
});

it("не показывает код восстановления до сверки логина и удаляет его после закрытия", async () => {
  vi.spyOn(portalApi, "link").mockResolvedValue(active);
  const issue = vi.spyOn(portalApi, "issue").mockResolvedValue({
    login: active.login,
    code: "secret-code",
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  });
  render(<PortalLink name={name} patient={patient} />, "dark");
  fireEvent.click(await screen.findByText("Выдать код восстановления…"));
  fireEvent.click(await screen.findByText("Личность проверена, выдать код"));
  const reveal = await screen.findByText("Логин сверен, показать код");
  expect(issue).toHaveBeenCalledWith(name, { recovery: true });
  expect(screen.queryByText("secret-code")).toBeNull();
  fireEvent.click(reveal);
  expect(screen.getByText("secret-code")).toBeVisible();
  fireEvent.click(screen.getByText("Закрыть"));
  await waitFor(() => expect(screen.queryByText("secret-code")).toBeNull());
});

it("после приостановки оставляет явный отзыв с причиной, но не восстановление", async () => {
  const suspended = { ...active, status: "suspended", etag: "link:suspended" };
  vi.spyOn(portalApi, "link").mockResolvedValueOnce(suspended).mockResolvedValue({});
  const revoke = vi.spyOn(portalApi, "revoke").mockResolvedValue({});
  render(<PortalLink name={name} patient={patient} />);
  fireEvent.click(await screen.findByText("Отозвать связь…"));
  expect(screen.queryByText("Выдать код восстановления…")).toBeNull();
  const apply = await screen.findByRole("button", { name: "Отозвать связь" });
  expect(apply).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Ошибка сверки" } });
  fireEvent.click(apply);
  expect(await screen.findByText("Карта не подключена")).toBeVisible();
  expect(revoke).toHaveBeenCalledWith(name, {
    etag: suspended.etag,
    reason: "Ошибка сверки",
    suspend: false,
  });
});
