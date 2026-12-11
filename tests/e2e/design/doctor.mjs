// DS-T16: очередь врача, подтверждение старта и редактор приёма.
// Фикстура: 09:00 идёт приём, 10:00 запись, 11:00 отмена. Старт 10:00 —
// единственный POST :start; отмена диалога не создаёт приём.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";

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

// API возвращает записи не по времени.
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
  "/v1/encounters/e1": (route) => json(route, mine),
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
      assert.equal(body.etag, "2");
      assert.equal(body.resource.diagnosis, "ОРВИ");
      recordVersion = Number(body?.etag ?? 0) + 1;
      return json(
        route,
        protocolRecord(recordVersion, body?.resource?.diagnosis ?? ""),
      );
    }
    return json(route, {
      items: new URL(request.url()).searchParams.get("encounter") === mine.name
        ? []
        : [protocolRecord(recordVersion, ["", "", "Грипп", "ОРВИ"][recordVersion])],
    });
  },
};

const countStarts = (requests) =>
  requests.filter((r) => r.method === "POST" && r.path.endsWith(":start")).length;

async function showQueue(page) {
  await page.getByRole("combobox", { name: "Рабочий список" }).click();
  await page.getByRole("option", { name: /^На рассмотрении/ }).click();
  return page.getByRole("region", { name: "Очередь рассмотрения" });
}

const desktop = await context({ role: "doctor", overrides });
const { page, requests } = desktop;
try {
  await page.goto(`${BASE}/doctor?date=${DAY}`, { waitUntil: "load" });
  await page.getByRole("complementary", { name: "Очередь врача" }).waitFor();

  const day = page.getByRole("region", { name: "Мои записи" });
  const row = (time) => day.getByRole("listitem").filter({ hasText: time });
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
  const rows = await day.getByRole("listitem").allTextContents();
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
  const editor = page.getByRole("region", { name: "Рабочая область врача" });
  const visit = editor.getByRole("region", { name: "Ведение приёма" });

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

  await trigger.click();
  await startDialog.getByRole("button", { name: "Начать приём" }).click();
  await expect(startDialog).toBeHidden();
  await expect(page).toHaveURL(/encounter=e2/);
  await expect(visit.getByRole("heading", { name: sokolova.fullName })).toBeVisible();
  await expect(visit).toContainText("10:00–10:30 МСК");
  await expect(visit).not.toContainText("patients/");
  await expect(row("10:00")).toHaveAttribute("aria-current", "true");
  assert.equal(countStarts(requests), 1);
  for (const tab of ["Протокол", "Назначения", "Направления", "Результаты"]) {
    await expect(visit.getByRole("tab", { name: tab })).toBeVisible();
  }
  console.log("PASS: confirm-post");

  const resume = row("10:00").getByRole("button", { name: "Продолжить приём" });
  const back = editor.getByRole("button", { name: "К очереди" });
  await back.click();
  await expect(visit).toBeHidden();
  await resume.click();
  await expect(editor).toBeFocused();
  await back.click();
  await expect(resume).toBeFocused();
  await resume.click();
  await expect(visit).toContainText(sokolova.fullName);
  assert.equal(countStarts(requests), 1);
  console.log("PASS: editor-focus");

  const complete = visit.getByRole("button", { name: "Завершить приём" });
  await expect(complete).toBeDisabled();
  await expect(visit).toContainText("Сначала сохраните протокол с диагнозом");
  console.log("PASS: diagnosis-gate");

  const diagnosis = visit.getByLabel("Диагноз", { exact: true });
  const save = visit.getByRole("button", { name: "Сохранить версию" });
  await diagnosis.fill("ОРВИ");
  await save.click();
  const conflict = visit.getByText("Ваша версия 1, текущая 2");
  await expect(conflict).toBeVisible();
  await expect(diagnosis).toHaveValue("ОРВИ");
  await expect(visit.getByRole("button", { name: "Принять текущую" })).toBeVisible();
  await expect(save).toBeDisabled();
  const reread = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/v1/records" && response.request().method() === "GET");
  await visit.getByRole("button", { name: "Перечитать", exact: true }).click();
  await reread;
  await expect(diagnosis).toHaveValue("ОРВИ");
  await visit.getByRole("button", { name: "Сверил версии: оставить мой ввод" }).click();
  await expect(conflict).toBeHidden();
  await save.click();
  await expect(visit).toContainText("Сохранена версия протокола 3.");
  await expect(complete).toBeEnabled();
  await shot(page, "doctor-editor-1280");
  console.log("PASS: version-conflict");

  await back.click();
  const queue = await showQueue(page);
  for (const [study, version] of [["ОАК", 2], ["Биохимия", 1]]) {
    const item = queue.getByRole("listitem").filter({ hasText: study });
    await expect(item).toContainText(`версия ${version}`);
    await expect(item).not.toContainText("patients/");
    await expect(item.getByRole("button", { name: "К приёму" })).toBeEnabled();
    await expect(item.getByRole("button", { name: "К результатам" })).toBeEnabled();
  }
  console.log("PASS: queue-row");

  assert.deepEqual(desktop.consoleErrors, [], `console: ${desktop.consoleErrors}`);
  await shot(page, "doctor-started-1280");
} finally {
  await desktop.close();
}

// Один live-region на регион: пока очередь грузится, статус ровно один.
let releaseQueue;
const pending = new Promise((resolve) => { releaseQueue = resolve; });
const live = await context({
  role: "doctor",
  overrides: {
    "/v1/resultQueue": async (route) => {
      await pending;
      return json(route, { items: [{ ...queueResult, source: "" }] });
    },
  },
});
try {
  await live.page.goto(`${BASE}/doctor?date=${DAY}`, { waitUntil: "load" });
  const queueRegion = await showQueue(live.page);
  await expect(queueRegion.getByRole("status")).toHaveCount(1);
  releaseQueue();
  await queueRegion.getByText("Исследование не указано").waitFor();
  console.log("PASS: live-region");
} finally {
  releaseQueue();
  await live.close();
}

const mobile = await context({ role: "doctor", viewport: { width: 360, height: 800 } });
try {
  await mobile.page.goto(`${BASE}/doctor?date=${DAY}`, { waitUntil: "load" });
  await mobile.page.getByRole("button", { name: /^Начать приём по записи/ }).waitFor();
  await expectNoOverflow(mobile.page);

  const width = mobile.page.viewportSize().width;
  const regions = ["Мои записи", "Очередь рассмотрения"];
  for (const name of regions) {
    const region = name === "Мои записи"
      ? mobile.page.getByRole("region", { name })
      : await showQueue(mobile.page);
    await region.getByRole("listitem").first().waitFor();
    await expectNoOverflow(mobile.page);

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

    await expect(region.getByRole("table")).toHaveCount(0);
    assert.ok(await region.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    console.log(`360 ${name}: actions=${visible}, maxRight=${Math.round(maxRight)}`);
  }

  await shot(mobile.page, "doctor-360");
  console.log("PASS: width-360");
  assert.deepEqual(mobile.consoleErrors, [], `console: ${mobile.consoleErrors}`);
} finally {
  await mobile.close();
}
