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

test("врач вводит версию результата и заключение", async ({ page, api }, testInfo) => {
  if (testInfo.project.metadata.apiMock) {
    await page.route("**/v1/reviews?*", (route) => {
      const saved = api.requests.find((r) => r.path === "/v1/reviews" && r.method === "POST");
      const body = saved?.body as { resource: { result: string; conclusion: string } } | undefined;
      const result = new URL(route.request().url()).searchParams.get("result");
      if (!body || body.resource.result !== result) return route.fallback();
      return route.fulfill({ json: { items: [{ ...body.resource, name: "reviews/rv1", version: 1 }] } });
    });
    // Версия 2 должна появиться только после исправления первой.
    await page.route("**/v1/results?*", (route) => {
      if (api.requests.some((r) => r.path === "/v1/results" && r.method === "POST")) {
        return route.fallback();
      }
      return route.fulfill({
        json: { items: [{ name: "results/res1", referral: "referrals/rf1", version: 1,
          resultText: "Гемоглобин 140", source: "Лаборатория", performedAt: `${DAY}T10:40:00+03:00` }] },
      });
    });
  }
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
    await expect(doctor.editor.getByRole("group", { name: "Рассмотрение результата · версия 1" })).toBeVisible();
    const accept = doctor.editor.getByRole("button", { name: "Сверил историю: принять версию 1" });
    if (await accept.isVisible()) await accept.click();
    await expect(doctor.editor.getByRole("heading", { name: "Исправление результата" })).toBeVisible();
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
    expect(saved?.body).toMatchObject({
      etag: "1",
      resource: { referral: "referrals/rf1", resultText: "Гемоглобин 142", correctionReason: "Уточнение единиц" },
    });
    await shot(page, "clinical-results", 2);
  });

  await test.step("заключение сохранено", async () => {
    await doctor.editor.getByRole("group", { name: "Рассмотрение результата · версия 2" })
      .getByRole("button", { name: "Рассмотреть результат" }).click();
    const review = page.getByRole("dialog", { name: "Заключение · версия 2" });
    await review.getByLabel("Заключение врача").fill("Показатель в норме");
    await review.getByRole("button", { name: "Рассмотреть результат" }).click();
    await expect(doctor.editor.getByRole("group", { name: "Рассмотрение результата · версия 2" })
      .getByRole("article")).toContainText("Показатель в норме");
    const reviewed = api.requests.find(
      (item) => item.path === "/v1/reviews" && item.method === "POST",
    );
    expect(reviewed?.body).toMatchObject({
      resource: { result: "results/res2", conclusion: "Показатель в норме" },
    });
    await shot(page, "clinical-results", 3);
  });
});
