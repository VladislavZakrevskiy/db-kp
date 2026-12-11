import assert from "node:assert/strict";
import { chromium, expect, request } from "@playwright/test";

const phase = process.argv[2];
const browser = await chromium.launch();
const context = await browser.newContext({
  locale: "en-US",
  timezoneId: "Europe/Moscow",
  viewport: { width: 1600, height: 1000 },
});
const p = await context.newPage();
p.setDefaultTimeout(15000);
const bi = "http://metabase:3000";
const title = "Мощность и спрос";
const titles = [
  "Рабочие часы",
  "Завершённые посещения",
  "Взвешенная загрузка",
  "Доля отмен",
  "Часы по месяцам (МСК)",
  "Загрузка по текущей специальности",
  "Распределение статусов записей",
  "Последнее обновление снимка (МСК)",
];
const exact = (s) => p.getByText(s, { exact: true });
const button = (s) => p.getByRole("button", { name: s, exact: true });
async function scenario() {
  if (phase === "schedule") {
    await p.goto("http://frontend/login");
    await p.getByLabel("Логин", { exact: true }).fill("registrar");
    await p
      .getByLabel("Пароль", { exact: true })
      .fill(process.env.DEMO_PASSWORD);
    await button("Войти").click();
    await expect(
      p.getByRole("heading", { name: "Дневной реестр" }),
    ).toBeVisible();
    const result = p.waitForResponse(
      (r) => new URL(r.url()).pathname === "/v1/schedules" && r.ok(),
    );
    await button("Перечитать расписание").click();
    const body = await (await result).json();
    assert.ok(
      body.items?.some((s) => s.doctor && s.startsAt && s.endsAt),
      "MIS still serves today’s roster",
    );
    return;
  }
  await p.goto(bi + "/auth/login");
  await p
    .locator("input[type=email], input[name=username]")
    .first()
    .fill("analyst@clinic.example");
  await p.locator("input[type=password]").fill(process.env.BI_ANALYST_PASSWORD);
  await p.getByRole("button", { name: /sign in/i }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/auth/"));
  async function search(name, model) {
    const r = await context.request.get(bi + "/api/search", {
      params: { q: name },
    });
    assert.ok(r.ok());
    return (await r.json()).data.filter(
      (x) => x.name === name && x.model === model,
    );
  }
  const dashboards = await search(title, "dashboard");
  assert.equal(dashboards.length, 1);
  const id = dashboards[0].id;
  const api = await request.newContext({ baseURL: bi });
  const session = await api.post("/api/session", {
    data: {
      username: "admin@clinic.example",
      password: process.env.BI_ADMIN_PASSWORD,
    },
  });
  assert.ok(session.ok(), `admin session ${session.status()}`);
  const definition = await (await api.get(`/api/dashboard/${id}`)).json();
  assert.equal(definition.public_uuid, null);
  const cards = definition.dashcards.filter((d) => d.card_id != null);
  for (const dashcard of cards)
    dashcard.card = {
      ...dashcard.card,
      ...(await (await api.get(`/api/card/${dashcard.card_id}`)).json()),
    };
  assert.equal(definition.dashcards.length, titles.length + 1);
  assert.deepEqual(
    cards.map((d) => d.card.name).sort(),
    titles.slice().sort(),
  );
  const nativeSql = (card) => {
    const query = card.dataset_query || {};
    const stage = (query.stages || []).find(
      (s) => s["lib/type"] === "mbql.stage/native",
    );
    return query.native?.query ?? stage?.native;
  };
  const templateTags = (card) => {
    const query = card.dataset_query || {};
    if (query.native?.["template-tags"]) return query.native["template-tags"];
    const stage = (query.stages || []).find(
      (s) => s["lib/type"] === "mbql.stage/native",
    );
    return Object.fromEntries(
      (stage?.["template-tags"] ?? []).map((t) => [t.name, t]),
    );
  };
  const dimensionFieldId = (dimension) =>
    Array.isArray(dimension) ? dimension[2] : undefined;
  for (const dashcard of cards) {
    const sql = nativeSql(dashcard.card);
    assert.equal(typeof sql, "string", dashcard.card.name);
    assert.match(
      sql,
      /analytics\.(clinic_monthly|snapshot)/,
      dashcard.card.name,
    );
    assert.doesNotMatch(
      sql,
      /capacity_monthly|booking_monthly/,
      dashcard.card.name,
    );
  }
  const period = definition.parameters.find((x) => x.id === "period");
  assert.equal(period.name, "Период (МСК)");
  assert.equal(period.type, "date/all-options");
  assert.equal(period.default, "past1months");
  const specialty = definition.parameters.find((x) => x.slug === "specialty");
  assert.equal(specialty.name, "Текущая специальность");
  assert.equal(specialty.type, "string/=");
  const databaseId = cards[0].card.dataset_query.database;
  const metadata = await (
    await api.get(`/api/database/${databaseId}/metadata?remove_inactive=true`)
  ).json();
  const clinic = metadata.tables.find(
    (t) => t.schema === "analytics" && t.name === "clinic_monthly",
  );
  assert.ok(clinic, "analytics.clinic_monthly is visible to Metabase");
  const fieldId = (name) => clinic.fields.find((f) => f.name === name).id;
  for (const dashcard of cards.filter((d) =>
    nativeSql(d.card).includes("analytics.clinic_monthly"),
  )) {
    const tags = templateTags(dashcard.card);
    assert.equal(dimensionFieldId(tags.period.dimension), fieldId("month_start"));
    assert.equal(
      dimensionFieldId(tags.specialty.dimension),
      fieldId("current_specialty"),
    );
    assert.deepEqual(
      (dashcard.parameter_mappings ?? []).map((m) => m.parameter_id).sort(),
      ["period", "specialty"],
    );
  }
  const snapshotQuery = nativeSql(
    cards.find((d) => d.card.name === "Последнее обновление снимка (МСК)")
      .card,
  );
  for (const token of ["analytics.snapshot", "refreshed_at", "age", "stale", "snapshot_id", "status", "EMPTY"])
    assert.ok(snapshotQuery.includes(token), token);
  assert.ok(snapshotQuery.includes("старше 24 часов"));
  const anon = await browser.newContext();
  try {
    assert.equal(
      (await anon.request.get(`${bi}/api/dashboard/${id}`)).status(),
      401,
    );
  } finally {
    await anon.close();
  }
  const card = (name) => {
    const dashcard = cards.find((d) => d.card.name === name);
    return p.locator(
      `[data-testid="dashcard"][data-dashcard-key="${dashcard.id}"]`,
    );
  };
  const usage = card("Взвешенная загрузка"),
    hours = card("Рабочие часы"),
    visits = card("Завершённые посещения"),
    cancellations = card("Доля отмен"),
    snapshot = card("Последнее обновление снимка (МСК)");
  async function statusRows(value) {
    const statusCard = cards.find(
      (d) => d.card.name === "Распределение статусов записей",
    );
    const r = await api.post(`/api/card/${statusCard.card_id}/query`, {
        data: {
          parameters: [
            {
              id: "period",
              type: "date/all-options",
              value,
              target: ["dimension", ["template-tag", "period"]],
            },
          ],
        },
      },
    );
    assert.ok(r.ok(), `${value}: ${r.status()} ${await r.text()}`);
    return Object.fromEntries(
      (await r.json()).data.rows.map(([status, count]) => [
        status,
        Number(count),
      ]),
    );
  }
  // Default filter is the last closed month: only the frozen demo history is visible.
  // Weighted utilization is 31,25 % (300/960), not the current month's 0 %.
  // Metabase remembers a user's last filters, so this is asserted on the first (fresh) view only.
  if (phase === "create") {
    await p.goto(`${bi}/dashboard/${id}`);
    await expect(usage).toContainText(/31[.,]25\s*%/, { timeout: 30000 });
    await expect(hours).toContainText(/\b16\b/);
    await expect(visits).toContainText(/\b10\b/);
    await expect(cancellations).toContainText(/1[67](?:[.,]\d+)?\s*%/);
    assert.deepEqual(await statusRows("past1months"), {
      BOOKED: 0,
      IN_PROGRESS: 0,
      COMPLETED: 10,
      CANCELLED: 2,
    });
  }
  // The current month is open: planned shifts without completed visits, so KPI is preliminary.
  await p.goto(`${bi}/dashboard/${id}?period=thismonth`);
  await expect(hours).toContainText(/\b384\b/, { timeout: 30000 });
  await expect(usage).toContainText(/\b0(?:[.,]0+)?\s*%/);
  await expect(visits).toContainText(/\b0\b/);
  const current = await statusRows("thismonth");
  assert.equal(current.BOOKED, 1);
  assert.equal(current.IN_PROGRESS, 1);
  assert.equal(current.COMPLETED, 0);
  await expect(snapshot).toContainText(/МСК/);
  await expect(snapshot).toContainText(/·\s*актуален/);
  await expect(snapshot).toContainText(/снимок \d+/);
  await expect(snapshot).not.toContainText(/старше 24 часов/);
  if (phase === "persisted") {
    for (const name of titles)
      assert.equal((await search(name, "card")).length, 1, name);
    await p.goto(`${bi}/dashboard/${id}?period=past1months`);
    await expect(usage).toContainText(/31[.,]25\s*%/, { timeout: 30000 });
    await expect(snapshot).toContainText(/·\s*актуален/);
  }
  await api.dispose();
}
try {
  await scenario();
  console.log(`BI browser: ${phase} passed`);
} catch (error) {
  console.error(
    `BI ${phase} at ${p.url()}\n${(await p.locator("body").innerText()).slice(-4000)}`,
  );
  throw error;
} finally {
  await browser.close();
}
