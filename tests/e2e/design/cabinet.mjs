// DS-T19: кабинет считает по total (или честно пишет «на странице»), показывает
// смену и состояние сессии, ведёт в рабочее место одной точкой.
// Фикстура врача: 25 записей дня и два интервала смены; total сначала отсутствует,
// затем приходит 57 — подпись обязана смениться на «1–25 из 57».
import assert from "node:assert/strict";

import { BASE, context, expectNoOverflow, shot } from "./lib.mjs";

const DAY = "2026-12-20";
const at = (time) => `${DAY}T${time}+03:00`;

const slot = (index) => {
  const minutes = 8 * 60 + index * 30;
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  return `${hh}:${mm}:00`;
};

const rows = Array.from({ length: 25 }, (_, index) => ({
  name: `appointments/a${index + 1}`,
  patient: `patients/p${index + 1}`,
  doctor: "staff/d1",
  schedule: "schedules/s1",
  startsAt: at(slot(index)),
  endsAt: at(slot(index + 1)),
  status: index === 3 ? "CANCELLED" : "BOOKED",
  etag: "1",
}));

const shifts = [
  {
    name: "schedules/s1",
    doctor: "staff/d1",
    startsAt: at("08:00:00"),
    endsAt: at("12:00:00"),
    etag: "1",
  },
  {
    name: "schedules/s2",
    doctor: "staff/d1",
    startsAt: at("12:30:00"),
    endsAt: at("13:00:00"),
    etag: "1",
  },
];

function json(route, value) {
  return route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { etag: '"1"' },
    body: JSON.stringify(value),
  });
}

// total с сервера: undefined — BE-D ещё не отдаёт поле; 57 — точный итог по фильтру.
let total;
const overrides = {
  "/v1/appointments": (route) =>
    json(route, { items: rows, ...(total === undefined ? {} : { totalCount: total }) }),
  "/v1/schedules": (route) => json(route, { items: shifts }),
  "/v1/resultQueue": (route) => json(route, { items: [], totalCount: 0 }),
};

function region(page, name) {
  return page.getByRole("region", { name });
}

const desktop = await context({ role: "doctor", overrides });
const { page } = desktop;
try {
  await page.goto(`${BASE}/cabinet`, { waitUntil: "load" });
  const day = region(page, "Записи на сегодня");
  await day.waitFor();

  // counters: без total счётчик показывает загруженную страницу и прямо это пишет.
  const today = page.getByText("Сегодня", { exact: true }).locator("..");
  await page.getByText("на странице 25, итог неизвестен").first().waitFor();
  assert.equal(
    (await today.locator("b").innerText()).trim(),
    "25",
    `счётчик без total: ${await today.innerText()}`,
  );
  assert.match(await today.innerText(), /на странице/, "нет подписи «на странице»");
  assert.equal(
    await page.getByText(/из 57/).count(),
    0,
    "синтетический total на странице",
  );

  // Та же страница с total: 57 — счётчик и подпись выборки называют точное число.
  total = 57;
  await day.getByRole("button", { name: "Обновить" }).click();
  await page.getByText("1–25 из 57").waitFor();
  await page.getByText("57", { exact: true }).first().waitFor();
  assert.match(await today.innerText(), /записей в моём расписании/);
  console.log("PASS: counters");
  await shot(page, "cabinet-1280");

  // shift: интервалы врача из расписания, а не пустая карточка.
  const shift = region(page, "Смена сегодня");
  const shiftText = await shift.innerText();
  assert.match(shiftText, /08:00–12:00/, `смена: ${shiftText}`);
  assert.match(shiftText, /12:30–13:00/, `смена: ${shiftText}`);
  console.log("PASS: shift");

  // security: сессия и выход; последний вход API не отдаёт — экран его не выдумывает.
  const security = region(page, "Безопасность");
  const securityText = await security.innerText();
  assert.match(securityText, /Сессия активна/, `безопасность: ${securityText}`);
  assert.match(securityText, /Врач/, "роль не показана");
  assert.doesNotMatch(securityText, /последн/i, "выдуманный последний вход");
  await security.getByRole("button", { name: "Выйти" }).waitFor();
  console.log("PASS: security");

  // single-entry: в содержимом кабинета ровно один вход в рабочее место.
  const main = page.locator("main");
  const entries =
    (await main.getByRole("button", { name: /рабочее место/i }).count()) +
    (await main.getByRole("link", { name: /рабочее место/i }).count());
  assert.equal(entries, 1, `входов в рабочее место: ${entries}`);
  console.log("PASS: single-entry");
} finally {
  await desktop.close();
}

// width-360: одна колонка и никакой горизонтальной прокрутки.
const mobile = await context({
  role: "doctor",
  viewport: { width: 360, height: 800 },
  overrides,
});
try {
  await mobile.page.goto(`${BASE}/cabinet`, { waitUntil: "load" });
  await region(mobile.page, "Записи на сегодня").waitFor();
  const boxes = [];
  for (const cap of ["Сегодня", "Очередь результатов", "Ближайшая запись"]) {
    const box = await mobile.page
      .getByText(cap, { exact: true })
      .first()
      .locator("..")
      .boundingBox();
    assert.ok(box, `нет счётчика «${cap}»`);
    boxes.push(box);
  }
  for (const box of boxes.slice(1)) {
    assert.equal(Math.round(box.x), Math.round(boxes[0].x), "колонки не совпали");
    assert.equal(
      Math.round(box.width),
      Math.round(boxes[0].width),
      "разная ширина колонок",
    );
    assert.ok(box.y > boxes[0].y, "счётчики стоят не друг под другом");
  }
  await expectNoOverflow(mobile.page);
  console.log("PASS: width-360");
  await shot(mobile.page, "cabinet-360");
} finally {
  await mobile.close();
}
