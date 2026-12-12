import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  api, assert, booking, button, db, expect, id, one, proof, request, rows, shot, submit, tabTo, utc,
} from "./harness.mjs";
import { appearances, stopPreview } from "./extension-screens.mjs";

export function noDisclosure(data, markers) {
  const text = JSON.stringify(data);
  assert.ok(!markers.some((marker) => text.includes(marker)), "Данные другого профиля или закрытой версии");
}

export async function chooseChild({ page, label }) {
  await button(page, "Я / близкие").click();
  const item = button(page, new RegExp(`^Выбрать: ${label}(,|$)`));
  await tabTo(page, item);
  await page.keyboard.press("Enter");
  await expect(page.locator('main [aria-live="polite"]').filter({ hasText: "Получатель:" })).toContainText(label);
}

export async function health(page) {
  const nav = page.getByRole("navigation", { name: "Кабинет пациента" });
  await button(nav, "Моё здоровье").click();
  await expect(page.getByRole("tabpanel", { name: "Курсы" })).toContainText("Выполнено 2 из 5");
}

export function stepBooking(f, terms, step, time) {
  return {
    publicKey: terms.publicKey, startsAt: utc(time), requestId: randomUUID(),
    option: { code: f.code, version: terms.version, step: step.name, stepEtag: step.etag },
  };
}

async function selectCourseDay(grid, f) {
  const day = new Intl.DateTimeFormat("ru-RU", {
    weekday: "short", day: "numeric", month: "long", timeZone: "Europe/Moscow",
  }).format(f.at(12));
  await button(grid.getByRole("group", { name: "День приёма" }), day).click();
}

async function selectTime(f, page, time) {
  const doctors = page.getByRole("region", { name: "Врачи" });
  await doctors.getByRole("button").filter({ hasText: f.doc.staff.fullName }).click();
  const grid = page.getByRole("region", { name: "Расписание врача" });
  const days = grid.getByRole("group", { name: "День приёма" });
  await days.getByRole("button").last().click();
  await expect(grid).toContainText("На этот день свободного времени нет");
  await expect(page.getByRole("link", { name: "+7 800 000-00-00" })).toHaveAttribute("href", "tel:+78000000000");
  await selectCourseDay(grid, f);
  await button(grid, time).click();
  const preview = page.getByRole("region", { name: "Проверьте запись" });
  for (const text of [time, f.child.fullName, "ул. Примерная, 1", f.doc.staff.fullName]) {
    await expect(preview).toContainText(text);
  }
}

export async function profileIsolation(f, care, parent, second) {
  const { page } = parent;
  const markers = [...care.markers, parent.label, care.legacy.name];
  await health(page);
  // Hold a real response at Chromium's network boundary. No body, headers or status are replaced.
  const session = await page.context().newCDPSession(page);
  const path = `/v1/${parent.base}/appointments`;
  await session.send("Fetch.enable", { patterns: [{ urlPattern: `*${path}?*`, requestStage: "Response" }] });
  try {
    const paused = once(session, "Fetch.requestPaused", { signal: AbortSignal.timeout(7500) });
    await page.getByRole("tab", { name: "Исследования" }).click();
    const [response] = await paused;
    assert.equal(response.responseStatusCode, 200);
    assert.equal(new URL(response.request.url).pathname, path);
    await chooseChild(second);
    const delivered = page.waitForResponse((r) => new URL(r.url()).pathname === path);
    await session.send("Fetch.continueRequest", { requestId: response.requestId });
    const late = await (await delivered).json();
    assert.ok(late.items.some((item) => item.summary?.studies?.[0]?.version === 2));
  } finally {
    await session.detach();
  }
  await expect(page.getByText("Вы записаны", { exact: true }).first()).toBeVisible();
  noDisclosure(await page.locator("body").innerText(), markers);
  noDisclosure(await api(second, `${second.base}/appointments`), markers);
  await api(second, `${second.base}/${care.legacy.name}`, undefined, 7);
  await chooseChild(parent);
  await health(page);
  await button(page, /^Выбрать время для шага 3:/).click();
  await selectTime(f, page, "12:00");
  page.once("dialog", (dialog) => dialog.accept());
  await chooseChild(second);
  await expect(button(page, "Подтвердить запись")).toHaveCount(0);
  noDisclosure(await page.locator("body").innerText(), markers);
  await chooseChild(parent);
  await health(page);
  await expect(button(page, /^Выбрать время для шага 3:/)).toBeVisible();
  proof("T035: поздний ответ с результатом и неподтверждённое время не перешли в другой профиль", { profiles: 2 });
}

// Queue real HTTP transactions behind our row lock. pg_blocking_pids includes waiters
// queued behind the first contender; seeing both avoids a merely sequential replay.
async function compete(course, first, second) {
  const pending = [];
  await db.query("BEGIN");
  try {
    await one("SELECT id FROM procedure_course WHERE id=$1 FOR UPDATE", id(course.name));
    for (const send of [first, second]) {
      pending.push(send());
      await expect.poll(async () => {
        const { n } = await one(`WITH RECURSIVE blocked(pid) AS (
          SELECT pg_backend_pid() UNION SELECT l.pid FROM pg_locks l JOIN blocked b
          ON b.pid=ANY(pg_blocking_pids(l.pid)) WHERE NOT l.granted
        ) SELECT count(*)::int - 1 AS n FROM blocked`);
        return n;
      }, { intervals: [10, 20, 40], timeout: 1500 }).toBe(pending.length);
    }
  } finally {
    await db.query("ROLLBACK");
    await Promise.allSettled(pending);
  }
  return Promise.all(pending);
}

async function courseShots(page) {
  const main = page.getByRole("main");
  await appearances(page, async (variant) => {
    await expect(main).toContainText("Выполнено 2 из 5");
    await expect(main).toContainText("Запланировано: 1");
    await expect(main).toContainText("Выбрать время: 2");
    await expect(main.getByRole("link", { name: "+7 800 000-00-00" })).toHaveAttribute("href", "tel:+78000000000");
    await expect(main.locator("input,code,textarea")).toHaveCount(0);
    await shot(main, `extension-course-${variant}`);
  });
}

export async function courseRace(f, terms, care, parent, peer) {
  const { page, base } = parent;
  const { course } = care;
  const path = `${base}/${course.name}`;
  const step = course.steps[2];
  const history = () => rows(`SELECT s.ordinal,s.version,s.status,a.id,a.starts_at,a.ends_at,a.status AS visit,
    p.id AS fact,p.version AS revision,p.performed_at,e.event,e.version AS event_version
    FROM procedure_step s JOIN appointment a ON a.procedure_step_id=s.id
    JOIN service_performance p ON p.appointment_id=a.id JOIN appointment_event e ON e.appointment_id=a.id
    WHERE s.course_id=$1 AND s.ordinal<=2 ORDER BY s.ordinal,e.version,p.version`, id(course.name));
  const before = await history();
  const expected = course.steps.slice(0, 2).flatMap(({ appointment }) =>
    care.moved.has(appointment) ? ["BOOKED", "RESCHEDULED", "STARTED", "COMPLETED"] : ["BOOKED", "STARTED", "COMPLETED"]);
  assert.deepEqual(before.map((r) => r.event), expected);
  assert.equal(new Set(before.map((r) => r.fact)).size, 2);
  const other = await api(peer, `${peer.base}/${course.name}`);
  assert.deepEqual(other.steps[2], step);
  await peer.page.goto("/patient");
  await chooseChild(peer);
  await health(peer.page);
  for (const [actor, time] of [[parent, "12:00"], [peer, "13:00"]]) {
    await button(actor.page, /^Выбрать время для шага 3:/).click();
    await selectTime(f, actor.page, time);
  }
  await f.reserve(2);
  const [visit, conflict] = await compete(course,
    () => submit(page, "Подтвердить запись", `${base}/appointments`),
    () => submit(peer.page, "Подтвердить запись", `${peer.base}/appointments`, 10));
  const winner = parent;
  const hidden = [parent.fullName, parent.authority.name, parent.authority.basisRef];
  noDisclosure(conflict, hidden);
  await expect(peer.page.getByRole("alert")).toContainText("Шаг курса изменился. Новая запись не создана.");
  await expect(button(peer.page, /^Подтвердить/)).toHaveCount(0);
  noDisclosure(await peer.page.locator("body").innerText(), hidden);
  await button(peer.page, "Проверить курс").click();
  await expect(button(peer.page, "Открыть визит шага 3")).toBeVisible();
  noDisclosure(await peer.page.locator("main").innerText(), hidden);
  await expect(page.getByRole("article", { name: "Визит" })).toContainText("12:00");
  const saved = await one("SELECT id,patient_id,representation_id,status FROM appointment WHERE procedure_step_id=$1", id(step.name));
  assert.deepEqual(saved, { id: id(visit.name), patient_id: id(f.child.name), representation_id: id(winner.authority.name), status: "BOOKED" });
  await api(peer, `${peer.base}/${visit.name}:reschedule`, { startsAt: utc(f.at(14)), etag: visit.etag, requestId: randomUUID() }, 7);
  await button(page, "Главная").click();
  await health(page);
  await courseShots(page);
  const open = button(page, "Открыть визит шага 3");
  await tabTo(page, open);
  await page.keyboard.press("Enter");
  await button(page, "Перенести").click();
  const grid = page.getByRole("region", { name: "Расписание врача" });
  await selectCourseDay(grid, f);
  await expect(button(grid, "09:45")).toHaveCount(0);
  await button(grid, "16:00").click();
  await api(f.reg, "appointments", booking(f.sibling.name, terms.afternoon, f.at(16), f.at(16, 45)));
  await submit(page, "Подтвердить перенос", `${base}/${visit.name}:reschedule`, 9);
  await expect(page.getByText(/Исходная запись не изменена/)).toBeVisible();
  await button(page, "К записи").click();
  const original = page.getByRole("article", { name: "Визит" });
  await expect(original).toContainText("12:00");
  await expect(original).toContainText(/2\s*700\s₽/);
  const still = await api(parent, `${base}/${visit.name}`);
  assert.equal(still.etag, visit.etag);
  assert.equal(still.startsAt, visit.startsAt);
  assert.deepEqual(still.service, visit.service);
  assert.deepEqual(still.events.map(({ action }) => action), ["BOOKED"]);
  await button(original, "Перенести").click();
  await selectCourseDay(grid, f);
  await button(grid, "14:00").click();
  const moved = await submit(page, "Подтвердить перенос", `${base}/${visit.name}:reschedule`, 0, page, "POST", true);
  assert.equal(moved.name, visit.name);
  assert.equal(Date.parse(moved.startsAt), f.at(14));
  assert.equal(moved.service.step, step.name);
  assert.deepEqual(await history(), before);
  await health(page);
  await button(page, /^Выбрать время для шага 4:/).click();
  await selectTime(f, page, "15:00");
  await f.reserve();
  const current = await api(parent, path);
  assert.equal(current.steps[2].appointment, visit.name);
  assert.equal(Date.parse(current.steps[2].startsAt), f.at(14));
  assert.notEqual(current.etag, course.etag);
  await stopPreview(f.doc.page, care.enc);
  const [stop, stale] = await compete(current,
    () => request(f.doc, `${course.name}:stop`, { etag: current.etag, reason: "Назначение пересмотрено", requestId: randomUUID() }),
    () => submit(page, "Подтвердить запись", `${base}/appointments`, 10));
  assert.equal(stop.code, 0);
  assert.equal(stale.code, 10);
  await expect(page.getByRole("alert")).toContainText("Шаг курса изменился. Новая запись не создана.");
  await expect(button(page, /^Подтвердить/)).toHaveCount(0);
  const stopped = await api(parent, path);
  assert.equal(stopped.status, "STOPPED");
  assert.deepEqual(stopped.steps.map((s) => s.status), ["COMPLETED", "COMPLETED", "CANCELLED", "CANCELLED", "CANCELLED"]);
  await f.reserve();
  await api(parent, `${base}/appointments`, stepBooking(f, terms, stopped.steps[2], f.at(14)), 9);
  const events = await rows(`SELECT e.event,e.old_starts_at,e.new_starts_at,a.status FROM appointment a
    JOIN appointment_event e ON e.appointment_id=a.id JOIN procedure_step s ON s.id=a.procedure_step_id
    WHERE s.course_id=$1 AND s.ordinal>=3 ORDER BY e.version`, id(course.name));
  assert.deepEqual(events.map((r) => r.event), ["BOOKED", "RESCHEDULED", "CANCELLED"]);
  assert.equal(events[1].old_starts_at.getTime(), Date.parse(visit.startsAt));
  assert.equal(events[1].new_starts_at.getTime(), f.at(14));
  assert.equal(events[2].status, "CANCELLED");
  assert.deepEqual(await history(), before);
  await health(page);
  await expect(page.getByText(/Врач остановил курс/)).toBeVisible();
  await expect(button(page, /^Выбрать время для шага/)).toHaveCount(0);
  proof("T035: одна бронь двух представителей, перенос шага 3 и остановка при подтверждении шага 4", {
    completed: 2, cancelled: 3, events: events.map((e) => e.event), themes: 2, widths: [390, 1440],
  });
}

export async function revokeAndCheck(care, parent, peer) {
  const { page, base } = parent;
  const { legacy, course, markers } = care;
  await page.getByRole("tab", { name: "Исследования" }).click();
  await appearances(page, async () => {
    await expect(page.getByText(/Доступ к профилю прекращён/)).toBeVisible();
    noDisclosure(await page.locator("body").innerText(), markers);
  });
  for (const suffix of [legacy.name, course.name, "appointments", "courses"]) {
    noDisclosure(await api(parent, `${base}/${suffix}`, undefined, 7), markers);
  }
  noDisclosure(await api(parent, `${base}/appointments`, care.replay, 7), markers);
  await button(page, "Вернуться в свой профиль").click();
  await expect(button(page, "Я / близкие")).toBeVisible();
  await page.goto(`/patient/${legacy.name}`);
  await expect(page.getByRole("alert")).toContainText(/Доступ закрыт|Запись недоступна/);
  await expect(page.getByRole("article", { name: "Визит" })).toHaveCount(0);
  noDisclosure(await page.locator("body").innerText(), markers);
  await peer.page.goto("/patient");
  await chooseChild(peer);
  await health(peer.page);
  await button(peer.page, "Исходный визит").click();
  const latest = await api(peer, `${peer.base}/${legacy.name}`);
  const [study] = latest.summary.studies;
  assert.equal(study.version, 2);
  await appearances(peer.page, async () => {
    await expect(peer.page.getByRole("article", { name: "Визит" })).toContainText(study.conclusion);
  });
}
