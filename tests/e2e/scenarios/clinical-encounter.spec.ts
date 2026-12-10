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

test("врач ведёт приём: протокол и завершение", async ({ page }) => {
  await seedSession(page, sessionFor("doctor", "Тестовый Врач"));
  const doctor = new DoctorPage(page);
  const encounter = new EncounterPage(page);

  await test.step("приём начат из записи", async () => {
    await doctor.open(DAY);
    await expect(doctor.dayField).toHaveValue(DAY);
    await doctor.startEncounter();
    await expect(page).toHaveURL(/encounter=e1/);
    await expect(
      page.getByRole("heading", { name: "Ведение приёма", exact: true }),
    ).toBeVisible();
    await shot(page, "clinical-encounter", 1);
  });

  await test.step("протокол сохранён версией 1", async () => {
    await encounter.saveProtocol({
      complaints: "Головная боль",
      history: "Двое суток",
      examination: "АД 120/80",
      diagnosis: "J06.9 ОРВИ",
      recommendations: "Покой, обильное питьё",
    });
    await expect(
      page.getByText("Сохранена версия протокола 1.", { exact: false }),
    ).toBeVisible();
    await shot(page, "clinical-encounter", 2);
  });

  await test.step("приём завершён", async () => {
    await encounter.complete();
    await expect(
      page.getByText("Приём завершён", { exact: false }),
    ).toBeVisible();
    await shot(page, "clinical-encounter", 3);
  });
});
