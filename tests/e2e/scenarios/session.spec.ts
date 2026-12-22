import {
  DAY,
  expect,
  isRequestId,
  seedSession,
  sessionFor,
  RUN_ID,
  SESSION_KEY,
  test,
  type CapturedRequest,
} from "../fixtures";
import { LoginPage } from "../page-objects/login-page";
import { RegistrarPage } from "../page-objects/registrar-page";

const REGISTRAR = sessionFor("registrar", "Тестовый Регистратор");
const ADMIN = sessionFor("admin", "Тестовый Администратор");

function requestIdOf(
  requests: CapturedRequest[],
  path: string,
): string | undefined {
  const body = requests.find((item) => item.path === path)?.body;
  const value =
    typeof body === "object" && body !== null
      ? (body as { requestId?: unknown }).requestId
      : undefined;
  return typeof value === "string" ? value : undefined;
}

test.describe("сессия и URL рабочего места", () => {
  test.beforeEach(({}, testInfo) => {
    testInfo.annotations.push({ type: "run_id", description: RUN_ID });
    test.skip(
      testInfo.project.name === "full" && process.env.E2E_FULL !== "1",
      "full-проект требует реальный стенд: E2E_FULL=1",
    );
  });

  test("F5 сохраняет сессию регистратора", async ({ page }) => {
    const login = new LoginPage(page);
    await login.open();
    await expect(page.getByRole("heading", { name: "Продолжить работу" })).toBeVisible();
    await expect(page.getByRole("main")).toContainText("Ритм");
    await expect(page.getByRole("button", { name: "Войти", exact: true })).toBeDisabled();
    await expect(page.getByLabel("Пароль", { exact: true })).toHaveAttribute("type", "password");
    await login.signIn("registrar", "secret");
    const register = page.getByRole("heading", { name: "Дневной реестр" });
    await expect(register).toBeVisible();
    await page.reload();
    await expect(register).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/registrar");
    const stored = await page.evaluate(
      (key) => sessionStorage.getItem(key),
      SESSION_KEY,
    );
    expect(stored).not.toBeNull();
  });

  test("?date= — единственное состояние дня расписания", async ({ page }) => {
    await seedSession(page, REGISTRAR);
    const registrar = new RegistrarPage(page);
    await registrar.open(DAY);
    await expect(registrar.dayField).toHaveValue(DAY);

    await registrar.setDay("2026-12-21");
    await expect(page).toHaveURL(/\/registrar\?date=2026-12-21$/);
  });

  test("кабинет врача получает записи и их количество одним запросом", async ({ page, api }, info) => {
    test.skip(!info.project.metadata.apiMock);
    await seedSession(page, sessionFor("doctor", "Тестовый Врач"));
    await page.goto("/cabinet");
    await expect(page.getByText("записей в моём расписании")).toContainText("1");
    await expect(page.getByText("Запланирована", { exact: true })).toBeVisible();
    expect(api.requests.filter((r) => r.path === "/v1/appointments")).toHaveLength(1);
  });

  test("раздел администрирования сохраняется в URL после F5", async ({ page }) => {
    await seedSession(page, ADMIN);
    await page.goto("/cabinet");
    await page.getByRole("button", { name: "Открыть аналитику" }).click();
    await expect(page).toHaveURL(/\/admin\/analytics$/);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Месячная загрузка врачей" })).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/analytics$/);
    const analytics = page.getByRole("link", { name: "Аналитика", exact: true });
    const staff = page.getByRole("link", { name: "Сотрудники", exact: true });
    await expect(analytics).toHaveAttribute("aria-current", "page");
    await staff.click();
    await expect(page).toHaveURL(/\/admin\/staff$/);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Сотрудники", exact: true })).toBeVisible();
    await expect(staff).toHaveAttribute("aria-current", "page");
    await expect(analytics).not.toHaveAttribute("aria-current", "page");
    await expect(page).toHaveURL(/\/admin\/staff$/);
  });

  test("перенос и отмена несут разные requestId", async ({ page, api }) => {
    await seedSession(page, REGISTRAR);
    const registrar = new RegistrarPage(page);
    await registrar.open(DAY);
    await registrar.findPatient();
    await registrar.pickPatient(api.data.patient.fullName);
    await registrar.pickAppointment();
    await registrar.reschedule(`${DAY}T11:00`, `${DAY}T11:30`);
    await expect(page.getByText("Запись перенесена", { exact: false })).toBeVisible();

    const moveId = requestIdOf(api.requests, "/v1/appointments/a1:reschedule");
    expect(isRequestId(moveId)).toBe(true);

    await registrar.cancel("Проверка S6");
    await expect(page.getByText("Запись отменена", { exact: false })).toBeVisible();
    const cancelId = requestIdOf(api.requests, "/v1/appointments/a1:cancel");
    expect(isRequestId(cancelId)).toBe(true);
    expect(cancelId).not.toBe(moveId);
  });

  test("401 очищает сессию, показывает срок и уводит на /login", async ({
    page,
  }) => {
    await page.route("**/v1/**", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ code: 16, message: "expired" }),
      }),
    );
    await seedSession(page, REGISTRAR);
    await page.goto("/registrar");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByText("Сессия истекла", { exact: true })).toBeVisible();
    const stored = await page.evaluate(
      (key) => sessionStorage.getItem(key),
      SESSION_KEY,
    );
    expect(stored).toBeNull();
  });
});
