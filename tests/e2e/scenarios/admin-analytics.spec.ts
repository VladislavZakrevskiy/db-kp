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
    const workload = page.getByRole("row").filter({ hasText: "2026-12" });
    await expect(workload).toContainText("Врач Проверочный");
    await expect(workload.getByRole("cell", { name: "300", exact: true })).toBeVisible();
    await expect(workload.getByRole("cell", { name: "5", exact: true })).toBeVisible();
    await shot(page, "admin-analytics", 1);
  });

});
