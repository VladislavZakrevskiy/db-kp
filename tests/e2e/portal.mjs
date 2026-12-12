import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { portalCare } from "./portal-care.mjs";
import {
  api, assert, button, choose, expect, field, local, login, password,
  proof, request, row, submit, utc,
} from "./harness.mjs";

const fullName = "Пациент Портальный Тестовый";
const phone = "+79990000001";
const birthDate = "1990-01-19";
const reason = "Изменились планы пациента";

// Never include the offending payload (credentials or contacts) in evidence.
function excludes(data, values) {
  const text = JSON.stringify(data);
  assert.ok(!values.some((value) => text.includes(value)), "Раскрыты закрытые данные");
}

async function register(browser, username) {
  const page = await browser.newPage({
    baseURL: process.env.BASE_URL,
    timezoneId: "Europe/Moscow",
    locale: "ru-RU",
  });
  page.setDefaultTimeout(7500);
  const secret = randomUUID();
  await page.goto("/patient/register");
  await field(page, "Логин").fill(username);
  await field(page, "Новый пароль (от 12 символов)").fill(secret);
  await field(page, "Повторите пароль").fill(secret);
  const session = await submit(page, "Создать аккаунт", "portal:register");
  assert.ok(session.token && session.recoveryCode && !session.staff);
  assert.equal(session.profile.login, username);
  await page.getByRole("heading", { name: "Сохраните код восстановления" }).waitFor();
  await button(page, "Код сохранён, продолжить").click();
  await page.getByText("Предстоящих записей нет", { exact: true }).waitFor();
  excludes(await page.locator("body").innerText(), [session.recoveryCode]);
  excludes(decodeURIComponent(page.url()), [secret, session.recoveryCode, session.token]);
  return { page, token: session.token, username, secret };
}

async function profile({ page }) {
  await button(page, "Профиль").click();
  await field(page, "Фамилия, имя и отчество (если есть)").fill(fullName);
  await field(page, "Телефон").fill(phone);
  await field(page, "Дата рождения").fill(birthDate);
  await submit(page, "Сохранить данные", "me", 0, page, "PATCH");
  await page.reload();
  await expect(field(page, "Телефон")).toHaveValue(phone);
  await expect(field(page, "Дата рождения")).toHaveValue(birthDate);
  await expect(field(page, "Фамилия, имя и отчество (если есть)")).toHaveValue(fullName);
  await expect(page.getByText("Медкарта не подключена")).toBeVisible();
}

async function staffViews(reg, doctor, booked, day) {
  const { staff } = doctor;
  await choose(reg.page, "Врач расписания", `${staff.fullName} · ${staff.specialty}`);
  await field(reg.page, "День расписания (МСК)").fill(day);
  const register = reg.page.getByRole("region", { name: "Дневной реестр" });
  const entry = row(register, staff.fullName).filter({ hasText: "10:00" });
  await expect(entry).toContainText("Нужна сверка карты");
  const record = await api(reg, booked.name);
  assert.equal(record.doctor, staff.name);
  assert.equal(record.status, "BOOKED");
  assert.equal(Date.parse(record.startsAt), Date.parse(booked.startsAt));
  assert.ok(!record.patient);

  await field(doctor.page, "День приёма (МСК)").fill(day);
  const list = doctor.page.getByRole("region", { name: "Мои записи" });
  const visit = list.getByRole("listitem").filter({ hasText: "10:00" });
  await expect(visit).toContainText("Нужна сверка карты");
  await expect(button(visit, /Начать приём|Открыть карту/)).toHaveCount(0);
  const clinical = await api(doctor, booked.name);
  assert.ok(!clinical.patient);
  excludes(clinical, [phone, birthDate]);
}

async function isolation(owner, other, reg, booked) {
  await api(owner, "patients", undefined, 16);
  await api(reg, "me", undefined, 16);
  const path = `me/${booked.name}`;
  const list = await api(other, "me/appointments");
  assert.equal(list.items?.length ?? 0, 0);
  const hidden = [fullName, phone, birthDate, booked.doctorFullName, booked.startsAt, booked.publicKey];
  excludes(list, hidden);
  const { page } = other;
  const [response] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === `/v1/${path}`),
    page.goto(`/patient/${booked.name}`),
  ]);
  assert.ok([403, 404].includes(response.status()));
  assert.match(response.headers()["cache-control"] ?? "", /no-store/);
  excludes(await response.json(), hidden);
  await expect(page.getByRole("alert")).toContainText("Запись недоступна");
  excludes(await page.locator("body").innerText(), hidden);
  for (const [action, params] of [
    ["reschedule", { startsAt: booked.endsAt }],
    ["cancel", { reason }],
  ]) {
    const result = await request(other, `${path}:${action}`, {
      ...params, etag: booked.etag, requestId: randomUUID(),
    });
    assert.ok([5, 7].includes(result.code));
    excludes(result.data, hidden);
  }
  assert.equal((await api(owner, path)).etag, booked.etag);
}

async function availability(day, booked, expected) {
  const data = await api(null, `public/availability?date=${day}`);
  excludes(data, [fullName, phone, birthDate, booked.name, reason]);
  const doctor = data.items.find((item) => item.publicKey === booked.publicKey);
  assert.deepEqual(doctor.startsAt.map((t) => local(t).slice(11)), expected);
}

async function selectPublicSlot(page, booked) {
  await page.goto("/");
  const cabinet = page.getByRole("link", { name: "Кабинет пациента", exact: true });
  await expect(cabinet).toHaveAttribute("href", "/patient");
  await page.getByRole("combobox", { name: "Дата приёма по Москве" }).click();
  await page.getByRole("option", { name: /Завтра/ }).click();
  await page.getByRole("group", { name: "Выбор врача" })
    .getByRole("button").filter({ hasText: booked.doctorFullName }).click();
  const slot = page.getByRole("region", { name: booked.doctorFullName })
    .getByRole("link", { name: /10:30/ });
  const url = new URL(await slot.getAttribute("href"), page.url());
  assert.equal(url.origin, new URL(page.url()).origin);
  assert.equal(url.pathname, "/patient/book");
  assert.deepEqual([...url.searchParams], [["doctor", booked.publicKey], ["start", booked.endsAt]]);
  assert.equal(url.hash, "");
  await slot.press("Enter");
  await page.waitForURL((target) => target.pathname === "/patient/login");
  assert.deepEqual([...new URL(page.url()).searchParams], [...url.searchParams]);
  await expect(page.getByRole("heading", { name: "Кабинет пациента" })).toBeVisible();
}

async function resumeBooking({ page, username, secret }) {
  await field(page, "Логин").fill(username);
  await field(page, "Пароль").fill(secret);
  const session = await submit(page, "Войти", "portal:login");
  assert.equal(session.profile.login, username);
  await page.waitForURL((target) => target.pathname === "/patient/book");
  return session;
}

async function publicBooking(owner, other, booked, day) {
  const { page } = owner;
  const waiting = other.page;
  let commands = 0;
  const track = (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/v1/me/appointments")
      commands++;
  };
  page.on("request", track);
  waiting.on("request", track);
  try {
    // nginx: 4 public reads/s. Budget two landing dates per guest, two
    // eight-day catalogs and two independent availability reads.
    const since = performance.now();
    const budget = async (count) => {
      const remaining = since + count * 250 - performance.now();
      if (remaining > 0) await delay(remaining);
    };
    await profile(other);
    await submit(waiting, "Выйти", "me:logout");
    await waiting.waitForURL("/patient/login");
    await budget(4);
    await Promise.all([selectPublicSlot(page, booked), selectPublicSlot(waiting, booked)]);
    await budget(13);
    const session = await resumeBooking(owner);
    const check = page.getByRole("region", { name: "Проверьте запись" });
    await expect(check).toContainText(booked.doctorFullName);
    await expect(check).toContainText("10:30 МСК · 30 минут");
    await expect(check).toContainText("Время ещё не забронировано");
    await availability(day, booked, ["10:00", "10:30"]);
    assert.equal(commands, 0);
    const confirmed = await submit(page, "Подтвердить запись", "me/appointments");
    assert.equal(confirmed.status, "BOOKED");
    assert.equal(confirmed.publicKey, booked.publicKey);
    assert.equal(confirmed.startsAt, booked.endsAt);
    await page.waitForURL(`/patient/${confirmed.name}`);
    await expect(page.getByRole("article", { name: "Визит" })).toContainText("Вы записаны");
    assert.equal((await api(session, `me/${confirmed.name}`)).status, "BOOKED");

    await budget(22);
    const late = await resumeBooking(other);
    await expect(waiting.getByText(/Выбранное время больше недоступно/)).toBeVisible();
    const grid = waiting.getByRole("region", { name: "Расписание врача" });
    await expect(grid.getByRole("heading", { name: booked.doctorFullName })).toBeVisible();
    await expect(button(grid, "10:00")).toBeEnabled();
    await expect(button(grid, "10:30")).toHaveCount(0);
    await expect(button(waiting, "Подтвердить запись")).toHaveCount(0);
    assert.equal((await api(late, "me/appointments")).items?.length ?? 0, 0);
    await availability(day, booked, ["10:00"]);
    assert.equal(commands, 1);
    proof("T012: выбор на сайте, подтверждение после входа и занятый слот у того же врача", { bookings: commands });
  } finally {
    page.off("request", track);
    waiting.off("request", track);
  }
}

export async function portal(admin) {
  const key = randomUUID().slice(0, 8);
  const resource = {
    login: `portal-doc-${key}`, fullName: `Врач Портальный ${key}`,
    role: "doctor", specialty: "Терапия",
  };
  await api(admin, "staff", { resource, password });
  const browser = admin.page.context().browser();
  const [reg, doctor, owner, other] = await Promise.all([
    login("registrar"), login(resource.login),
    register(browser, `owner-${key}`), register(browser, `other-${key}`),
  ]);
  await profile(owner);
  proof("T013: регистрация и сохранение профиля без подключения карты", { linked: false });

  const day = local(Date.now() + 86400000).slice(0, 10);
  const start = Date.parse(`${day}T10:00:00+03:00`);
  await api(reg, "schedules", {
    resource: { doctor: doctor.staff.name, startsAt: utc(start), endsAt: utc(start + 3600000) },
  });
  const { page } = owner;
  const nav = page.getByRole("navigation", { name: "Кабинет пациента" });
  await button(nav, "Записаться").click();
  await field(page, "Поиск врача").fill(resource.fullName);
  await page.getByRole("region", { name: "Врачи" })
    .getByRole("button").filter({ hasText: resource.fullName }).click();
  const schedule = page.getByRole("region", { name: "Расписание врача" });
  await button(schedule, "10:00").click();
  const check = page.getByRole("region", { name: "Проверьте запись" });
  await expect(check).toContainText(resource.fullName);
  await expect(check).toContainText("10:00 МСК · 30 минут");
  const booked = await submit(page, "Подтвердить запись", "me/appointments");
  const firstBookingAt = performance.now();
  assert.equal(booked.status, "BOOKED");
  assert.equal(booked.needsVerification, true);
  assert.equal(Date.parse(booked.startsAt), start);
  const visit = page.getByRole("article", { name: "Визит" });
  await page.waitForURL(`/patient/${booked.name}`);
  await expect(visit).toContainText("Вы записаны");
  await expect(visit).toContainText("Перед приёмом подойдите в регистратуру с документом");
  await availability(day, booked, ["10:30"]);
  await staffViews(reg, doctor, booked, day);
  proof("T013: бронь до сверки в реестре и у врача без доступа к карте", { day });
  await isolation(owner, other, reg, booked);
  proof("T013: чужая запись закрыта для чтения и изменений, сеансы разделены", { denied: true });

  await button(visit, "Перенести").click();
  await button(schedule, "10:30").click();
  const move = page.getByRole("region", { name: "Проверьте перенос" });
  await expect(move).toContainText(/Было:.*10:00/);
  await expect(move).toContainText(/Станет:.*10:30/);
  const path = `me/${booked.name}`;
  const moved = await submit(page, "Подтвердить перенос", `${path}:reschedule`);
  assert.equal(moved.name, booked.name);
  assert.equal(moved.publicKey, booked.publicKey);
  assert.equal(moved.startsAt, booked.endsAt);
  await page.waitForURL(`/patient/${booked.name}`);
  await expect(visit).toContainText("Запись перенесена");
  await availability(day, booked, ["10:00"]);
  await button(visit, "Отменить запись").click();
  const dialog = page.getByRole("dialog", { name: "Отменить запись?" });
  await field(dialog, "Причина отмены").fill(reason);
  await submit(page, "Отменить запись", `${path}:cancel`, 0, dialog);
  await expect(visit.getByRole("listitem").filter({ hasText: "Запись отменена" })).toBeVisible();
  await expect(button(visit, "Перенести")).toHaveCount(0);
  const cancelled = await api(owner, path);
  assert.equal(cancelled.status, "CANCELLED");
  assert.deepEqual(cancelled.events.map((event) => [event.action, event.byMe]), [
    ["BOOKED", true], ["RESCHEDULED", true], ["CANCELLED", true],
  ]);
  excludes(cancelled, [reason, phone, birthDate, doctor.staff.name, resource.login]);
  await availability(day, booked, ["10:00", "10:30"]);
  await submit(page, "Выйти", "me:logout");
  await page.waitForURL("/patient/login");
  excludes(await page.locator("body").innerText(), [fullName, phone, resource.fullName]);
  await api(owner, "me", undefined, 16);
  assert.equal((await api(other, "me")).login, `other-${key}`);
  proof("T013: перенос и отмена одной записи с освобождением времени", { status: cancelled.status });
  await publicBooking(owner, other, booked, day);
  // nginx portal: 20/min, burst 8. Leave room for the eight care commands
  // after three initial commands and two logins plus one confirmation here.
  const remaining = Math.max(firstBookingAt + 5 * 3000 - performance.now(), 2 * 3000);
  await delay(remaining);
  await portalCare(admin);
}
