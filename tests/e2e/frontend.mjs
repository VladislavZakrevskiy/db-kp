// Browser checks for the frontend slices S3/S4 that the backend e2e suite cannot
// isolate: session restore after F5, URL as state, 401 expiry and the
// idempotency key of reschedule/cancel. API responses are intercepted, so the
// run is deterministic and does not need PostgreSQL or the Go gateway.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:4174";
const SESSION_KEY = "mis.session.v1";
const DAY = "2026-12-20";
const appointment = {
  name: "appointments/a1",
  patient: "patients/p1",
  doctor: "staff/d1",
  schedule: "schedules/s1",
  startsAt: `${DAY}T10:00:00+03:00`,
  endsAt: `${DAY}T10:30:00+03:00`,
  status: "BOOKED",
  etag: "1",
};
const patient = {
  name: "patients/p1",
  fullName: "Пациент Проверочный",
  birthDate: "1990-01-01",
  identityRef: "S6-TEST",
  etag: "1",
};
const doctor = {
  name: "staff/d1",
  fullName: "Врач Проверочный",
  role: "doctor",
  specialty: "Терапия",
  active: true,
};
const shift = {
  name: "schedules/s1",
  doctor: "staff/d1",
  startsAt: `${DAY}T08:00:00+03:00`,
  endsAt: `${DAY}T18:00:00+03:00`,
  etag: "1",
};
const session = (role, fullName) => ({
  token: `token-${role}`,
  staff: { name: "staff/u1", fullName, role, login: `login-${role}` },
});

function routeAPI(requests, overrides = {}) {
  return async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const body = request.postDataJSON?.();
    if (body) requests.push({ path, body });
    const reply = (value, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(value),
      });
    if (overrides[path]) return overrides[path](route, body);
    if (path === "/v1/sessions:login")
      return reply(session("registrar", "Тестовый Регистратор"));
    if (path === "/v1/staff") return reply({ items: [doctor] });
    if (path === "/v1/patients") return reply({ items: [patient] });
    if (path === "/v1/schedules") return reply({ items: [shift] });
    if (path === "/v1/appointments" && request.method() === "GET")
      return reply({ items: [appointment] });
    if (path === "/v1/appointments/a1:reschedule")
      return reply({ ...appointment, ...body, etag: "2" });
    if (path === "/v1/appointments/a1:cancel")
      return reply({
        ...appointment,
        status: "CANCELLED",
        cancelReason: body.reason,
        etag: "3",
      });
    return reply({ items: [] });
  };
}

async function newPage(browser, requests, overrides) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const failures = [];
  page.on("pageerror", (error) => failures.push(String(error)));
  await page.route("**/v1/**", routeAPI(requests, overrides));
  return { page, context, failures };
}

async function seed(page, value) {
  await page.evaluate(
    ([key, data]) => sessionStorage.setItem(key, data),
    [SESSION_KEY, JSON.stringify(value)],
  );
}

const isUUID = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

async function main() {
  const browser = await chromium.launch();
  try {
    const requests = [];
    const { page, context, failures } = await newPage(browser, requests);

    // S3: login, then session survives F5 without a redirect to /login.
    await page.goto(`${BASE}/login`);
    await page.getByLabel("Логин", { exact: true }).fill("registrar");
    await page.getByLabel("Пароль", { exact: true }).fill("secret");
    await page.getByRole("button", { name: "Войти", exact: true }).click();
    await page.waitForURL(`${BASE}/registrar`);
    await page
      .getByRole("heading", { name: "Регистратура", exact: true })
      .waitFor();
    await page.reload();
    await page
      .getByRole("heading", { name: "Регистратура", exact: true })
      .waitFor();
    assert.equal(
      new URL(page.url()).pathname,
      "/registrar",
      "F5 lost the session",
    );
    assert.equal(
      (await page.evaluate(
        (key) => sessionStorage.getItem(key),
        SESSION_KEY,
      )) !== null,
      true,
    );
    console.log("PASS: session survives F5");

    // S3: ?date= is the single source of truth and the day switch writes it back.
    await page.goto(`${BASE}/registrar?date=${DAY}`);
    const dayField = page.getByLabel("День расписания (МСК)", { exact: true });
    await dayField.waitFor();
    assert.equal(await dayField.inputValue(), DAY);
    await dayField.fill("2026-12-21");
    await page.waitForURL(`${BASE}/registrar?date=2026-12-21`);
    console.log("PASS: registrar date is URL state");

    // S3: ?tab= deep link and tab switching.
    await seed(page, session("admin", "Тестовый Администратор"));
    await page.goto(`${BASE}/admin?tab=analytics`);
    const analyticsTab = page.getByRole("tab", {
      name: "Аналитика",
      exact: true,
    });
    await analyticsTab.waitFor();
    assert.equal(await analyticsTab.getAttribute("aria-selected"), "true");
    await page.getByRole("tab", { name: "Управление", exact: true }).click();
    await page.waitForURL(/\/admin\?tab=management$/);
    await page.reload();
    assert.equal(
      await page
        .getByRole("tab", { name: "Управление", exact: true })
        .getAttribute("aria-selected"),
      "true",
    );
    console.log("PASS: admin tab is URL state and survives F5");

    // S2/S3: reschedule and cancel send an idempotency key.
    await seed(page, session("registrar", "Тестовый Регистратор"));
    await page.goto(`${BASE}/registrar?date=${DAY}`);
    await page
      .getByRole("button", { name: "Найти пациента", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Выбрать пациента: Пациент Проверочный" })
      .click();
    await page.getByRole("button", { name: /^Выбрать запись на/ }).click();
    await page
      .getByLabel("Начало записи (МСК)", { exact: true })
      .fill(`${DAY}T11:00`);
    await page
      .getByLabel("Конец записи (МСК)", { exact: true })
      .fill(`${DAY}T11:30`);
    await page
      .getByRole("button", { name: "Перенести запись", exact: true })
      .click();
    await page.getByText("Запись перенесена", { exact: false }).waitFor();
    const move = requests.find(
      (r) => r.path === "/v1/appointments/a1:reschedule",
    );
    assert.ok(move, "reschedule request was not sent");
    assert.ok(
      isUUID(move.body.requestId),
      `reschedule requestId = ${JSON.stringify(move.body.requestId)}`,
    );
    await page.getByRole("button", { name: /^Отменить запись/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("Причина отмены", { exact: true })
      .fill("Проверка S6");
    await dialog
      .getByRole("button", { name: "Отменить запись", exact: true })
      .click();
    await page.getByText("Запись отменена", { exact: false }).waitFor();
    const cancel = requests.find(
      (r) => r.path === "/v1/appointments/a1:cancel",
    );
    assert.ok(cancel, "cancel request was not sent");
    assert.ok(
      isUUID(cancel.body.requestId),
      `cancel requestId = ${JSON.stringify(cancel.body.requestId)}`,
    );
    assert.notEqual(
      move.body.requestId,
      cancel.body.requestId,
      `different commands reused one requestId: ${move.body.requestId} / ${cancel.body.requestId}`,
    );
    console.log("PASS: reschedule and cancel carry a requestId");
    assert.deepEqual(failures, []);
    await context.close();

    // S3: a 401 clears the stored session, shows the expiry notice and leaves for /login.
    const rejected = await newPage(browser, [], {
      "/v1/patients": (route) =>
        route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ code: 16, message: "expired" }),
        }),
      "/v1/staff": (route) =>
        route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ code: 16, message: "expired" }),
        }),
      "/v1/schedules": (route) =>
        route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ code: 16, message: "expired" }),
        }),
      "/v1/appointments": (route) =>
        route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ code: 16, message: "expired" }),
        }),
    });
    await rejected.page.goto(`${BASE}/login`);
    await seed(rejected.page, session("registrar", "Тестовый Регистратор"));
    await rejected.page.goto(`${BASE}/registrar`);
    await rejected.page.waitForURL(`${BASE}/login`);
    await rejected.page.getByText("Сессия истекла", { exact: true }).waitFor();
    assert.equal(
      await rejected.page.evaluate(
        (key) => sessionStorage.getItem(key),
        SESSION_KEY,
      ),
      null,
      "401 left the session in storage",
    );
    assert.deepEqual(rejected.failures, []);
    console.log("PASS: 401 clears the session and explains the expiry");
    await rejected.context.close();
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error("FAIL:", error);
  process.exitCode = 1;
});
