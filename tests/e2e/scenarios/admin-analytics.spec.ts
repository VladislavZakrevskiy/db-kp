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

test("администратор видит месячную загрузку врачей", async ({ page }) => {
  await seedSession(page, sessionFor("admin", "Тестовый Администратор"));
  const admin = new AdminPage(page);

  await test.step("аналитика открыта", async () => {
    await admin.open("analytics");
    await expect(
      page.getByRole("heading", {
        name: "Месячная загрузка врачей",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText("2026-12", { exact: true })).toBeVisible();
    await shot(page, "admin-analytics", 1);
  });

});
