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

test("администратор видит события технического аудита", async ({ page }) => {
  await seedSession(page, sessionFor("admin", "Тестовый Администратор"));
  const admin = new AdminPage(page);

  await test.step("аудит открыт", async () => {
    await admin.open("audit");
    await expect(
      page.getByRole("heading", { name: "Технический аудит", exact: true }),
    ).toBeVisible();
    await shot(page, "admin-audit", 1);
  });

  await test.step("события показаны", async () => {
    await admin.showAudit();
    const event = page.getByRole("row").filter({ hasText: "TransferEncounter" });
    await expect(event).toContainText("SUCCESS");
    await expect(event).toContainText("Проверка передачи");
    await shot(page, "admin-audit", 2);
  });
});
