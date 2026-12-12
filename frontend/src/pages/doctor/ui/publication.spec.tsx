import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "../../../test/doctor-gravity";
import { encounterCommands } from "../../../features";
import { api, ApiError } from "../../../shared/api";
import { courseApi } from "../course-api";
import { Day } from "./day";
import { EncounterPanel } from "./encounter";

it("до сверки нет действий с картой и приёмом, после сверки доступны оба", () => {
  const start = vi.fn();
  const chart = vi.fn();
  const slot = { name: "appointments/1", status: "BOOKED", startsAt: "2026-12-10T09:00:00Z" };
  const day = (patient?: string) => (
    <Day
      date="2026-12-10"
      onDate={vi.fn()}
      onResume={vi.fn()}
      onStart={start}
      onOpenPatient={chart}
      appoint={{
        items: [{ ...slot, patient }],
        loading: false,
        page: 1,
        hasNext: false,
        next: vi.fn(),
        prev: vi.fn(),
      }}
    />
  );
  const view = render(day());
  expect(screen.getByText(/Нужна сверка карты/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /Начать приём|Открыть карту/ })).toBeNull();
  view.rerender(day("patients/2"));
  fireEvent.click(screen.getByRole("button", { name: /Начать приём/ }));
  fireEvent.click(screen.getByRole("button", { name: /Открыть карту/ }));
  expect(start).toHaveBeenCalledWith({ ...slot, patient: "patients/2" });
  expect(chart).toHaveBeenCalledWith("patients/2");
});

function visit(closedAt?: string) {
  vi.spyOn(courseApi, "list").mockResolvedValue([]);
  vi.spyOn(api, "records").mockResolvedValue({
    items: [
      { version: 3, diagnosis: "Итог", recommendations: "Отдых", complaints: "Внутреннее" },
      { version: 1, diagnosis: "Старое" },
    ],
  });
  render(
    <EncounterPanel
      name="encounters/1"
      doctor="staff/1"
      revision={0}
      drafts={new Map()}
      encounter={{ responsibleDoctor: "staff/1", etag: "11", closedAt }}
      tab="protocol"
      onSaved={vi.fn()}
      onTab={vi.fn()}
      onPatient={vi.fn()}
      onReferral={vi.fn()}
    />,
  );
}

it.each([false, true])("завершение: выдача версии протокола = %s", async (publish) => {
  const complete = vi.spyOn(encounterCommands, "complete").mockResolvedValue({});
  vi.spyOn(api, "prescriptions").mockImplementation(async ({ pageToken }) =>
    pageToken
      ? {
          items: [
            {
              name: "prescriptions/2",
              etag: "2",
              text: "Капли",
              cancelledAt: "2026-12-01",
              cancelReason: "Служебное",
            },
          ],
        }
      : {
          items: [{ name: "prescriptions/1", etag: "1", text: "Мазь" }],
          nextPageToken: "second",
        },
  );
  vi.spyOn(api, "referrals").mockResolvedValue({
    items: [
      { name: "referrals/1", etag: "1", study: "УЗИ" },
      { name: "referrals/2", etag: "2", study: "ЭКГ", cancelledAt: "2026-12-01" },
    ],
  });
  visit();
  vi.mocked(courseApi.list).mockResolvedValue([
    {
      name: "courses/1",
      etag: "7",
      status: "DRAFT",
      displayName: "Массаж",
      preparation: "Взять полотенце",
    },
    { name: "courses/2", etag: "9", status: "STOPPED", displayName: "Прошлый курс" },
  ]);
  fireEvent.click(await screen.findByText("Завершить приём"));
  const dialog = within(await screen.findByRole("dialog"));
  const check = await dialog.findByRole("checkbox", { name: /протоколу версии 3/ });
  expect(dialog.getByText("Массаж")).toBeVisible();
  expect(dialog.getByText(/Взять полотенце/)).toBeVisible();
  expect(dialog.queryByText("Прошлый курс")).toBeNull();
  expect(check).not.toBeChecked();
  expect(dialog.getByText("Диагноз: Итог")).toBeInTheDocument();
  expect(dialog.getByText("Рекомендации: Отдых")).toBeInTheDocument();
  expect(dialog.getByText("Капли · Отменено")).toBeInTheDocument();
  expect(dialog.getByText("УЗИ")).toBeInTheDocument();
  expect(dialog.queryByText(/Внутреннее|Служебное|Старое/)).toBeNull();
  if (publish) fireEvent.click(check);
  fireEvent.click(dialog.getByRole("button", { name: "Завершить приём" }));
  await waitFor(() =>
    expect(complete).toHaveBeenCalledWith(
      "encounters/1",
      publish
        ? {
            etag: "11",
            publishRecordEtag: "3",
            publishCourses: ["courses/1@7"],
            publishOrders: [
              "prescriptions/1@1",
              "prescriptions/2@2",
              "referrals/1@1",
              "referrals/2@2",
            ],
          }
        : { etag: "11" },
    ),
  );
});

it("передаёт пустое множество при выдаче без назначений и направлений", async () => {
  const complete = vi.spyOn(encounterCommands, "complete").mockResolvedValue({});
  vi.spyOn(api, "prescriptions").mockResolvedValue({});
  vi.spyOn(api, "referrals").mockResolvedValue({});
  visit();
  fireEvent.click(await screen.findByText("Завершить приём"));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(await dialog.findByRole("checkbox"));
  fireEvent.click(dialog.getByRole("button", { name: "Завершить приём" }));
  await waitFor(() =>
    expect(complete).toHaveBeenCalledWith("encounters/1", {
      etag: "11",
      publishRecordEtag: "3",
      publishOrders: [],
      publishCourses: [],
    }),
  );
});

it.each([3, 4])(
  "ABORTED: требует повторной проверки и при версии протокола %i",
  async (version) => {
    const complete = vi
      .spyOn(encounterCommands, "complete")
      .mockRejectedValueOnce(new ApiError("http", 10, "ABORTED"))
      .mockResolvedValue({});
    vi.spyOn(api, "encounter").mockResolvedValue({ responsibleDoctor: "staff/1", etag: "12" });
    vi.spyOn(api, "prescriptions")
      .mockResolvedValueOnce({ items: [{ name: "prescriptions/1", etag: "1", text: "Капли" }] })
      .mockResolvedValue({
        items: [{ name: "prescriptions/1", etag: "2", text: "Капли", cancelledAt: "2026-12-01" }],
      });
    vi.spyOn(api, "referrals")
      .mockResolvedValueOnce({})
      .mockResolvedValue({ items: [{ name: "referrals/1", etag: "1", study: "УЗИ" }] });
    visit();
    fireEvent.click(await screen.findByText("Завершить приём"));
    const before = within(await screen.findByRole("dialog"));
    fireEvent.click(await before.findByRole("checkbox"));
    vi.mocked(courseApi.list).mockResolvedValue([
      { name: "courses/3", etag: "1", status: "DRAFT", displayName: "Новый курс" },
    ]);
    if (version === 4) {
      vi.mocked(api.records).mockResolvedValue({ items: [{ version, diagnosis: "Новый итог" }] });
    }
    fireEvent.click(before.getByRole("button", { name: "Завершить приём" }));

    await screen.findByText(/подтвердите выдачу заново/);
    const after = within(screen.getByRole("dialog"));
    const check = await after.findByRole("checkbox", {
      name: new RegExp(`протоколу версии ${version}`),
    });
    expect(after.getByRole("alert")).toHaveTextContent("подтвердите выдачу заново");
    expect(after.getByText(version === 4 ? "Диагноз: Новый итог" : "Диагноз: Итог")).toBeVisible();
    expect(after.getByText(/Капли · Отменено · Новое или изменено/)).toBeVisible();
    expect(after.getByText(/УЗИ · Новое или изменено/)).toBeVisible();
    expect(check).not.toBeChecked();
    const finish = after.getByRole("button", { name: "Завершить приём" });
    expect(finish).toBeDisabled();
    expect(complete).toHaveBeenCalledTimes(1);
    fireEvent.click(check);
    fireEvent.click(finish);
    await waitFor(() =>
      expect(complete).toHaveBeenLastCalledWith("encounters/1", {
        etag: "12",
        publishRecordEtag: String(version),
        publishOrders: ["prescriptions/1@2", "referrals/1@1"],
        publishCourses: ["courses/3@1"],
      }),
    );
  },
);

it("исправление закрытого приёма требует причины и новой проверки после правки", async () => {
  const save = vi.spyOn(encounterCommands, "saveRecord").mockResolvedValue({ version: 4 });
  visit("2026-12-10T10:00:00Z");
  const check = await screen.findByRole("checkbox", { name: /исправленный протокол версии 4/ });
  expect(check).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Причина исправления протокола"), {
    target: { value: "Опечатка" },
  });
  fireEvent.click(check);
  expect(check).toBeChecked();
  fireEvent.change(screen.getByLabelText("Диагноз"), { target: { value: "Новый итог" } });
  expect(check).not.toBeChecked();
  fireEvent.click(check);
  fireEvent.click(screen.getByText("Сохранить версию"));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        etag: "3",
        publishToPatient: true,
        resource: expect.objectContaining({
          diagnosis: "Новый итог",
          correctionReason: "Опечатка",
        }),
      }),
    ),
  );
});
