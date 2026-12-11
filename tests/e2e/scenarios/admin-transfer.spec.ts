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

test("администратор передаёт ответственность за приём", async ({ page, api }) => {
  await seedSession(page, sessionFor("admin", "Тестовый Администратор"));
  const admin = new AdminPage(page);

  await test.step("объект выбран для передачи", async () => {
    await admin.open("transfers");
    await expect(
      page.getByRole("heading", { name: "Передача работы", exact: true }),
    ).toBeVisible();
    await admin.pickTransfer();
    await expect(
      page.getByRole("complementary", { name: "Передача ответственности" })
        .getByText("Передаётся: Приём.", { exact: false }),
    ).toBeVisible();
    await shot(page, "admin-transfer", 1);
  });

  await test.step("передача подтверждена", async () => {
    await admin.transfer("Проверка передачи");
    await expect(
      page.getByText("Передача подтверждена.", { exact: false }),
    ).toBeVisible();
    await shot(page, "admin-transfer", 2);
  });

  const transfer = api.requests.find(
    (item) => item.path === "/v1/encounters/e1:transfer",
  );
  expect(transfer?.body).toMatchObject({
    newDoctor: "staff/d2",
    reason: "Проверка передачи",
  });
});
