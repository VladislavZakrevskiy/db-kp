import path from "node:path";

import type { Page } from "@playwright/test";

import { expect, seedSession, sessionFor, test } from "../fixtures";
import { AdminPage } from "../page-objects/admin-page";

async function shot(page: Page, caseId: string, step: number): Promise<void> {
  await page.screenshot({
    path: path.join("screenshots", `acc-${caseId}`, `step-${step}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

test("администратор публикует витрины", async ({ page, api }) => {
  await seedSession(page, sessionFor("admin", "Тестовый Администратор"));
  const admin = new AdminPage(page);

  await test.step("диалог публикации открыт", async () => {
    await admin.open("management");
    await expect(
      page.getByRole("heading", { name: "Обновление витрин", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Обновить витрины", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await shot(page, "admin-publish", 1);
  });

  await test.step("витрины опубликованы", async () => {
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Опубликовать витрины", exact: true })
      .click();
    await expect(
      page.getByText("Витрины опубликованы", { exact: false }),
    ).toBeVisible();
    await shot(page, "admin-publish", 2);
  });

  const publish = api.requests.find(
    (item) => item.path === "/v1/analytics:refresh",
  );
  expect(publish).toBeDefined();
});
