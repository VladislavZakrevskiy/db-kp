// DS-T16: врач видит «Сейчас», пациентов в дне и диалог старта приёма.
// Фикстура: 09:00 идёт приём, 10:00 запись, 11:00 отмена. Старт 10:00 —
// единственный POST :start; отмена диалога не создаёт приём.
import assert from "node:assert/strict";

import {
  BASE,
  context,
  expectNoOverflow,
  shot,
} from "./lib.mjs";

const DAY = "2026-12-20";
const at = (time) => `${DAY}T${time}+03:00`;

const kovalev = { name: "patients/p1", fullName: "Ковалёв Иван Сергеевич" };
const sokolova = { name: "patients/p2", fullName: "Соколова Мария Петровна" };
const orlov = { name: "patients/p3", fullName: "Орлов Пётр Ильич" };

const appt = (name, patient, time, status, etag) => ({
  name: `appointments/${name}`,
  patient: patient.name,
  doctor: "staff/d1",
  schedule: "schedules/s1",
  startsAt: at(time),
  endsAt: at(`${time.slice(0, 2)}:30:00`),
  status,
  etag,
  patientFullName: patient.fullName,
});

const mine = {
  name: "encounters/e1",
  appointment: "appointments/a1",
  responsibleDoctor: "staff/d1",
  openedAt: at("09:00:00"),
  etag: "1",
};

const startedEncounter = {
  name: "encounters/e2",
  appointment: "appointments/a2",
  responsibleDoctor: "staff/d1",
  patient: sokolova.name,
  openedAt: at("10:00:00"),
  etag: "1",
};

// Порядок в ответе намеренно «неправильный»: открытый приём обязан всплыть
// клиентским сортировщиком (до BE-E).
const list = (started) => [
  appt("a2", sokolova, "10:00:00", started ? "IN_PROGRESS" : "BOOKED", "1"),
  appt("a3", orlov, "11:00:00", "CANCELLED", "1"),
  appt("a1", kovalev, "09:00:00", "IN_PROGRESS", "1"),
];

function json(route, value) {
  return route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { etag: '"1"' },
    body: JSON.stringify(value),
  });
}

let started = false;

// BE-B нет: у Result только реальные поля (referral/version/время/источник).
// Пациент и исследование — из направления, при его отсутствии fallback.
const queueResult = {
  name: "results/r1",
  referral: "referrals/rf1",
  version: 2,
  author: "staff/d1",
  enteredAt: at("11:00:00"),
  performedAt: at("10:50:00"),
  source: "Лаборатория",
  resultText: "Гемоглобин 140 г/л",
};
const queueNoPatient = {
  name: "results/r2",
  referral: "referrals/rf2",
  version: 1,
  author: "staff/d1",
  enteredAt: at("09:40:00"),
  performedAt: at("09:30:00"),
  source: "Лаборатория",
  resultText: "Глюкоза 5.1",
};
const referralRows = [
  { name: "referrals/rf1", encounter: "encounters/e2", responsibleDoctor: "staff/d1", study: "ОАК", createdAt: at("10:10:00"), etag: "1" },
  { name: "referrals/rf2", encounter: "encounters/e1", responsibleDoctor: "staff/d1", study: "Биохимия", createdAt: at("09:10:00"), etag: "1" },
];

// Протокол: первая версия без диагноза, конфликт 409/код 10, затем успех.
let recordVersion = 1;
let recordConflict = true;
const protocolRecord = (version, diagnosis) => ({
  name: "records/rec",
  encounter: "encounters/e2",
  version,
  author: "staff/d1",
  createdAt: at("10:05:00"),
  complaints: "",
  history: "",
  examination: "",
  diagnosis,
  recommendations: "",
});
const overrides = {
  "/v1/appointments": (route) => json(route, { items: list(started) }),
  "/v1/encounters": (route) =>
    json(route, { items: started ? [startedEncounter, mine] : [mine] }),
  "/v1/encounters/e2": (route) => json(route, startedEncounter),
  "/v1/appointments/a2:start": (route) => {
    started = true;
    return json(route, startedEncounter);
  },
  "/v1/resultQueue": (route) => json(route, { items: [queueResult, queueNoPatient] }),
  "/v1/referrals": (route, request) => {
    const url = new URL(request.url());
    return json(route, {
      items: url.searchParams.has("encounter") ? [] : referralRows,
    });
  },
  "/v1/records": (route, request) => {
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      if (recordConflict && body?.etag === "1") {
        recordConflict = false;
        recordVersion = 2;
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ code: 10, message: "aborted: version mismatch" }),
        });
      }
      recordVersion = Number(body?.etag ?? 0) + 1;
      return json(
        route,
        protocolRecord(recordVersion, body?.resource?.diagnosis ?? ""),
      );
    }
    return json(route, {
      items: [protocolRecord(recordVersion, recordVersion > 1 ? "Грипп" : "")],
    });
  },
};

const countStarts = (requests) =>
  requests.filter((r) => r.method === "POST" && r.path.endsWith(":start")).length;

const desktop = await context({ role: "doctor", overrides });
const { page, requests } = desktop;
try {
  await page.goto(`${BASE}/doctor?date=${DAY}`, { waitUntil: "load" });
  await page.getByRole("region", { name: "Сейчас" }).waitFor();

  const day = page.getByRole("region", { name: "Мои записи" });
  const row = (time) => day.getByRole("row").filter({ hasText: time });
  await row("09:00").waitFor();

  // patient-column: имя из patientFullName, а не «Другой пациент».
  assert.match(
    await row("09:00").innerText(),
    /Ковалёв Иван Сергеевич/,
    `строка 09:00 без пациента: ${await row("09:00").innerText()}`,
  );
  assert.match(await row("10:00").innerText(), /Соколова Мария Петровна/);
  console.log("PASS: patient-column");
  await shot(page, "doctor-1280");

  // open-first: идущий приём выше будущей записи, хотя API отдал его ниже.
  const rows = await day.getByRole("row").allTextContents();
  const index = (time) => rows.findIndex((text) => text.includes(time));
  assert.ok(
    index("09:00") < index("10:00") && index("10:00") < index("11:00"),
    `порядок строк: ${JSON.stringify(rows)}`,
  );
  console.log("PASS: open-first");

  // Фильтр «только открытые» оставляет идущий приём.
  await day.getByRole("checkbox", { name: "Только открытые" }).check();
  await row("09:00").waitFor();
  assert.equal(await row("10:00").count(), 0, "закрытая запись не отфильтрована");
  console.log("PASS: open-filter");
  await day.getByRole("checkbox", { name: "Только открытые" }).uncheck();
  await row("10:00").waitFor();

  // У отменённой записи нет «Открыть карту»: отказа нет после клика.
  assert.equal(
    await row("11:00").getByRole("button", { name: /Открыть карту/ }).count(),
    0,
    "у отменённой записи есть «Открыть карту»",
  );
  console.log("PASS: cancelled-no-map");

  const trigger = row("10:00").getByRole("button", { name: /Начать приём/ });
  const startDialog = page.getByRole("dialog", { name: "Начать приём?" });
  const drawer = page.getByRole("dialog", { name: /^Приём/ });

  // start-dialog: предмет диалога и последствие названы до подтверждения.
  await trigger.click();
  await startDialog.waitFor();
  const dialogText = await startDialog.innerText();
  assert.match(dialogText, /Начать приём\?/);
  assert.match(dialogText, /Соколова Мария Петровна/, dialogText);
  assert.match(dialogText, /Отменить начатый приём нельзя/, dialogText);
  await page.waitForFunction(
    () => document.activeElement?.textContent?.trim() === "Отмена",
  );
  await shot(page, "doctor-dialog-1280");
  console.log("PASS: start-dialog");

  // cancel-no-post: «Отмена» закрывает диалог, приём не создан, фокус вернулся.
  await startDialog.getByRole("button", { name: "Отмена" }).click();
  await startDialog.waitFor({ state: "hidden" });
  assert.equal(countStarts(requests), 0, "отмена диалога создала приём");
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label")?.startsWith("Начать приём"),
  );

  // Esc — тот же отказ и возврат фокуса на кнопку-триггер.
  await trigger.click();
  await startDialog.waitFor();
  await page.keyboard.press("Escape");
  await startDialog.waitFor({ state: "hidden" });
  assert.equal(countStarts(requests), 0, "Esc создал приём");
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label")?.startsWith("Начать приём"),
  );
  console.log("PASS: cancel-no-post");

  // confirm-post: ровно один POST :start, приём выбран и открыт drawer'ом.
  await trigger.click();
  await startDialog.waitFor();
  await startDialog.getByRole("button", { name: "Начать приём" }).click();
  await startDialog.waitFor({ state: "hidden" });
  // Старт не открывает drawer сам: «Сейчас» показывает «Продолжить приём».
  const nowButton = page.getByRole("button", { name: "Продолжить приём" });
  await nowButton.waitFor();
  assert.equal(countStarts(requests), 1, `POST :start = ${countStarts(requests)}`);
  console.log("PASS: confirm-post");

  // Приём открывается drawer'ом с вкладками; Esc закрывает и возвращает фокус.
  await nowButton.click();
  await drawer.waitFor();
  assert.match(await drawer.innerText(), /Приём/);
  await page
    .getByRole("dialog", { name: /^Приём \d{2}:\d{2}–\d{2}:\d{2}$/ })
    .waitFor();
  assert.doesNotMatch(await drawer.innerText(), /patients\//);
  for (const tab of ["Протокол", "Назначения", "Направления", "Результаты"]) {
    await drawer.getByRole("tab", { name: tab }).waitFor();
  }
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "hidden" });
  await page.waitForFunction(
    () => document.activeElement?.textContent?.trim() === "Продолжить приём",
  );
  console.log("PASS: drawer-esc");

  await nowButton.click();
  await drawer.waitFor();
  const complete = drawer.getByRole("button", { name: "Завершить приём" });
  assert.equal(await complete.isDisabled(), true, "завершение до диагноза доступно");
  assert.match(await drawer.innerText(), /Сначала сохраните протокол с диагнозом/);
  console.log("PASS: diagnosis-gate");

  const diagnosis = drawer.locator('textarea[aria-label="Диагноз"]');
  await diagnosis.fill("ОРВИ");
  await drawer.getByRole("button", { name: "Сохранить версию" }).click();
  await drawer.getByText("Ваша версия 1, текущая 2").waitFor();
  assert.equal(await diagnosis.inputValue(), "ОРВИ", "конфликт стёр ввод");
  await drawer.getByRole("button", { name: "Перечитать", exact: true }).waitFor();
  await drawer.getByRole("button", { name: "Принять текущую" }).waitFor();
  console.log("PASS: version-conflict");

  // После перечитывания база — текущая версия, ввод остаётся, сохранение проходит.
  await drawer.getByRole("button", { name: "Перечитать", exact: true }).click();
  await drawer.getByText("Ваша версия 1, текущая 2").waitFor({ state: "hidden" });
  // Форма перечитывает приём: дожидаемся, пока протокол вернётся в DOM.
  await diagnosis.waitFor({ state: "attached" });
  assert.equal(await diagnosis.inputValue(), "ОРВИ", "перечитывание стёрло ввод");
  await drawer.getByRole("button", { name: "Сохранить версию" }).click();
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("button")].some(
        (b) => b.textContent?.trim() === "Завершить приём" && !b.disabled,
      ),
  );
  await shot(page, "doctor-drawer-1280");

  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "hidden" });

  // Очередь: пациент и исследование в строке, без BE-B — fallback и приём.
  const queue = page.getByRole("region", { name: "Очередь рассмотрения" });
  const oac = queue.getByRole("row").filter({ hasText: "ОАК" });
  await oac.waitFor();
  assert.match(await oac.innerText(), /Пациент не указан/);
  assert.match(await oac.innerText(), /К приёму/);
  const fallback = queue.getByRole("row").filter({ hasText: "Биохимия" });
  assert.match(await fallback.innerText(), /Пациент не указан/);
  assert.match(await fallback.innerText(), /К приёму/);
  console.log("PASS: queue-row");

  assert.deepEqual(desktop.consoleErrors, [], `console: ${desktop.consoleErrors}`);
  await shot(page, "doctor-started-1280");
} finally {
  await desktop.close();
}

// Один live-region на регион: пока очередь грузится, статус ровно один.
const live = await context({
  role: "doctor",
  overrides: {
    "/v1/resultQueue": async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return json(route, { items: [queueResult] });
    },
  },
});
try {
  await live.page.goto(`${BASE}/doctor?date=${DAY}`, { waitUntil: "load" });
  const queueRegion = live.page.getByRole("region", {
    name: "Очередь рассмотрения",
  });
  await queueRegion.waitFor();
  const statuses = await queueRegion.locator('[role="status"]').count();
  assert.equal(statuses, 1, `live-region в очереди: ${statuses}`);
  await queueRegion.getByText("Исследование не указано").waitFor();
  console.log("PASS: live-region");
} finally {
  await live.close();
}

const mobile = await context({ role: "doctor", viewport: { width: 360, height: 800 } });
try {
  await mobile.page.goto(`${BASE}/doctor?date=${DAY}`, { waitUntil: "load" });
  await mobile.page.getByRole("region", { name: "Сейчас" }).waitFor();
  await expectNoOverflow(mobile.page);

  const width = mobile.page.viewportSize().width;
  const regions = ["Мои записи", "Очередь рассмотрения"];
  for (const name of regions) {
    const region = mobile.page.getByRole("region", { name });

    // Действия не выходят за viewport: внутренний скролл таблицы их обрезал.
    const buttons = region.getByRole("button");
    const count = await buttons.count();
    let visible = 0;
    let maxRight = 0;
    for (let i = 0; i < count; i += 1) {
      const box = await buttons.nth(i).boundingBox();
      if (!box) continue;
      visible += 1;
      maxRight = Math.max(maxRight, box.x + box.width);
      const label = (await buttons.nth(i).innerText()).replaceAll("\n", " ");
      assert.ok(
        box.x >= -0.5 && box.x + box.width <= width + 0.5,
        `${name}: «${label}» right=${Math.round(box.x + box.width)} > ${width}`,
      );
    }
    assert.ok(visible > 0, `${name}: нет видимых действий на 360`);

    // Таблица дня/очереди на 360 заменена карточками: .g-table без скролла.
    const tables = await region.evaluate((el) =>
      [...el.querySelectorAll(".g-table")].map((t) => ({
        scroll: t.scrollWidth,
        client: t.clientWidth,
      })),
    );
    for (const t of tables) {
      assert.ok(
        t.scroll <= t.client + 1,
        `${name}: .g-table скроллится ${t.scroll} > ${t.client}`,
      );
    }
    assert.equal(
      tables.length,
      0,
      `${name}: на 360 остаётся таблица вместо карточек`,
    );
    await region.locator(".day-cards, .queue-cards").first().waitFor();
    console.log(`360 ${name}: actions=${visible}, maxRight=${Math.round(maxRight)}, tables=${tables.length}`);
  }

  await shot(mobile.page, "doctor-360");
  console.log("PASS: width-360");
  assert.deepEqual(mobile.consoleErrors, [], `console: ${mobile.consoleErrors}`);
} finally {
  await mobile.close();
}
