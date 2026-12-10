import { expect, seedSession, sessionFor, test } from "../fixtures";

test("диалог публикации: Esc закрывает и возвращает фокус", async ({ page }) => {
  await seedSession(page, sessionFor("admin", "Тестовый Администратор"));
  await page.goto("/admin?tab=management");
  const trigger = page.getByRole("button", {
    name: "Обновить витрины",
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("вход: Tab ведёт от логина к паролю и кнопке", async ({ page }) => {
  await page.goto("/login");
  const login = page.getByLabel("Логин", { exact: true });
  const password = page.getByLabel("Пароль", { exact: true });
  await login.fill("registrar");
  await password.fill("secret");
  await login.focus();
  // У заполненного TextInput между полями появляется кнопка очистки.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(password).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Войти", exact: true }),
  ).toBeFocused();
});
