import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  api, assert, booking, button, expect, field, id, local, one, proof, rows, submit, utc,
} from "./harness.mjs";
import { chooseChild, health, noDisclosure, stepBooking } from "./extension-family.mjs";
import { publishReview } from "./portal-care.mjs";
import { appearances } from "./extension-screens.mjs";

async function openEncounter(doc, visit) {
  const enc = await api(doc, `${visit.name}:start`, { etag: visit.etag });
  assert.equal(enc.appointment, visit.name);
  await api(doc, "records", {
    resource: { encounter: enc.name, history: "Внутренняя запись врача", diagnosis: "Учебное наблюдение" }, etag: "0",
  });
  return enc;
}

async function clinicalFact(doc, visit, step) {
  const enc = await openEncounter(doc, visit);
  const { page } = doc;
  await page.goto(`/doctor/${enc.name}`);
  const work = page.getByRole("region", { name: "Ведение приёма" });
  await work.getByRole("tab", { name: "Услуга и курсы" }).click();
  const service = work.getByRole("region", { name: "Выполнение услуги" });
  await expect(service).toContainText(`шаг ${step.ordinal}`);
  await button(service, "Подтвердить выполнение").click();
  const dialog = page.getByRole("dialog", { name: "Подтвердить выполнение услуги?" });
  await field(dialog, "Фактическое время (МСК)").fill(local(Date.now() - (3 - step.ordinal) * 60000));
  const [sent, fact] = await Promise.all([
    page.waitForRequest((r) => new URL(r.url()).pathname === "/v1/performances" && r.method() === "POST"),
    submit(page, "Записать выполнение", "performances", 0, dialog, "POST", true),
  ]);
  assert.equal(fact.step, step.name);
  await expect(service).toContainText("Выполнено:");
  const command = sent.postDataJSON();
  assert.equal((await api(doc, "performances", command)).name, fact.name);
  await api(doc, "performances", { ...command, requestId: randomUUID() }, 9);
  await api(doc, `${enc.name}:complete`, { etag: enc.etag });
}

// Like extensionClinic.due: move only the isolated booking, not the clock.
async function clinicalShift(f) {
  const duration = 105 * 60000;
  const soon = Math.ceil(Date.now() / 60000) * 60000 + 4 * 60000;
  const late = soon + duration > f.at(0);
  const start = late ? f.at(6) : soon;
  const shift = await f.shift(start, start + duration);
  const todayStart = f.midnight + 6 * 3600000;
  const today = late && await f.shift(todayStart, todayStart + duration);
  const moved = new Set();
  async function due(visit) {
    if (!today) return visit;
    // Do not move back across midnight between the fixture update and :start.
    const left = f.at(0) - Date.now();
    if (left <= 5000) {
      if (left > 0) await delay(left + 100);
      return visit;
    }
    const target = todayStart + (Date.parse(visit.startsAt) - start);
    const saved = await one(`WITH moved AS (
      UPDATE appointment SET schedule_id=$2, starts_at=$3, ends_at=$3::timestamptz+(ends_at-starts_at),
        version=version+1
      WHERE id=$1 AND schedule_id=$4 AND patient_id=$5 AND status='BOOKED' AND version=$6
      RETURNING procedure_step_id,version
    ), changed AS (
      UPDATE procedure_step s SET version=s.version+1 FROM moved m
      WHERE s.id=m.procedure_step_id RETURNING s.course_id
    ), advanced AS (
      UPDATE procedure_course c SET version=c.version+1 FROM changed WHERE c.id=changed.course_id
    ) SELECT version::text AS etag FROM moved`,
    id(visit.name), id(today.name), utc(target), id(shift.name), id(f.child.name), visit.etag);
    const current = await api(f.reg, visit.name);
    assert.equal(current.etag, saved.etag);
    assert.equal(Date.parse(current.startsAt), target);
    assert.equal(Date.parse(current.endsAt) - target, Date.parse(visit.endsAt) - Date.parse(visit.startsAt));
    moved.add(visit.name);
    return current;
  }
  return { start, shift, due, moved };
}

export async function clinicalCourse(f, terms, parent) {
  const { doc, reg, child, code, midnight } = f;
  const { start, shift, due, moved } = await clinicalShift(f);
  const legacy = await due(await api(reg, "appointments", booking(child.name, shift, start, start + 15 * 60000)));
  const enc = await openEncounter(doc, legacy);
  const study = "Учебный анализ для курса";
  const referral = await api(doc, "referrals", { resource: { encounter: enc.name, study } });
  const draft = await api(doc, "courses", {
    encounter: enc.name, code, preparation: "Принести учебный дневник",
    windows: Array.from({ length: 5 }, () => ({ startsAt: utc(midnight), endsAt: utc(f.at(48)) })),
    requestId: randomUUID(),
  });
  assert.equal(draft.status, "DRAFT");
  assert.equal((await api(parent, `${parent.base}/courses`)).items?.length ?? 0, 0);
  const { page } = doc;
  await page.goto(`/doctor/${enc.name}`);
  const work = page.getByRole("region", { name: "Ведение приёма" });
  await button(work, "Завершить приём").click();
  const dialog = page.getByRole("dialog", { name: "Завершить приём?" });
  await expect(dialog).toContainText(study);
  await expect(dialog).toContainText(f.pageName);
  await dialog.getByRole("checkbox", { name: /Выдать пациенту сводку.*курсы/ }).check();
  await submit(page, "Завершить приём", `${enc.name}:complete`, 0, dialog);
  await expect(work).toContainText("Приём закрыт");
  const coursePath = `${parent.base}/${draft.name}`;
  let course = await api(parent, coursePath);
  assert.equal(course.status, "ACTIVE");
  assert.equal(course.steps.length, 5);
  assert.equal(course.appointment, legacy.name);
  let replay;
  for (let i = 0; i < 2; i++) {
    const step = course.steps[i];
    await f.reserve();
    const time = start + (15 + (step.ordinal - 1) * 45) * 60000;
    const command = stepBooking(f, terms, step, time);
    const visit = await api(parent, `${parent.base}/appointments`, command);
    assert.equal(visit.service.step, step.name);
    assert.ok(!visit.performedAt);
    replay ??= command;
    await clinicalFact(doc, await due(visit), step);
    const completed = await api(parent, `${parent.base}/${visit.name}`);
    assert.equal(completed.status, "COMPLETED");
    assert.ok(completed.performedAt);
    course = await api(parent, coursePath);
    assert.equal(course.steps[i].appointment, visit.name);
    assert.notEqual(course.steps[i].etag, step.etag);
    assert.equal(Date.parse(course.steps[i].performedAt), Date.parse(completed.performedAt));
  }
  assert.deepEqual(course.steps.map((s) => s.status), ["COMPLETED", "COMPLETED", "AVAILABLE", "AVAILABLE", "AVAILABLE"]);
  const snapshot = await one(`SELECT a.status,a.service_id,a.price_kopecks,e.closed_at IS NOT NULL AS closed
    FROM appointment a JOIN encounter e ON e.appointment_id=a.id WHERE a.id=$1`, id(legacy.name));
  assert.deepEqual(snapshot, { status: "COMPLETED", service_id: null, price_kopecks: null, closed: true });
  proof("T035: выдача курса, два подтверждения врачом и защита от повторного выполнения", { completed: 2, total: 5 });
  return { legacy, enc, study, referral, course, moved, replay, markers: [study, draft.preparation, "Учебное наблюдение"] };
}

export async function checkResults({ doc }, care, parent, limited) {
  const { legacy, enc, referral, study, course, markers } = care;
  const first = { text: "Учебная проба 31", conclusion: "Первичная оценка пробы" };
  const next = { text: "Учебная проба 42", conclusion: "Повторная оценка пробы" };
  markers.push(first.text, first.conclusion, next.text, next.conclusion);
  const read = async (status, label, hidden, visible) => {
    const data = await api(parent, `${parent.base}/${legacy.name}`);
    assert.ok(!data.service);
    const [item] = data.summary.studies;
    assert.equal(item.status, status);
    noDisclosure(data, hidden);
    noDisclosure(await api(parent, `${parent.base}/appointments`), hidden);
    const { page } = parent;
    await health(page);
    await page.getByRole("tab", { name: "Исследования" }).click();
    await button(page, new RegExp(`^Открыть визит .*: ${study}$`)).click();
    const article = page.getByRole("article", { name: "Визит" });
    await expect(article).toContainText(label);
    await expect(article).not.toContainText("₽");
    noDisclosure(await article.innerText(), hidden);
    if (visible) {
      assert.equal(item.resultText, visible.text);
      assert.equal(item.conclusion, visible.conclusion);
      await expect(article).toContainText(visible.text);
      await expect(article).toContainText(visible.conclusion);
    }
    return item.version;
  };
  await chooseChild(parent);
  const original = await api(doc, "results", {
    resource: { referral: referral.name, performedAt: enc.openedAt, source: "Учебный бланк", resultText: first.text }, etag: "0",
  });
  await read("REVIEW", "У врача на проверке", [first.text, first.conclusion]);
  const { page } = doc;
  await page.goto(`/doctor/${enc.name}`);
  const work = page.getByRole("region", { name: "Ведение приёма" });
  await work.getByRole("tab", { name: "Результаты", exact: true }).click();
  await button(work.getByRole("listitem").filter({ hasText: study }), "Открыть результаты").click();
  await publishReview(page, 1, first);
  assert.equal(await read("AVAILABLE", "Заключение доступно", [next.text], first), 1);
  const panel = page.getByRole("region", { name: "Результаты исследования" });
  await field(panel, "Время исследования (МСК)").fill(local(original.performedAt));
  await field(panel, "Источник результата").fill(original.source);
  await field(panel, "Содержание результата").fill(next.text);
  await field(panel, "Причина исправления результата").fill("Уточнение учебной пробы");
  const corrected = await submit(page, "Сохранить результат", "results", 0, panel);
  assert.equal(corrected.version, 2);
  await read("CORRECTION", "Исправление на проверке", [first.text, first.conclusion, next.text, next.conclusion]);
  await publishReview(page, 2, next);
  assert.equal(await read("AVAILABLE", "Заключение доступно", [first.text, first.conclusion], next), 2);
  const versions = await rows(`SELECT r.version FROM result_version r JOIN result_review v ON v.result_id=r.id
    WHERE r.referral_id=$1 ORDER BY r.version`, id(referral.name));
  assert.deepEqual(versions.map((r) => r.version), [1, 2]);
  await chooseChild(limited);
  await button(limited.page, "Мои записи").click();
  await button(limited.page, /^Прошедшие · 3$/).click();
  await expect(limited.page.getByRole("article", { name: "Визит" })).toContainText("Приём завершён");
  await appearances(limited.page, async () => {
    await expect(button(limited.page, "Моё здоровье")).toHaveCount(0);
    noDisclosure(await limited.page.locator("body").innerText(), markers);
  });
  const list = await api(limited, `${limited.base}/appointments`);
  assert.equal(list.items.length, 3);
  noDisclosure(list, markers);
  for (const visit of list.items) {
    const direct = await api(limited, `${limited.base}/${visit.name}`);
    for (const item of [visit, direct]) {
      assert.ok(!item.summary && !item.performedAt && !item.service?.step && !item.service?.course);
      noDisclosure(item, markers);
    }
  }
  await api(limited, `${limited.base}/${course.name}`, undefined, 7);
  proof("T035: ручной результат без цены, повторная выдача только после проверки, BOOK без материалов", { reviewedVersions: 2 });
}
