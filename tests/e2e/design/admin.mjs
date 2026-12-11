// Администрирование: адресуемые разделы, передача с подтверждением, аудит и 360.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { BASE, context, expectNoOverflow, shot } from "./lib.mjs";

const json = (route, value) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { etag: '"1"' },
    body: JSON.stringify(value),
  });

const doctorTwo = {
  name: "staff/d2",
  fullName: "Врач Второй",
  specialty: "Терапия",
  login: "doctor2",
  role: "doctor",
  active: true,
  etag: "1",
};

const registrar = {
  name: "staff/r1",
  fullName: "Тестовый Регистратор",
  specialty: "",
  login: "registrar",
  role: "registrar",
  active: true,
  etag: "1",
};

const transferItem = {
  name: "encounters/e1",
  responsibleDoctor: "staff/d1",
  specialty: "Терапия",
  etag: "1",
};

const auditEntry = {
  name: "auditEntries/au1",
  actor: "staff/d1",
  eventAt: "2026-12-20T09:00:00+03:00",
  action: "TransferEncounter",
  entityType: "Encounter",
  entityId: "encounters/e1",
  outcome: "SUCCESS",
  oldDoctor: "staff/d1",
  newDoctor: "staff/d2",
  reason: "Просьба пациента",
};

const overrides = {
  "/v1/staff": (route) =>
    json(route, {
      items: [
        {
          name: "staff/d1",
          fullName: "Врач Проверочная",
          specialty: "Терапия",
          login: "doctor",
          role: "doctor",
          active: true,
          etag: "1",
        },
        doctorTwo,
        registrar,
        { ...registrar, name: "staff/r2", fullName: "Старый Регистратор", login: "former", active: false },
      ],
    }),
  "/v1/transferItems": (route) => json(route, { items: [transferItem] }),
  "/v1/auditEntries": (route, request) => {
    const id = new URL(request.url()).searchParams.get("entityId");
    return json(route, { items: !id || id === auditEntry.entityId ? [auditEntry] : [] });
  },
};

const admin = await context({ role: "admin", overrides });
try {
  const { page } = admin;

  await page.goto(`${BASE}/admin`, { waitUntil: "load" });
  await page.waitForURL(/\/admin\/staff$/);
  assert.equal(new URL(page.url()).pathname, "/admin/staff");
  assert.equal(await page.getByRole("tab").count(), 0);
  console.log("PASS: admin-redirect");

  await page.goto(`${BASE}/admin/audit`, { waitUntil: "load" });
  await page
    .getByRole("heading", { name: "Технический аудит", exact: true })
    .waitFor();
  assert.equal(new URL(page.url()).pathname, "/admin/audit");
  assert.equal(await page.getByRole("tab").count(), 0);
  console.log("PASS: deep-link");
  await shot(page, "audit");

  const event = page.getByRole("row").filter({ hasText: auditEntry.entityId });
  await expect(event).toContainText(auditEntry.reason);
  assert.equal(await page.getByLabel("Сотрудник", { exact: true }).count(), 0);
  await page
    .getByLabel("Идентификатор объекта", { exact: true })
    .fill("auditEntries/au1");
  const filtered = page.waitForResponse(
    (response) =>
      response.url().includes("/v1/auditEntries") &&
      response.url().includes("entityId=auditEntries%2Fau1"),
  );
  await page
    .getByRole("button", { name: "Показать события", exact: true })
    .click();
  await filtered;
  await expect(page.getByText("Событий нет")).toBeVisible();
  await page.getByRole("button", { name: "Сбросить", exact: true }).click();
  await expect(event).toContainText("Успешно");
  console.log("PASS: audit-filter");

  await page.goto(`${BASE}/admin/transfers`, { waitUntil: "load" });
  await page
    .getByRole("heading", { name: "Передача работы", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: /^Выбрать для передачи:/ })
    .click();
  const transfer = page.getByRole("complementary", { name: "Передача ответственности" });
  await expect(transfer).toContainText("Текущий ответственный врач");
  await expect(transfer).toContainText("Врач Проверочная");
  await expect(transfer).toContainText("Передаётся: Приём. Терапия");
  await expect(transfer).toContainText("Технический идентификатор: encounters/e1");
  await expect(transfer).toContainText("исходное авторство сохраняется");
  await expect(transfer.getByLabel("Новый ответственный", { exact: true })).toBeVisible();
  await expect(transfer.getByRole("button", { name: "Передать ответственность" })).toBeDisabled();
  console.log("PASS: transfer-editor");
  await shot(page, "transfers");

  await page.goto(`${BASE}/admin/staff`, { waitUntil: "load" });
  await page
    .getByRole("heading", { name: "Сотрудники", exact: true })
    .waitFor();
  const staff = page.getByRole("region", { name: "Сотрудники" });
  const search = staff.getByLabel("Поиск сотрудников");
  const filter = async (label, value) => {
    await staff.getByLabel(label).click();
    await page.getByRole("option", { name: value, exact: true }).click();
  };
  await search.fill("терапия");
  await expect(staff.getByRole("row")).toHaveCount(3);
  await filter("Фильтр по роли", "Регистратор");
  await expect(staff.getByText("Нет совпадений")).toBeVisible();
  await search.clear();
  await filter("Фильтр по доступу", "Отключён");
  await expect(staff.getByRole("row")).toHaveCount(2);
  await expect(staff.getByRole("cell", { name: "former" })).toBeVisible();
  await search.fill("doctor");
  await staff.getByRole("button", { name: "Сбросить фильтры" }).click();
  await expect(staff.getByRole("row")).toHaveCount(5);
  await shot(page, "staff-register");
  await staff.getByRole("button", { name: "Врач Второй", exact: true }).click();
  const editor = page.getByRole("complementary", { name: "Изменение сотрудника" });
  await expect(editor.getByLabel("Логин сотрудника")).toHaveValue("doctor2");
  await staff.getByRole("button", { name: "Выбрать сотрудника: Тестовый Регистратор" }).click();
  await expect(editor.getByLabel("Логин сотрудника")).toHaveValue("registrar");
  await expect(editor.getByLabel("Специальность")).toHaveCount(0);
  await shot(page, "staff-editor");
  await page
    .getByRole("heading", { name: "Изменение сотрудника", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: /^Отключить сотрудника:/ })
    .click();
  const disable = page
    .getByRole("dialog")
    .filter({ hasText: "Отключить доступ сотруднику?" });
  await disable.getByText(/только через администратора БД/).waitFor();
  assert.equal(
    await disable.getByText("включив сотрудника заново", { exact: false }).count(),
    0,
  );
  console.log("PASS: disable-honest");
  await shot(page, "staff-disable");
} finally {
  await admin.close();
}

const narrow = await context({
  role: "admin",
  viewport: { width: 360, height: 800 },
  overrides,
});
try {
  await narrow.page.goto(`${BASE}/admin/staff`, { waitUntil: "load" });
  await narrow.page
    .getByText("Изменения доступны на десктопе; на телефоне раздел только для чтения.", { exact: true })
    .waitFor();
  const staff = narrow.page.getByRole("region", { name: "Сотрудники" });
  await staff.getByLabel("Поиск сотрудников").fill("doctor2");
  await expect(staff).toContainText("Врач Второй");
  await expect(staff).not.toContainText("Врач Проверочная");
  await expect(staff.getByRole("button", { name: /Выбрать сотрудника/ })).toHaveCount(0);
  await expect(staff.getByRole("complementary")).toHaveCount(0);
  assert.equal(
    await narrow.page.getByRole("button", { name: /Новый сотрудник/ }).count(),
    0,
  );
  await expectNoOverflow(narrow.page);
  console.log("PASS: width-360");
  await shot(narrow.page, "staff-360");
} finally {
  await narrow.close();
}
