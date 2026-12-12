import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  api, assert, button, expect, field, id, local, one, password, proof, rows, submit, utc,
} from "./harness.mjs";

// Standalone historical fixture: no additional staff sessions, no clock changes.
async function history(admin, login, key) {
  const fullName = `Врач Архивный ${key}`;
  const day = local(Date.now() + 2 * 86400000).slice(0, 10);
  const start = Date.parse(`${day}T10:00:00+03:00`);
  const twins = [];
  for (const n of [1, 2]) {
    const staff = await api(admin, "staff", {
      resource: { login: `archive-${key}-${n}`, fullName, role: "doctor", specialty: "Терапия" }, password,
    });
    const doctor = id(staff.name);
    const { public_key: publicKey } = await one("SELECT public_key FROM staff WHERE id=$1", doctor);
    await rows("INSERT INTO schedule(doctor_id,starts_at,ends_at) VALUES($1,$2,$3)",
      doctor, utc(start), utc(start + 7200000));
    twins.push({ doctor, publicKey });
  }
  const catalog = await api(null, `public/availability?date=${day}`);
  const matches = catalog.items.filter((item) => item.fullName === fullName);
  assert.equal(matches.length, 2);
  assert.deepEqual(matches.map((item) => item.publicKey).sort(), twins.map((item) => item.publicKey).sort());
  for (const { doctor } of twins) assert.ok(!JSON.stringify(matches).includes(doctor));
  const { doctor, publicKey } = twins.find((item) => item.publicKey === matches[1].publicKey);
  const { id: registrar } = await one("SELECT id FROM staff WHERE login='registrar'");
  const { id: patient } = await one(`INSERT INTO patient(full_name,birth_date,phone)
    SELECT full_name,birth_date,phone FROM portal_account WHERE login=$1 RETURNING id`, login);
  await one(`INSERT INTO patient_account_link(account_id,patient_id,verified_by)
    SELECT id,$2,$3 FROM portal_account WHERE login=$1 RETURNING id`, login, patient, registrar);
  const past = start - 4 * 86400000;
  const { id: schedule } = await one(`INSERT INTO schedule(doctor_id,starts_at,ends_at)
    VALUES($1,$2,$3) RETURNING id`, doctor, utc(past), utc(past + 3600000));
  const previous = (time, status) => one(`INSERT INTO appointment(patient_id,doctor_id,schedule_id,
    starts_at,ends_at,status,created_by,request_id,request_hash)
    VALUES($1,$2,$3,$4,$5,$6,$7,gen_random_uuid(),'archive-fixture') RETURNING id`,
  patient, doctor, schedule, utc(time), utc(time + 1800000), status, registrar);
  const archive = await previous(past, "COMPLETED");
  const missed = await previous(past + 1800000, "BOOKED");
  const { id: encounter } = await one(`INSERT INTO encounter(appointment_id,responsible_doctor_id,opened_at,closed_at)
    VALUES($1,$2,$3,$4) RETURNING id`, archive.id, doctor, utc(past), utc(past + 1800000));
  const { id: record } = await one(`INSERT INTO record_version(encounter_id,author_id,version,diagnosis,history)
    VALUES($1,$2,1,'Архивная сводка','Скрытый анамнез') RETURNING id`, encounter, doctor);
  const { id: referral } = await one(`INSERT INTO referral(encounter_id,author_id,responsible_doctor_id,study)
    VALUES($1,$2,$2,'Архивное исследование') RETURNING id`, encounter, doctor);
  await rows(`INSERT INTO patient_publication(patient_id,doctor_id,record_id,referral_id,order_version)
    VALUES($1,$2,$3,NULL,NULL),($1,$2,NULL,$4,1)`, patient, doctor, record, referral);
  const { id: result } = await one(`INSERT INTO result_version(referral_id,author_id,version,performed_at,source,result_text)
    VALUES($1,$2,1,now(),'Стенд','Архивный показатель') RETURNING id`, referral, doctor);
  const publish = (version, conclusion) => one(`WITH review AS (
    INSERT INTO result_review(result_id,version,doctor_id,conclusion,correction_reason)
    VALUES($1,$2,$3,$4,$5) RETURNING result_id,version)
    INSERT INTO patient_publication(patient_id,doctor_id,result_id,review_version)
    SELECT $6,$3,result_id,version FROM review RETURNING published_at`,
  result, version, doctor, conclusion, version === 1 ? null : "Уточнение", patient);
  return { fullName, publicKey, start, publish, archive: `appointments/${archive.id}`, missed: `appointments/${missed.id}` };
}

// Hold a real response until the loading state has been observed. Never replace its body.
async function loading(page, path, label, open) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route(path, async (route) => {
    await gate;
    await route.continue();
  }, { times: 1 });
  try {
    await Promise.all([page.waitForRequest(path), open()]);
    await expect(page.getByRole("status", { name: label })).toBeVisible();
    await expect(page.getByRole("article", { name: "Визит" })).toHaveCount(0);
  } finally {
    release();
  }
}

async function measure(page, samples, action, rendered) {
  const since = performance.now();
  const value = await action();
  await rendered(value);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  samples.push(Math.ceil(performance.now() - since));
  return value;
}

async function run(page, admin) {
  const key = randomUUID().slice(0, 8);
  const login = `archive-${key}`;
  const secret = randomUUID();
  await page.goto("/patient/register");
  await field(page, "Логин").fill(login);
  await field(page, "Новый пароль (от 12 символов)").fill(secret);
  await field(page, "Повторите пароль").fill(secret);
  const owner = await submit(page, "Создать аккаунт", "portal:register");
  await button(page, "Код сохранён, продолжить").click();
  await expect(page.getByText("Предстоящих записей нет")).toBeVisible();
  await api(owner, "me", { fullName: "Пациент Архивный", birthDate: "1988-08-08",
    phone: "+79990000042", etag: owner.profile.etag }, 0, "PATCH");
  const f = await history(admin, login, key);
  const visit = page.getByRole("article", { name: "Визит" });
  const nav = page.getByRole("navigation", { name: "Кабинет пациента" });
  const grid = page.getByRole("region", { name: "Расписание врача" });
  const heading = `${f.fullName} · код ${f.publicKey}`;
  const archive = await api(owner, `me/${f.archive}`);
  assert.equal(archive.summary.studies[0].status, "REVIEW");
  assert.doesNotMatch(JSON.stringify(archive), /Скрытый анамнез|Архивный показатель/);
  const missed = await api(owner, `me/${f.missed}`);
  assert.equal(missed.status, "BOOKED");
  assert.ok(!missed.summary && Date.parse(missed.endsAt) < Date.now());
  await loading(page, "**/v1/me/appointments?*", "Загружаем записи", () => page.goto("/patient/appointments"));
  await button(page, "Прошедшие · 2").click();
  await expect(visit).toContainText("Начало приёма не отмечено");
  await expect(visit).toContainText("Уточните в регистратуре, что с вашей записью");
  await expect(button(visit, /Перенести|Отменить запись/)).toHaveCount(0);
  await loading(page, `**/v1/me/${f.archive}`, "Загружаем визит", () => button(page, /Приём завершён/).click());
  await expect(visit).toContainText("У врача на проверке");
  await expect(visit).not.toContainText("Архивный показатель");

  const confirmations = [], openings = [];
  await delay(3000);
  let future;
  for (const [i, time] of ["10:00", "10:30", "11:00"].entries()) {
    // Eight availability reads per catalog (4/s); one confirmation per 3 s.
    if (i) await delay(3000);
    const open = () => button(nav, "Записаться").click();
    if (!i) await loading(page, "**/v1/public/availability?*", "Загружаем расписание", open);
    else await open();
    const doctors = page.getByRole("region", { name: "Врачи" });
    await field(page, "Поиск врача").fill(f.fullName);
    await expect(doctors.getByRole("button")).toHaveCount(2);
    await doctors.getByRole("button").filter({ hasText: heading }).click();
    if (!i) {
      const days = grid.getByRole("group", { name: "День приёма" }).getByRole("button");
      const selected = grid.getByRole("group", { name: "День приёма" }).getByRole("button", { pressed: true });
      const original = await selected.innerText();
      await days.first().click();
      await expect(grid).toContainText("На этот день свободного времени нет");
      await expect(grid.getByRole("heading", { name: heading })).toBeVisible();
      await days.filter({ hasText: original }).click();
    }
    await button(grid, time).click();
    await expect(button(page, "Подтвердить запись")).toBeEnabled();
    future = await measure(page, confirmations, () => submit(page, "Подтвердить запись", "me/appointments"), async (item) => {
      await page.waitForURL(`/patient/${item.name}`);
      await expect(visit).toContainText("Вы записаны");
      await expect(visit).toContainText(time);
    });
    assert.equal(future.publicKey, f.publicKey);
    assert.equal(Date.parse(future.startsAt), f.start + i * 1800000);
    if (i < 2) await api(owner, `me/${future.name}:cancel`, {
      requestId: randomUUID(), etag: future.etag, reason: "Изменение планов",
    });
  }
  await button(nav, "Мои записи").click();
  await expect(button(page, "Предстоящие · 1")).toHaveAttribute("aria-pressed", "true");
  await expect(visit).toContainText("11:00");
  await button(page, "Отменённые · 2").click();
  await expect(visit).toContainText("Запись отменена");
  await expect(button(page, "Прошедшие · 2")).toBeVisible();
  for (let i = 0; i < 5; i++) {
    await button(nav, "Главная").click();
    await expect(button(page, "Открыть запись")).toBeVisible();
    await measure(page, openings, () => button(page, "Открыть запись").click(), async () => {
      await page.waitForURL(`/patient/${future.name}`);
      await expect(visit).toContainText("Вы записаны");
      await expect(visit).toContainText("11:00");
    });
  }
  const p95 = (values) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
  for (const values of [confirmations, openings]) assert.ok(p95(values) <= 2000, `p95: ${p95(values)} ms`);
  proof("T013: один пациент, пять визитов при открытии, до отрисовки (мс)", {
    confirmations, openings, confirmP95: p95(confirmations), openP95: p95(openings),
  });

  await button(nav, "Главная").click();
  const changes = page.getByRole("list").filter({ hasText: "Открыть материалы визита" });
  const latest = changes.getByRole("button").first();
  await expect(latest).toContainText("Вы записаны");
  const since = performance.now();
  await f.publish(1, "Выдано из архива");
  await expect(latest).toContainText("Открыть материалы визита", { timeout: 60000 });
  const refreshMs = Math.ceil(performance.now() - since);
  assert.ok(refreshMs <= 60000);
  await expect(button(page, "Открыть запись")).toBeVisible();
  await latest.click();
  await page.waitForURL(`/patient/${f.archive}`);
  await expect(visit).toContainText("Выдано из архива");
  await f.publish(2, "Уточнено в архиве");
  const resumed = performance.now();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(visit).toContainText("Уточнено в архиве", { timeout: 2000 });
  const focusMs = Math.ceil(performance.now() - resumed);
  await expect(visit).not.toContainText("Выдано из архива");
  const updated = await api(owner, `me/${f.archive}`);
  assert.equal(updated.etag, archive.etag);
  assert.equal(updated.summary.studies[0].conclusion, "Уточнено в архиве");
  assert.ok(!updated.summary.recommendations);
  await button(visit, "Записаться повторно").click();
  await expect(grid.getByRole("heading", { name: heading })).toBeVisible();
  await button(grid, "11:30").click();
  await expect(button(page, "Подтвердить запись")).toBeEnabled();
  const list = await api(owner, "me/appointments");
  assert.equal(list.items.length, 5);
  assert.deepEqual(list.items.filter((a) => a.status === "BOOKED").map((a) => a.name), [f.missed, future.name]);
  assert.deepEqual(await api(owner, `me/${f.archive}`), updated);
  proof("T013: тёзки, загрузка, прошедшая бронь без факта и выдача из архива без новой брони", { refreshMs, focusMs });
}

export async function portalAcceptance(admin) {
  // Allow the previous scenario's portal burst to drain before registration.
  await delay(3000);
  const page = await admin.page.context().browser().newPage({
    baseURL: process.env.BASE_URL, timezoneId: "Europe/Moscow", locale: "ru-RU",
    viewport: { width: 1440, height: 1000 },
  });
  page.setDefaultTimeout(7500);
  try {
    await run(page, admin);
  } finally {
    await page.close();
  }
}
