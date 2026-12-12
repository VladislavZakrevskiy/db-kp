import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderRegistrar as render } from "./registrar-test";
import { familyApi } from "./family-api";
import { majorityDate, MinorVerification } from "./family-minor";
import { FamilyRepresentatives } from "./family-representatives";

const name = "patients/child";
const patient = { name, fullName: "Орлова Мария", birthDate: "2020-02-29", etag: "3" };
const basis = {
  name: "representations/a",
  patient: name,
  basisRef: "А",
  status: "ACTIVE",
  permissions: ["BOOK"],
  validFrom: "2026-01-01T10:00:00Z",
  validUntil: "2030-01-01T10:00:00Z",
  etag: "5",
};
const other = { ...basis, name: "representations/b", basisRef: "Б", etag: "6" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T09:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

it.each([false, true])("требует новую очную сверку карты, обновление: %s", async (update) => {
  const create = vi.spyOn(familyApi, "create").mockResolvedValue(patient);
  const change = vi.spyOn(familyApi, "update").mockResolvedValue(patient);
  const onSave = vi.fn();
  const card = { fullName: patient.fullName, birthDate: "2020-03-01" };
  render(
    <MinorVerification
      card={card}
      selected={update ? patient : undefined}
      onSave={onSave}
      onClose={vi.fn()}
    />,
  );
  const apply = await screen.findByRole("button", { name: "Документы сверены, сохранить" });
  expect(apply).toBeDisabled();
  if (update) expect(screen.getByRole("alert")).toHaveTextContent("будут приостановлены");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: " Сверка 9 " } });
  fireEvent.click(apply);
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(patient));
  const params = {
    resource: { ...card, etag: update ? patient.etag : undefined },
    verificationRef: "Сверка 9",
    requestId: expect.any(String),
  };
  if (update) expect(change).toHaveBeenCalledWith(name, params);
  else expect(create).toHaveBeenCalledWith(params);
  expect(update ? create : change).not.toHaveBeenCalled();
});

it("отправляет только BOOK, проверяет период по Москве и границу совершеннолетия", async () => {
  expect(majorityDate(patient.birthDate)).toBe("2038-02-28");
  vi.spyOn(familyApi, "list").mockResolvedValue({ items: [] });
  const grant = vi.spyOn(familyApi, "grant").mockResolvedValue(basis);
  render(<FamilyRepresentatives name={name} patient={patient} />, "dark");
  await screen.findByText("Оснований пока нет.");
  fireEvent.click(screen.getByText("Выдать права…"));
  const apply = await screen.findByRole("button", { name: "Документы сверены, выдать права" });
  fireEvent.change(screen.getByLabelText("Номер подтверждения представителя"), {
    target: { value: "ticket" },
  });
  fireEvent.change(screen.getByLabelText("Основание полномочий"), { target: { value: "А" } });
  const until = screen.getByLabelText("Действует до (МСК)");
  fireEvent.change(until, { target: { value: "2030-01-01T13:00" } });
  expect(apply).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/Запись и организационные/));
  fireEvent.change(screen.getByLabelText("Действует с (МСК)"), {
    target: { value: "2038-02-28T00:00" },
  });
  expect(apply).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Действует с (МСК)"), {
    target: { value: "2026-12-10T12:00" },
  });
  fireEvent.click(apply);
  await waitFor(() =>
    expect(grant).toHaveBeenCalledWith({
      patient: name,
      ticket: "ticket",
      basisRef: "А",
      permissions: ["BOOK"],
      validFrom: "2026-12-10T09:00:00.000Z",
      validUntil: "2030-01-01T10:00:00.000Z",
      requestId: expect.any(String),
    }),
  );
});

it.each([
  ["Приостановить", "SUSPENDED"],
  ["Отозвать", "REVOKED"],
])("%s только выбранное основание", async (label, status) => {
  vi.spyOn(familyApi, "list")
    .mockResolvedValueOnce({ items: [basis, other] })
    .mockResolvedValue({ items: [basis, { ...other, status }] });
  const change = vi.spyOn(familyApi, "change").mockResolvedValue({ ...other, status });
  render(<FamilyRepresentatives name={name} patient={patient} />);
  const row = await screen.findByRole("article", { name: /Основание Б/ });
  fireEvent.click(within(row).getByText(`${label}…`));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(other.name)).toBeVisible();
  const apply = dialog.getByRole("button", { name: label });
  expect(apply).toBeDisabled();
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: "Спор" } });
  fireEvent.click(apply);
  await screen.findByText(status === "REVOKED" ? "Отозвано" : "Приостановлено");
  expect(change).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledWith(other.name, {
    etag: other.etag,
    reason: "Спор",
    status,
    requestId: expect.any(String),
  });
  expect(
    within(screen.getByRole("article", { name: /Основание А/ })).getByText("Действует"),
  ).toBeVisible();
});
