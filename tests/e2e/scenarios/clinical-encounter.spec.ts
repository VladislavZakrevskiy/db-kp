import path from "node:path";

import type { Page } from "@playwright/test";

import { DAY, expect, seedSession, sessionFor, test } from "../fixtures";
import { DoctorPage } from "../page-objects/doctor-page";
import { EncounterPage } from "../page-objects/encounter-page";

async function shot(page: Page, caseId: string, step: number): Promise<void> {
  await page.screenshot({
    path: path.join("screenshots", `acc-${caseId}`, `step-${step}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

test("врач ведёт приём: протокол и завершение", async ({ page, api }, testInfo) => {
  const session = sessionFor("doctor", "Тестовый Врач");
  if (testInfo.project.metadata.apiMock) {
    await page.route("**/v1/encounters/e1", (route) => {
      const completed = api.requests.some((r) =>
        r.method === "POST" && r.path === "/v1/encounters/e1:complete");
      if (!completed) return route.fallback();
      return route.fulfill({ json: {
        name: "encounters/e1", appointment: api.data.appointment.name,
        patient: api.data.patient.name, responsibleDoctor: session.staff.name,
        openedAt: `${DAY}T10:05:00+03:00`, closedAt: `${DAY}T12:00:00+03:00`, etag: "2",
      } });
    });
    // Общая фикстура возвращает пустую историю даже после записи протокола.
    await page.route("**/v1/records?*", (route) => {
      const saved = api.requests.find((r) => r.method === "POST" && r.path === "/v1/records");
      const body = saved?.body as { resource: Record<string, string> } | undefined;
      return route.fulfill({
        json: { items: body ? [{ ...body.resource, name: "records/r1", version: 1 }] : [] },
      });
    });
  }
  await seedSession(page, session);
  const doctor = new DoctorPage(page);
  const encounter = new EncounterPage(page);

  await test.step("приём начат из записи", async () => {
    await doctor.open(DAY);
    await expect(doctor.dayField).toHaveValue(DAY);
    await doctor.startEncounter();
    await expect(page).toHaveURL(/encounter=e1/);
    await expect(doctor.editor.getByLabel("Жалобы", { exact: true })).toBeVisible();
    await expect(doctor.editor.getByRole("button", { name: "Завершить приём" })).toBeDisabled();
    await shot(page, "clinical-encounter", 1);
  });

  await test.step("протокол сохранён версией 1", async () => {
    await doctor.saveProtocol({
      Жалобы: "Головная боль",
      Анамнез: "Двое суток",
      Осмотр: "АД 120/80",
      Диагноз: "J06.9 ОРВИ",
      Рекомендации: "Покой, обильное питьё",
    });
    await expect(
      page.getByText("Сохранена версия протокола 1.", { exact: false }),
    ).toBeVisible();
    await shot(page, "clinical-encounter", 2);
  });

  await test.step("приём завершён", async () => {
    await encounter.complete();
    await expect(doctor.editor.getByText("Приём закрыт", { exact: true })).toBeVisible();
    await expect(doctor.editor.getByRole("button", { name: "Завершить приём" })).toHaveCount(0);
    await shot(page, "clinical-encounter", 3);
  });
});
