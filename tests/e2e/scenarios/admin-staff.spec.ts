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

test("администратор изменяет сотрудника", async ({ page, api }) => {
  await seedSession(page, sessionFor("admin", "Тестовый Администратор"));
  const admin = new AdminPage(page);

  await test.step("сотрудник выбран", async () => {
    await admin.open("staff");
    await expect(
      page.getByRole("heading", { name: "Сотрудники", exact: true }),
    ).toBeVisible();
    await admin.selectStaff(api.data.doctor.fullName);
    await expect(
      page.getByRole("heading", { name: "Изменение сотрудника", exact: true }),
    ).toBeVisible();
    await shot(page, "admin-staff", 1);
  });

  await test.step("изменение сохранено", async () => {
    await admin.fillStaffFullName("Врач Проверочный Обновлённый");
    await admin.fillStaffLogin("doctor-updated");
    await admin.saveStaff();
    await expect(
      page.getByText("Сотрудник сохранён.", { exact: false }),
    ).toBeVisible();
    await shot(page, "admin-staff", 2);
  });

  const updated = api.requests.find(
    (item) => item.path === "/v1/staff/d1" && item.method === "PATCH",
  );
  expect(updated?.body).toMatchObject({
    resource: { fullName: "Врач Проверочный Обновлённый", login: "doctor-updated" },
  });
});
