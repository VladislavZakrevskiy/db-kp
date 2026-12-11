// DS-T14: доска регистратора на фикстурах (без БД): имя в слоте, выбор
// свободного времени, roving-фокус, повтор после ошибки чтения и 360px.
import assert from "node:assert/strict";
import {
  BASE,
  context,
  doctor,
  expectNoOverflow,
  patient,
  schedule,
  shot,
} from "./lib.mjs";

const DAY = "2026-12-20";
const at = (time) => `${DAY}T${time}+03:00`;
const booked = {
  name: "appointments/a9",
  patient: patient.name,
  doctor: doctor.name,
  schedule: schedule.name,
  startsAt: at("09:00:00"),
  endsAt: at("09:30:00"),
  status: "BOOKED",
  etag: "1",
  patientName: "Ковалёв Иван Сергеевич",
};
const URL_DAY = `${BASE}/registrar?date=${DAY}&doctor=${doctor.name}`;
const reply = (route, value, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  });
const appointments = (items) => (route) => reply(route, { items });
const focusedLabel = (page) =>
  page.evaluate(() => document.activeElement?.getAttribute("aria-label"));

const board = await context({
  role: "registrar",
  overrides: { "/v1/appointments": appointments([booked]) },
});
try {
  const { page, consoleErrors } = board;
  await page.clock.setFixedTime(new Date(at("09:00:00")));
  await page.goto(URL_DAY, { waitUntil: "load" });
  await page
    .getByRole("heading", { name: "Регистратура", exact: true })
    .waitFor();
  await page
    .getByRole("textbox", { name: "Поиск по ФИО", exact: true })
    .waitFor();
  console.log("PASS: label");
  const named = page.getByRole("button", {
    name: "09:00 Ковалёв Иван Сергеевич",
  });
  await named.waitFor();
  await named.getByText(booked.patientName, { exact: true }).waitFor();
  await page.getByRole("columnheader", { name: new RegExp(doctor.fullName) }).waitFor();
  assert.match(
    await page.getByText("20 декабря", { exact: false }).first().innerText(),
    /20 декабря/,
  );
  console.log("PASS: board");
  await shot(page, "board");

  const free = page.getByRole("button", { name: "09:30 свободно" });
  await page.getByRole("button", { name: "Ближайшее время: 09:30" }).click();
  assert.equal(await free.getAttribute("aria-pressed"), "true");
  await free.click();
  assert.equal(
    await page.getByLabel("Начало записи (МСК)", { exact: true }).inputValue(),
    `${DAY}T09:30`,
  );
  assert.equal(
    await page.getByLabel("Конец записи (МСК)", { exact: true }).inputValue(),
    `${DAY}T10:00`,
  );
  console.log("PASS: slot-pick");

  await free.focus();
  await page.keyboard.press("ArrowDown");
  assert.equal(await focusedLabel(page), "10:00 свободно");
  await page.keyboard.press("ArrowUp");
  assert.equal(await focusedLabel(page), "09:30 свободно");
  console.log("PASS: arrows");
  assert.deepEqual(consoleErrors, [], `ошибки консоли: ${consoleErrors.join(" | ")}`);
} finally {
  await board.close();
}

let failed = false;
const flaky = (route) => {
  if (failed) return appointments([booked])(route);
  failed = true;
  return reply(route, { code: 14, message: "Сервис недоступен" }, 503);
};
const retryBoard = await context({
  role: "registrar",
  viewport: { width: 768, height: 900 },
  overrides: { "/v1/appointments": flaky },
});
try {
  const { page, consoleErrors } = retryBoard;
  await page.goto(URL_DAY, { waitUntil: "load" });
  const retry = page.getByRole("button", { name: "Повторить", exact: true });
  await retry.waitFor();
  assert.match(page.url(), /date=2026-12-20/);
  assert.match(page.url(), /doctor=staff(?:%2F|\/)d1/);
  assert.equal(
    await page.getByLabel("День расписания (МСК)", { exact: true }).inputValue(),
    DAY,
  );
  await shot(page, "error");
  await retry.click();
  await page.getByRole("button", { name: "09:30 свободно" }).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Повторить", exact: true }).count(),
    0,
  );
  assert.deepEqual(consoleErrors, [], `ошибки консоли: ${consoleErrors.join(" | ")}`);
  console.log("PASS: error-retry");
} finally {
  await retryBoard.close();
}

const narrow = await context({
  role: "registrar",
  viewport: { width: 360, height: 800 },
  overrides: { "/v1/appointments": appointments([booked]) },
});
try {
  const { page, consoleErrors } = narrow;
  await page.goto(URL_DAY, { waitUntil: "load" });
  await page.getByRole("button", { name: "09:30 свободно" }).waitFor();
  await expectNoOverflow(page);
  const grid = page.getByRole("table", { name: "Расписание врачей по времени" });
  const times = grid.getByRole("rowheader");
  const labels = await times.allTextContents();
  assert.ok(labels.includes("09:00") && labels.includes("09:30"));
  let bottom = 0;
  for (const time of labels) {
    const header = grid.getByRole("rowheader", { name: time, exact: true });
    const slot = grid.getByRole("button", { name: new RegExp(`^${time} `) });
    const box = await slot.boundingBox();
    assert.ok(await header.isVisible() && box && box.y >= bottom, `360: строка ${time}`);
    assert.ok(box.x >= 0 && box.x + box.width <= 361, `360: слот ${time} обрезан`);
    bottom = box.y + box.height;
  }
  assert.deepEqual(consoleErrors, [], `ошибки консоли: ${consoleErrors.join(" | ")}`);
  console.log("PASS: width-360");
  await shot(page, "board-360");
} finally {
  await narrow.close();
}

const cancelled = {
  ...booked,
  name: "appointments/a10",
  startsAt: at("10:00:00"),
  endsAt: at("10:30:00"),
  status: "CANCELLED",
  cancelReason: "Не пришёл",
  patientName: "Петров Пётр",
};
const live = {
  ...booked,
  name: "appointments/a11",
  startsAt: at("13:30:00"),
  endsAt: at("14:00:00"),
  status: "IN_PROGRESS",
  patientName: "Сидоров Илья",
};
const statuses = await context({
  role: "registrar",
  overrides: {
    "/v1/schedules": (route) =>
      reply(route, {
        items: [
          { ...schedule, name: "schedules/m", endsAt: at("11:00:00") },
          { ...schedule, name: "schedules/n", startsAt: at("13:00:00") },
        ],
      }),
    "/v1/appointments": appointments([cancelled, live]),
  },
});
try {
  const { page } = statuses;
  await page.goto(URL_DAY, { waitUntil: "load" });
  const gone = page.getByRole("button", { name: "10:00 Петров Пётр · отменена" });
  await gone.waitFor();
  assert.equal(await gone.getAttribute("title"), "Не пришёл");
  assert.equal(
    await gone.getByText(/Петров Пётр/).evaluate((el) => getComputedStyle(el).textDecorationLine),
    "line-through",
  );
  await page.getByRole("button", { name: "13:30 Сидоров Илья · идёт приём" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /перерыв$/ }).count(), 4);
  await page.getByRole("button", { name: "10:30 свободно" }).focus();
  await page.keyboard.press("ArrowDown");
  assert.equal(await focusedLabel(page), "11:00 перерыв");
} finally {
  await statuses.close();
}

const empty = await context({
  role: "registrar",
  overrides: { "/v1/appointments": appointments([]) },
});
try {
  const { page } = empty;
  await page.clock.setFixedTime(new Date(at("07:30:00")));
  await page.goto(URL_DAY, { waitUntil: "load" });
  await page.getByText("Записей нет", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Первый свободный слот" }).click();
  assert.equal(
    await page.getByLabel("Начало записи (МСК)", { exact: true }).inputValue(),
    `${DAY}T08:00`,
  );
  assert.equal(
    await page.getByLabel("Конец записи (МСК)", { exact: true }).inputValue(),
    `${DAY}T08:30`,
  );
} finally {
  await empty.close();
}

// DS-T15: инспектор записи — диалог «было → станет», Esc, итог отмены.
const click = (counter, locator) => {
  counter.value += 1;
  return locator.click();
};

const transferClicks = { value: 0 };
let transferItems = [booked];
const transferCtx = await context({
  role: "registrar",
  overrides: {
    "/v1/appointments": (route) => reply(route, { items: transferItems }),
    "/v1/appointments/a9:reschedule": (route) => {
      const body = route.request().postDataJSON();
      const moved = { ...booked, startsAt: body.startsAt, endsAt: body.endsAt };
      transferItems = [moved];
      return reply(route, moved);
    },
  },
});
try {
  const { page } = transferCtx;
  await page.goto(URL_DAY, { waitUntil: "load" });
  await page
    .getByRole("button", { name: "Выбрать пациента: Пациент Проверочный" })
    .waitFor();
  await page
    .getByRole("button", { name: "Выбрать пациента: Пациент Проверочный" })
    .click();
  await page.getByRole("button", { name: "09:00 Ковалёв Иван Сергеевич" }).click();
  await page.getByRole("button", { name: "09:30 свободно" }).click();
  await page.getByRole("button", { name: "Перенести сюда" }).click();
  const dialog = page.getByRole("dialog", { name: "Перенос записи" });
  await dialog.getByText("было 09:00 → станет 09:30", { exact: true }).waitFor();
  await dialog.getByText("Пациент Проверочный", { exact: false }).waitFor();
  await dialog
    .getByRole("button", { name: "Перенести на 09:30", exact: true })
    .waitFor();
  await shot(page, "transfer-dialog");
  console.log("PASS: transfer-dialog");

  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "09:30 свободно",
    null,
    { timeout: 3000 },
  );
  console.log("PASS: esc-focus");

  transferClicks.value = 0;
  await click(
    transferClicks,
    page.getByRole("button", { name: "09:00 Ковалёв Иван Сергеевич" }),
  );
  await click(
    transferClicks,
    page.getByRole("button", { name: "09:30 свободно" }),
  );
  await click(
    transferClicks,
    page.getByRole("button", { name: "Перенести сюда" }),
  );
  await click(
    transferClicks,
    page.getByRole("button", { name: "Перенести на 09:30", exact: true }),
  );
  await page.getByText("Запись перенесена", { exact: false }).waitFor();
  const move = transferCtx.requests.find(
    (r) => r.path === "/v1/appointments/a9:reschedule",
  );
  assert.equal(move?.body?.startsAt, new Date(at("09:30:00")).toISOString(), "перенос ушёл на 09:30");
  assert.equal(transferClicks.value, 4, `перенос: ${transferClicks.value} действий`);
} finally {
  await transferCtx.close();
}

// Отмена: причина, карточка итога и следующий шаг.
const cancelClicks = { value: 0 };
let cancelItems = [booked];
const cancelCtx = await context({
  role: "registrar",
  overrides: {
    "/v1/appointments": (route) => reply(route, { items: cancelItems }),
    "/v1/appointments/a9:cancel": (route) => {
      const cancelled = {
        ...booked,
        status: "CANCELLED",
        cancelReason: "Просьба пациента",
      };
      cancelItems = [cancelled];
      return reply(route, cancelled);
    },
  },
});
try {
  const { page } = cancelCtx;
  await page.goto(URL_DAY, { waitUntil: "load" });
  const pickPatient = page.getByRole("button", {
    name: "Выбрать пациента: Пациент Проверочный",
  });
  await pickPatient.waitFor();
  await pickPatient.click();
  await click(cancelClicks, page.getByRole("button", { name: "09:00 Ковалёв Иван Сергеевич" }));
  await click(cancelClicks, page.getByRole("button", { name: /^Отменить запись…/ }));
  const dialog = page.getByRole("dialog", { name: "Отменить запись?" });
  await dialog.getByLabel("Причина отмены", { exact: true }).fill("Просьба пациента");
  await click(
    cancelClicks,
    dialog.getByRole("button", { name: "Отменить запись", exact: true }),
  );
  await page.getByText("Запись отменена", { exact: true }).waitFor();
  const next = page.getByRole("button", { name: "Выбрать другой слот" });
  await next.waitFor();
  await shot(page, "cancel-outcome");
  console.log("PASS: cancel-outcome");
  assert.equal(cancelClicks.value, 3, `отмена: ${cancelClicks.value} действий`);

  await next.click();
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label")?.endsWith(" свободно"),
    null,
    { timeout: 3000 },
  );
  await page.getByRole("button", { name: "09:30 свободно" }).click();
  assert.equal(
    await page.getByRole("button", { name: "Записать", exact: true }).isEnabled(),
    true,
    "после выбора слота primary снова активен",
  );
} finally {
  await cancelCtx.close();
}

// Отключённый врач: пометка, disabled option и InlineError.
const inactiveDoctor = {
  name: "staff/d2",
  fullName: "Врач Отключённая",
  specialty: "Терапия",
  login: "doctor2",
  role: "doctor",
  active: false,
  etag: "1",
};
const disabledCtx = await context({
  role: "registrar",
  overrides: {
    "/v1/staff": (route) => reply(route, { items: [inactiveDoctor] }),
    "/v1/schedules": (route) =>
      reply(route, { items: [{ ...schedule, doctor: inactiveDoctor.name }] }),
    "/v1/appointments": appointments([]),
  },
});
try {
  const { page } = disabledCtx;
  await page.goto(`${BASE}/registrar?date=${DAY}`, { waitUntil: "load" });
  await page
    .getByRole("button", { name: "Выбрать пациента: Пациент Проверочный" })
    .click();
  await page.getByRole("button", { name: "09:30 свободно" }).click();
  await page.getByText(/Врач отключён/).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Записать", exact: true }).isDisabled(),
    true,
    "отключённый врач не записывает",
  );
  assert.match(
    await page.getByText(/\(отключён\)/).first().innerText(),
    /\(отключён\)/,
  );
  const combo = page.getByRole("combobox", {
    name: "Рабочий интервал для записи",
  });
  await combo.click();
  const option = page.getByRole("option", { name: /Врач Отключённая/ }).first();
  await option.waitFor();
  assert.equal(await option.getAttribute("aria-disabled"), "true");
  await option.click({ force: true });
  assert.match(await combo.innerText(), /Врач Отключённая/);
  await page.keyboard.press("Escape");

  const filter = page.getByRole("combobox", { name: "Врач расписания" });
  await filter.click();
  const filterOption = page
    .getByRole("option", { name: /Врач Отключённая.*отключён/ })
    .first();
  await filterOption.waitFor();
  assert.equal(
    await filterOption.getAttribute("aria-disabled"),
    "true",
    "фильтр врача: отключённый option не disabled",
  );
  assert.match(await filterOption.innerText(), /\(отключён\)/);
  await page.keyboard.press("Escape");
  console.log("PASS: disabled-doctor");
} finally {
  await disabledCtx.close();
}

// Ошибка чтения интервалов: Alert + «Повторить» над секцией, форма остаётся.
let schedulesReady = false;
const intervalsCtx = await context({
  role: "registrar",
  overrides: {
    "/v1/schedules": (route) => {
      if (schedulesReady) return reply(route, { items: [schedule] });
      schedulesReady = true;
      return reply(route, { code: 14, message: "Сервис недоступен" }, 503);
    },
    "/v1/appointments": appointments([]),
  },
});
try {
  const { page } = intervalsCtx;
  await page.goto(URL_DAY, { waitUntil: "load" });
  const region = page.getByRole("region", { name: "Рабочие интервалы" });
  await region.waitFor();
  await region.getByText(/Сервис недоступен/).waitFor();
  assert.equal(
    await region
      .getByLabel("Начало рабочего интервала (МСК)", { exact: true })
      .count(),
    1,
    "форма интервалов исчезла",
  );
  assert.deepEqual(
    await page.getByLabel("День расписания (МСК)", { exact: true }).inputValue(),
    DAY,
  );
  await region.getByRole("button", { name: "Повторить" }).click();
  await page.getByRole("button", { name: "09:30 свободно" }).waitFor();
  assert.equal(await region.getByRole("alert").count(), 0);
  console.log("PASS: intervals-error");
} finally {
  await intervalsCtx.close();
}

// Бюджет записи: пациент → слот → «Записать».
const createClicks = { value: 0 };
let createItems = [];
const createCtx = await context({
  role: "registrar",
  overrides: {
    "/v1/appointments": (route, request) => {
      if (request.method() === "POST") {
        const created = {
          name: "appointments/new",
          ...request.postDataJSON().resource,
          status: "BOOKED",
          etag: "2",
        };
        createItems = [created];
        return reply(route, created);
      }
      return reply(route, { items: createItems });
    },
  },
});
try {
  const { page } = createCtx;
  await page.goto(URL_DAY, { waitUntil: "load" });
  await click(
    createClicks,
    page.getByRole("button", {
      name: "Выбрать пациента: Пациент Проверочный",
    }),
  );
  await click(
    createClicks,
    page.getByRole("button", { name: "09:30 свободно" }),
  );
  await click(
    createClicks,
    page.getByRole("button", { name: "Записать", exact: true }),
  );
  await page.getByText("Запись подтверждена", { exact: false }).waitFor();
  const created = createCtx.requests.find(
    (r) => r.path === "/v1/appointments" && r.method === "POST",
  );
  assert.equal(created?.body?.resource?.startsAt, new Date(at("09:30:00")).toISOString());
  assert.equal(createClicks.value, 3, `запись: ${createClicks.value} действий`);
} finally {
  await createCtx.close();
}

assert.ok(createClicks.value <= 3, `запись: ${createClicks.value} > 3`);
assert.ok(transferClicks.value <= 4, `перенос: ${transferClicks.value} > 4`);
assert.ok(cancelClicks.value <= 4, `отмена: ${cancelClicks.value} > 4`);
console.log(
  `budget: запись ${createClicks.value}, перенос ${transferClicks.value}, отмена ${cancelClicks.value}`,
);
console.log("PASS: budget");
