import path from "node:path";

import type { Page } from "@playwright/test";

import { DAY, expect, seedSession, sessionFor, test } from "../fixtures";
import { DoctorPage } from "../page-objects/doctor-page";
import { ResultsPage } from "../page-objects/results-page";

async function shot(page: Page, caseId: string, step: number): Promise<void> {
  await page.screenshot({
    path: path.join("screenshots", `acc-${caseId}`, `step-${step}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

test("врач вводит версию результата и заключение", async ({ page, api }) => {
  await seedSession(page, sessionFor("doctor", "Тестовый Врач"));
  const doctor = new DoctorPage(page);
  const results = new ResultsPage(page);

  await test.step("направление открыто из очереди", async () => {
    await doctor.open(DAY);
    await doctor.reviewResult(1);
    await expect(
      page.getByRole("heading", {
        name: "Результаты исследования",
        exact: true,
      }),
    ).toBeVisible();
    await shot(page, "clinical-results", 1);
  });

  await test.step("версия результата сохранена", async () => {
    await results.saveResult({
      performed: `${DAY}T11:10`,
      source: "Лаборатория",
      text: "Гемоглобин 142",
      correctionReason: "Уточнение единиц",
    });
    await expect(
      page.getByRole("button", { name: "Открыть версию 2" }),
    ).toBeVisible();
    const saved = api.requests.find(
      (item) => item.path === "/v1/results" && item.method === "POST",
    );
    expect(saved).toBeDefined();
    await shot(page, "clinical-results", 2);
  });

  await test.step("заключение сохранено", async () => {
    await results.review("Показатель в норме");
    const reviewed = api.requests.find(
      (item) => item.path === "/v1/reviews" && item.method === "POST",
    );
    expect(reviewed).toBeDefined();
    await shot(page, "clinical-results", 3);
  });
});
