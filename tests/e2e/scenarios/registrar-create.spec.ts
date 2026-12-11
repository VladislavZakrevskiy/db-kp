import path from "node:path";

import type { Page } from "@playwright/test";

import { DAY, expect, seedSession, sessionFor, test } from "../fixtures";
import { RegistrarPage } from "../page-objects/registrar-page";

async function shot(page: Page, caseId: string, step: number): Promise<void> {
  await page.screenshot({
    path: path.join("screenshots", `acc-${caseId}`, `step-${step}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

test("регистратор создаёт запись на свободный интервал", async ({ page, api }) => {
  await seedSession(page, sessionFor("registrar", "Тестовый Регистратор"));
  const registrar = new RegistrarPage(page);

  await test.step("пациент найден и выбран", async () => {
    await registrar.open(DAY);
    await registrar.findPatient(api.data.patient.fullName);
    await registrar.pickPatient(api.data.patient.fullName);
    await expect(registrar.inspector).toContainText(api.data.patient.fullName);
    await shot(page, "registrar-create", 1);
  });

  await test.step("слот заполнен и запись создана", async () => {
    await registrar.pickFreeSlot("11:00");
    await expect(registrar.inspector).toContainText(api.data.doctor.fullName);
    await page
      .getByRole("button", { name: "Записать", exact: true })
      .click();
    await expect(
      page.getByText("Запись подтверждена", { exact: false }),
    ).toBeVisible();
    await shot(page, "registrar-create", 2);
  });

  const created = api.requests.find(
    (item) => item.path === "/v1/appointments" && item.method === "POST",
  );
  expect(created?.body).toMatchObject({
    resource: {
      patient: api.data.patient.name,
      doctor: api.data.doctor.name,
      schedule: api.data.schedule.name,
      startsAt: new Date(`${DAY}T11:00:00+03:00`).toISOString(),
      endsAt: new Date(`${DAY}T11:30:00+03:00`).toISOString(),
    },
  });
});
