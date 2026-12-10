// Администрирование: адресуемые разделы, передача с подтверждением, аудит и 360.
import assert from "node:assert/strict";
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
      ],
    }),
  "/v1/transferItems": (route) => json(route, { items: [transferItem] }),
  "/v1/auditEntries": (route) => json(route, { items: [auditEntry] }),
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

  await page
    .getByText(/Фильтры по сотруднику, действию и периоду появятся после BE-C/)
    .waitFor();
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
  console.log("PASS: audit-filter");

  await page.goto(`${BASE}/admin/transfers`, { waitUntil: "load" });
  await page
    .getByRole("heading", { name: "Передача работы", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: /^Выбрать для передачи:/ })
    .click();
  const transfer = page.getByRole("dialog");
  await transfer.waitFor();
  await transfer
    .getByText("Текущий ответственный врач", { exact: true })
    .waitFor();
  await transfer.getByText("Новый ответственный врач", { exact: true }).waitFor();
  await transfer.getByText("Переносится", { exact: true }).waitFor();
  await transfer.getByText("Врач Проверочная", { exact: true }).waitFor();
  await transfer.getByText(/технический идентификатор encounters\/e1/).waitFor();
  console.log("PASS: transfer-dialog");
  await shot(page, "transfers");

  await page.goto(`${BASE}/admin/staff`, { waitUntil: "load" });
  await page
    .getByRole("heading", { name: "Сотрудники", exact: true })
    .waitFor();
  await page
    .getByRole("button", {
      name: "Выбрать сотрудника: Тестовый Регистратор",
      exact: true,
    })
    .click();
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
  assert.equal(await narrow.page.locator("form").count(), 0);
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
