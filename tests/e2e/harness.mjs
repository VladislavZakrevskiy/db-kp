import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import pg from "pg";
export { assert, expect };
const env = process.env;
assert.match(env.COMPOSE_PROJECT_NAME, /^mis-test-\d+$/);
export const password = env.DEMO_PASSWORD;
export const db = new pg.Client({
  host: env.DB_HOST ?? "db",
  port: Number(env.DB_PORT ?? 5432),
  database: "mis",
  user: "postgres",
  password: env.OWNER_PASSWORD,
});
const evidenceDir = env.EVIDENCE_DIR ?? "/evidence";
export const rows = async (q, ...args) => (await db.query(q, args)).rows;
export async function one(q, ...args) {
  const result = await rows(q, ...args);
  assert.equal(result.length, 1, q);
  return result[0];
}
export const id = (name) => name.split("/")[1];
export const local = (t) =>
  new Date(+new Date(t) + 10800000).toISOString().slice(0, 16);
export const utc = (t) => new Date(t).toISOString();
const evidence = {
  startedAt: new Date().toISOString(),
  revision: env.REVISION,
  revisionBasis: "Working tree HEAD; image IDs identify the tested builds",
  frontendImage: env.FRONTEND_IMAGE,
  backendImage: env.BACKEND_IMAGE,
  e2eImage: env.E2E_IMAGE,
  project: env.COMPOSE_PROJECT_NAME,
  checkpoints: [],
  screenshots: [],
};
let browser;
export async function boot() {
  await db.connect();
  evidence.postgres = (await one("show server_version")).server_version;
  browser = await chromium.launch();
  evidence.chromium = browser.version();
}
export function proof(scenario, observed) {
  evidence.checkpoints.push({ scenario, observed });
  console.log("PASS:", scenario);
}
export async function finish(ok) {
  evidence.status = ok ? "passed" : "failed";
  evidence.finishedAt = new Date().toISOString();
  await writeFile(
    `${evidenceDir}/acceptance.json`,
    JSON.stringify(evidence, null, 2) + "\n",
  );
  await browser?.close();
  await db.end();
}
export async function shot(locator, key) {
  await locator.screenshot({
    path: `${evidenceDir}/${key}.png`,
    animations: "disabled",
  });
  evidence.screenshots.push(key + ".png");
}
export const field = (p, name) => p.getByLabel(name, { exact: true });
export const button = (p, name) =>
  p.getByRole(
    "button",
    typeof name === "string" ? { name, exact: true } : { name },
  );
export async function choose(page, label, option) {
  await field(page, label).click();
  await page
    .getByRole("listbox")
    .getByRole("option", { name: option })
    .last()
    .click();
}
export const section = (p, title) =>
  p
    .locator("section.panel")
    .filter({ has: p.getByRole("heading", { name: title, exact: true }) });
export const row = (scope, name) =>
  scope.getByRole("row").filter({ hasText: name });
export async function tabTo(p, target) {
  await target.waitFor({ state: "visible" });
  for (let n = 0; n < 220; n++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await p.keyboard.press("Tab");
  }
  throw Error("Not reachable using Tab: " + target);
}
export async function submit(
  p,
  label,
  endpoint,
  code = 0,
  scope = p,
  method = "POST",
  keyboard = false,
) {
  const b = button(scope, label);
  if (keyboard) await tabTo(p, b);
  const response = p.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/v1/" + endpoint &&
      r.request().method() === method,
  );
  const [r] = await Promise.all([
    response,
    keyboard ? p.keyboard.press("Enter") : b.click(),
  ]);
  const data = await r.json();
  assert.equal(
    r.ok() ? 0 : data.code,
    code,
    `${label} ${r.status()} ${data.message ?? ""}`,
  );
  return data;
}
export async function login(login) {
  const context = await browser.newContext({
    baseURL: env.BASE_URL,
    timezoneId: "Europe/Moscow",
    locale: "ru-RU",
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  await page.goto("/login");
  await field(page, "Логин").fill(login);
  await field(page, "Пароль").fill(password);
  const s = await submit(page, "Войти", "sessions:login");
  await page.waitForURL((url) =>
    url.pathname === "/" + s.staff.role ||
    url.pathname.startsWith("/" + s.staff.role + "/"),
  );
  return { ...s, page };
}
export async function request(
  user,
  path,
  body,
  method = body === undefined ? "GET" : "POST",
) {
  const r = await fetch(`${env.BASE_URL}/v1/${path}`, {
    method,
    headers: {
      ...(user && { authorization: `Bearer ${user.token}` }),
      ...(body !== undefined && { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const data = await r.json();
  return { code: r.ok ? 0 : data.code, data };
}
export async function api(user, path, body, code = 0, method) {
  const r = await request(user, path, body, method);
  assert.equal(
    r.code,
    code,
    `${method ?? (body ? "POST" : "GET")} ${path}: ${r.data.message ?? ""}`,
  );
  return r.data;
}
export const booking = (patient, shift, start, end) => ({
  resource: {
    doctor: shift.doctor,
    schedule: shift.name,
    patient,
    startsAt: utc(start),
    endsAt: utc(end),
  },
  requestId: crypto.randomUUID(),
});
export const snapshot = (name) =>
  one("SELECT * FROM appointment WHERE id=$1", id(name));
export async function checkBooking(reg, a) {
  const sql = await snapshot(a.name),
    current = await api(reg, a.name);
  assert.deepEqual(current, a);
  assert.deepEqual(
    [
      sql.id,
      sql.patient_id,
      sql.doctor_id,
      sql.schedule_id,
      sql.status,
      String(sql.version),
      utc(sql.starts_at),
      utc(sql.ends_at),
    ],
    [
      id(a.name),
      id(a.patient),
      id(a.doctor),
      id(a.schedule),
      a.status,
      a.etag,
      utc(a.startsAt),
      utc(a.endsAt),
    ],
  );
  return sql;
}
