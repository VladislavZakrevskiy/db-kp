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

test("конфликт слота не стирает введённую форму", async ({ page, api }) => {
  await page.route("**/v1/appointments", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ code: 9, message: "conflict" }),
        })
      : route.fallback(),
  );
  await seedSession(page, sessionFor("registrar", "Тестовый Регистратор"));
  const registrar = new RegistrarPage(page);

  await test.step("пациент и слот выбраны", async () => {
    await registrar.open(DAY);
    await registrar.findPatient();
    await registrar.pickPatient(api.data.patient.fullName);
    await page.getByLabel("Рабочий интервал для записи", { exact: true }).click();
    await page
      .getByRole("listbox")
      .getByRole("option", { name: /Врач Проверочный/ })
      .last()
      .click();
    await registrar.fillSlot(`${DAY}T12:00`, `${DAY}T12:30`);
    await shot(page, "registrar-conflict", 1);
  });

  await test.step("отказ показан, значения сохранены", async () => {
    await page
      .getByRole("button", { name: "Записать", exact: true })
      .click();
    await expect(
      page.getByText("Действие невозможно в текущем состоянии.", {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Начало записи (МСК)", { exact: true }),
    ).toHaveValue(`${DAY}T12:00`);
    await expect(
      page.getByLabel("Конец записи (МСК)", { exact: true }),
    ).toHaveValue(`${DAY}T12:30`);
    await shot(page, "registrar-conflict", 2);
  });
});
