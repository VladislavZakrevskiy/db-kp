import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  api, assert, button, choose, expect, field, id, local, login, password,
  proof, row, shot, submit, utc,
} from "./harness.mjs";

const profile = { fullName: "Орлова Марина Учебная", birthDate: "1989-04-17", phone: "+79990000042" };
const diagnosis = "Учебный диагноз для кабинета";
const advice = "Повторный осмотр через неделю";
const internal = "Служебная пометка врача";
const studies = ["Анализ крови", "Биохимия"];
const pending = "Непроверенный показатель биохимии";
const first = { text: "Показатель: 12", conclusion: "Первичное заключение" };
const revised = { text: "Показатель: 15", conclusion: "Уточнённое заключение" };
const medical = [diagnosis, advice, ...studies, first.text, first.conclusion, revised.text, revised.conclusion];

function privateCheck(data, forbidden) {
  const text = JSON.stringify(data);
  assert.ok(![internal, pending, ...forbidden].some((value) => text.includes(value)),
    "Ответ или экран содержит закрытые данные");
}

async function signIn(page, credentials) {
  await field(page, "Логин").fill(credentials.login);
  await field(page, "Пароль").fill(credentials.password);
  const session = await submit(page, "Войти", "portal:login");
  assert.ok(!session.recoveryCode);
  await page.getByRole("navigation", { name: "Кабинет пациента" }).waitFor();
  return session.token;
}

async function patient(browser, username) {
  const credentials = { login: username, password: randomUUID() };
  const created = await api(null, "portal:register", credentials);
  // Matching contacts must not grant the second account access to this chart.
  await api(created, "me", { ...profile, etag: created.profile.etag }, 0, "PATCH");
  const page = await browser.newPage({
    baseURL: process.env.BASE_URL, timezoneId: "Europe/Moscow", locale: "ru-RU",
    viewport: { width: 1440, height: 1000 }, colorScheme: "light",
  });
  page.setDefaultTimeout(7500);
  await page.goto("/patient/login");
  return { page, credentials, token: await signIn(page, credentials) };
}

async function publicSchedule(day, doctor, forbidden) {
  const data = await api(null, `public/availability?date=${day}`);
  privateCheck(data, [...forbidden, ...medical, ...Object.values(profile), doctor.login, id(doctor.name)]);
  // Reject private columns even when the value happens to be empty.
  const only = (item, allowed) => assert.ok(Object.keys(item).every((key) => allowed.includes(key)),
    "Лишние поля в публичном расписании");
  only(data, ["asOf", "items"]);
  for (const item of data.items) {
    only(item, ["publicKey", "fullName", "specialty", "startsAt", "shifts"]);
    for (const shift of item.shifts ?? []) only(shift, ["startsAt", "endsAt"]);
  }
  const match = data.items.find((item) => item.fullName === doctor.fullName);
  assert.ok(match?.publicKey);
  return match;
}

async function assignAndLink(reg, owner, chart, booked, day) {
  const p = reg.page;
  await choose(p, "Врач расписания", `${booked.doctorFullName} · ${booked.specialty}`);
  await field(p, "День расписания (МСК)").fill(day);
  const entry = row(p.getByRole("region", { name: "Дневной реестр" }), booked.doctorFullName);
  await expect(entry).toContainText("Нужна сверка карты");
  await button(entry, /^Выбрать запись/).click();
  await field(p, "Документ для поиска").fill(chart.identityRef);
  await button(p, "Найти пациента").click();
  await button(row(p, chart.identityRef), /^Выбрать пациента/).click();
  await button(p, "Назначить карту…").click();
  const dialog = p.getByRole("dialog", { name: "Назначить карту этой записи?" });
  await expect(dialog).toContainText(chart.identityRef);
  await expect(dialog).toContainText(profile.fullName);
  const assigned = await submit(p, "Личность проверена, назначить", `${booked.name}:assignPatient`, 0, dialog);
  assert.equal(assigned.name, booked.name);
  assert.equal(assigned.patient, chart.name);
  await expect(entry).toContainText(profile.fullName);
  await expect(entry).not.toContainText("Нужна сверка карты");
  const verified = await api(owner, `me/${booked.name}`);
  assert.ok(!verified.needsVerification && verified.events.some((e) => e.action === "PATIENT_ASSIGNED" && !e.byMe));

  const page = owner.page;
  await button(page, "Профиль").click();
  await expect(page.getByText("Медкарта не подключена")).toBeVisible();
  await button(page, "Начать подключение").click();
  const ticket = await page.getByRole("main").locator("code").innerText();
  const panel = p.getByRole("region", { name: "Кабинет пациента" });
  await button(panel, "Подключить кабинет…").click();
  await field(p, "Номер сверки из профиля").fill(ticket);
  await button(p, "Личность проверена, выдать код").click();
  const issued = p.getByRole("dialog", { name: "Одноразовый код подключения" });
  await expect(issued).toContainText(owner.credentials.login);
  await button(issued, "Логин сверен, показать код").click();
  const code = await issued.getByRole("status").locator("strong").innerText();
  await field(page, "Одноразовый код из регистратуры").fill(code);
  await submit(page, "Подключить карту", "me:confirmLink");
  await expect(page.getByText("Медкарта подключена")).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(issued).toBeHidden();
  await expect(panel).toContainText(`Карта подключена · ${owner.credentials.login}`);
  return assigned;
}

async function startToday(reg, doctor, assigned) {
  // The public grid needs a full half-hour before midnight. Move the same
  // verified booking via the registrar, whose shift may cross midnight.
  const midnight = Date.parse(`${local(Date.now()).slice(0, 10)}T00:00:00+03:00`) + 86400000;
  const left = midnight - Date.now();
  if (left < 180000) await delay(left + 1000);
  const start = Math.ceil(Date.now() / 60000) * 60000 + 60000;
  const resource = { doctor: doctor.staff.name, startsAt: utc(start), endsAt: utc(start + 1800000) };
  const shift = await api(reg, "schedules", { resource });
  const moved = await api(reg, `${assigned.name}:reschedule`, {
    ...resource, schedule: shift.name, requestId: randomUUID(), etag: assigned.etag,
  });
  const enc = await api(doctor, `${assigned.name}:start`, { etag: moved.etag });
  assert.equal(enc.appointment, assigned.name);
  return enc;
}

async function publishSummary(doctor, encounter) {
  const p = doctor.page;
  await field(p, "День приёма (МСК)").fill(local(encounter.openedAt).slice(0, 10));
  await button(p, "Обновить рабочее место").first().click();
  await button(p, "Продолжить приём").click();
  const work = p.getByRole("region", { name: "Ведение приёма" });
  await button(work, "Завершить приём").click();
  const dialog = p.getByRole("dialog", { name: "Завершить приём?" });
  for (const label of [diagnosis, advice, ...studies]) await expect(dialog).toContainText(label);
  await dialog.getByRole("checkbox", { name: /Выдать пациенту сводку/ }).check();
  await submit(p, "Завершить приём", `${encounter.name}:complete`, 0, dialog);
  await expect(work).toContainText("Приём закрыт");
}

export async function publishReview(page, version, result) {
  const results = page.getByRole("region", { name: "Результаты исследования" });
  await button(results, `Открыть версию ${version}`).click();
  const group = results.getByRole("group", { name: `Рассмотрение результата · версия ${version}` });
  await button(group, "Рассмотреть результат").click();
  const dialog = page.getByRole("dialog", { name: `Заключение · версия ${version}` });
  await field(dialog, "Заключение врача").fill(result.conclusion);
  await expect(dialog).toContainText(result.text);
  await dialog.getByRole("checkbox", { name: /Выдать пациенту заключение/ }).check();
  await submit(page, "Рассмотреть результат", "reviews", 0, dialog);
  await expect(dialog).toBeHidden();
}

async function correctResult(page, original) {
  const panel = page.getByRole("region", { name: "Результаты исследования" });
  await field(panel, "Время исследования (МСК)").fill(local(original.performedAt));
  await field(panel, "Источник результата").fill(original.source);
  await field(panel, "Содержание результата").fill(revised.text);
  await field(panel, "Причина исправления результата").fill(internal);
  const next = await submit(page, "Сохранить результат", "results", 0, panel);
  assert.equal(next.referral, original.referral);
  assert.equal(next.version, 2);
}

async function openVisit(page, name, status, forbidden) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === `/v1/me/${name}`),
    page.goto(`/patient/${name}`),
  ]);
  assert.match(response.headers()["cache-control"] ?? "", /no-store/);
  const data = await response.json();
  privateCheck(data, forbidden);
  if (status) {
    assert.equal(data.status, status);
    assert.equal(data.name, name);
    const visit = page.getByRole("article", { name: "Визит" });
    const labels = { BOOKED: "Вы записаны", IN_PROGRESS: "Врач начал приём", COMPLETED: "Приём завершён" };
    await expect(visit).toContainText(labels[status]);
  } else {
    assert.ok([403, 404].includes(response.status()));
    await expect(page.getByRole("alert")).toContainText("Запись недоступна");
    await expect(page.getByRole("article", { name: "Визит" })).toHaveCount(0);
  }
  privateCheck(await page.locator("body").innerText(), forbidden);
  return data;
}

async function cabinetShots(page) {
  for (const theme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: theme });
    await page.locator(`body.g-root_theme_${theme}`).waitFor();
    for (const [width, height] of [[1440, 1000], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await expect(page.getByText(revised.conclusion, { exact: false })).toBeVisible();
      await expect(page.locator("input, code, textarea")).toHaveCount(0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shot(page.locator("body"), `portal-cabinet-${theme}-${width}`);
    }
  }
}

async function revoke(reg, owner, chart, name) {
  const panel = reg.page.getByRole("region", { name: "Кабинет пациента" });
  await button(panel, "Отозвать связь…").click();
  const dialog = reg.page.getByRole("dialog", { name: "Отозвать связь" });
  await field(dialog, "Причина").fill(internal);
  await submit(reg.page, "Отозвать связь", `${chart.name}:revokeLink`, 0, dialog);
  await expect(panel).toContainText("Карта не подключена");
  await api(owner, `me/${name}`, undefined, 16);
  const { page } = owner;
  await button(page, "Мои записи").click();
  await page.waitForURL("/patient/login");
  privateCheck(await page.locator("body").innerText(), medical);
  const fresh = { token: await signIn(page, owner.credentials) };
  await openVisit(page, name, null, medical);
  const list = await api(fresh, "me/appointments");
  privateCheck(list, [...medical, name]);
  assert.equal((await api(reg, name)).status, "COMPLETED");
}

export async function portalCare(admin) {
  const key = randomUUID().slice(0, 8);
  const browser = admin.page.context().browser();
  const staff = await api(admin, "staff", {
    resource: { login: `care-doc-${key}`, fullName: `Врач Сверки ${key}`, role: "doctor", specialty: "Терапия" }, password,
  });
  const [reg, doctor, owner, other] = await Promise.all([
    login("registrar"), login(staff.login), patient(browser, `care-${key}`), patient(browser, `twin-${key}`),
  ]);
  const { patient: chart } = await api(reg, "patients", {
    resource: { ...profile, identityRef: `CARE-${key}` }, requestId: randomUUID(), confirmDistinct: true,
  });
  const day = local(Date.now() + 86400000).slice(0, 10);
  const start = Date.parse(`${day}T12:00:00+03:00`);
  await api(reg, "schedules", {
    resource: { doctor: staff.name, startsAt: utc(start), endsAt: utc(start + 3600000) },
  });
  const catalog = await publicSchedule(day, staff, [chart.identityRef]);
  const booked = await api(owner, "me/appointments", {
    publicKey: catalog.publicKey, startsAt: catalog.startsAt[0], requestId: randomUUID(),
  });
  const { name } = booked;
  const { page } = owner;
  const hidden = [chart.identityRef, id(chart.name), id(staff.name), profile.phone, profile.birthDate];
  await publicSchedule(day, staff, [...hidden, id(name)]);
  await openVisit(page, name, "BOOKED", hidden);
  const assigned = await assignAndLink(reg, owner, chart, booked, day);
  const linked = await api(owner, "me/appointments");
  assert.deepEqual(linked.items.map((visit) => visit.name), [name]);
  proof("T013: очная сверка и отдельное подключение без дубля", { linked: true });

  const enc = await startToday(reg, doctor, assigned);
  await api(doctor, "records", {
    resource: { encounter: enc.name, history: internal, diagnosis, recommendations: advice }, etag: "0",
  });
  const refs = await Promise.all(studies.map((study) => api(doctor, "referrals", {
    resource: { encounter: enc.name, study },
  })));
  privateCheck(await api(owner, "me/appointments"), [...hidden, ...medical]);
  const draft = await openVisit(page, name, "IN_PROGRESS", [...hidden, ...medical]);
  assert.ok(!draft.summary);
  await publishSummary(doctor, enc);
  const study = (index) => page.getByRole("listitem").filter({ hasText: studies[index] });
  const completed = async (...extra) => {
    const visit = await openVisit(page, name, "COMPLETED", [...hidden, ...extra]);
    await expect(page.getByRole("article")).toContainText(diagnosis);
    await expect(page.getByRole("article")).toContainText(advice);
    assert.equal(visit.summary.studies.length, 2);
    return visit.summary.studies.find((item) => item.study === studies[0]);
  };
  await completed();
  for (const i of [0, 1]) await expect(study(i)).toContainText("Ожидаем результат");
  const result = (index, resultText) => api(doctor, "results", {
    resource: { referral: refs[index].name, performedAt: enc.openedAt, source: "Учебный бланк", resultText },
    etag: "0",
  });
  const original = await result(0, first.text);
  await result(1, pending);
  await completed(first.text);
  await expect(study(0)).toContainText("У врача на проверке");
  const work = doctor.page.getByRole("region", { name: "Ведение приёма" });
  await work.getByRole("tab", { name: "Результаты", exact: true }).click();
  await button(work.getByRole("listitem").filter({ hasText: studies[0] }), "Открыть результаты").click();
  await publishReview(doctor.page, 1, first);
  const available = await completed();
  assert.equal(available.version, 1);
  await expect(study(0)).toContainText(first.conclusion);
  await expect(study(0)).toContainText(first.text);
  await expect(study(1)).toContainText("У врача на проверке");
  await correctResult(doctor.page, original);
  const correction = await completed(first.text, first.conclusion, revised.text);
  privateCheck(await api(owner, "me/appointments"), [...hidden, first.text, first.conclusion, revised.text]);
  assert.equal(correction.status, "CORRECTION");
  await expect(study(0)).toContainText("Исправление на проверке");
  await publishReview(doctor.page, 2, revised);
  const final = await completed(first.text, first.conclusion);
  assert.equal(final.version, 2);
  await expect(study(0)).toContainText("Заключение доступно");
  await expect(study(0)).toContainText(revised.text);
  await expect(study(0)).toContainText(revised.conclusion);
  await expect(study(1)).toContainText("У врача на проверке");
  await cabinetShots(page);
  proof("T013: сводка, два направления и повторная выдача без открытия приёма", { version: final.version, themes: 2, widths: 2 });

  await openVisit(other.page, name, null, medical);
  privateCheck(await api(other, "me/appointments"), [...medical, name]);
  await publicSchedule(local(enc.openedAt).slice(0, 10), staff, [...hidden, id(name), id(enc.name)]);
  await revoke(reg, owner, chart, name);
  proof("T013: тёзка и отозванный кабинет не видят выдачу даже по прямой ссылке", { status: "COMPLETED" });
}
