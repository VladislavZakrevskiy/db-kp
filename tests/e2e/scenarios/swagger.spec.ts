import { expect, test } from "@playwright/test";

test("Swagger показывает описание входа в МИС", async ({ page }) => {
  await page.goto("/swagger/");
  const login = page.locator(".opblock").filter({ hasText: "/v1/sessions:login" });
  await login.getByRole("button", { name: /POST.*sessions:login/i }).first().click();
  await expect(login.getByText("Request body", { exact: true })).toBeVisible();
});
