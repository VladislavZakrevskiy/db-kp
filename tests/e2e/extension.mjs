import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  api, assert, booking, button, expect, field, id, local, login, one, password,
  proof, rows, submit, tabTo, utc,
} from "./harness.mjs";
import { clinicalCourse, checkResults } from "./extension-care.mjs";
import { courseRace, profileIsolation, revokeAndCheck } from "./extension-family.mjs";
import { compareService } from "./extension-screens.mjs";

// nginx portal zone: 20/minute, burst 8. Reserve both contenders together.
function portalBudget() {
  let next = 0;
  return async (count = 1) => {
    const now = performance.now();
    next = Math.max(now, next) + count * 3000;
    // Keep headroom for the UI's registration and reconfirmation round trips.
    const wait = next - now - 6 * 3000;
    if (wait > 0) await delay(wait);
  };
}

async function adult(browser, username, fullName) {
  const page = await browser.newPage({
    baseURL: process.env.BASE_URL, timezoneId: "Europe/Moscow", locale: "ru-RU",
    viewport: { width: 1440, height: 1000 }, colorScheme: "light",
  });
  page.setDefaultTimeout(7500);
  await page.goto("/patient/register");
  const secret = randomUUID();
  await field(page, "Логин").fill(username);
  await field(page, "Новый пароль (от 12 символов)").fill(secret);
  await field(page, "Повторите пароль").fill(secret);
  const { token, profile } = await submit(page, "Создать аккаунт", "portal:register");
  await button(page, "Код сохранён, продолжить").click();
  await page.getByText("Предстоящих записей нет", { exact: true }).waitFor();
  await api({ token }, "me", {
    fullName, phone: "+79990000035", birthDate: "1988-03-05", etag: profile.etag,
  }, 0, "PATCH");
  await page.reload();
  await expect(page.getByRole("banner")).toContainText(fullName);
  return { page, token, fullName };
}

async function grant(f, user, child, permissions) {
  await f.reserve();
  const { ticket } = await api(user, "me:beginRepresentation", {});
  const authority = await api(f.reg, "representations", {
    patient: child.name, ticket, permissions, basisRef: `Проверка-${randomUUID().slice(0, 8)}`,
    validFrom: utc(Date.now() - 60000), validUntil: utc(Date.now() + 7 * 86400000), requestId: randomUUID(),
  });
  const { items } = await api(user, "me/profiles");
  const profile = items.find((item) => item.name === `profiles/${id(authority.name)}`);
  assert.equal(profile.displayName, child.fullName);
  assert.deepEqual([...profile.permissions].sort(), [...permissions].sort());
  return { ...user, authority, base: `me/${profile.name}`, label: profile.displayName };
}

async function revoke(reg, actor) {
  const { name, etag } = actor.authority;
  const result = await api(reg, `${name}:change`, {
    etag, status: "REVOKED", reason: "Новая очная проверка", requestId: randomUUID(),
  });
  assert.equal(result.status, "REVOKED");
}

async function serviceBooking(f, owner, admin) {
  const { reg, doc, tomorrow, at, code, pageName, reserve } = f;
  const publish = (priceKopecks, etag) => api(admin, "services:publish", {
    service: { code, displayName: pageName, kind: "procedure", preparation: "Принесите полотенце", etag },
    price: { durationMinutes: 45, priceKopecks, currency: "RUB", validFrom: f.today },
    requestId: randomUUID(),
  });
  const initial = await publish("250000");
  await api(admin, "doctorServices:set", {
    resource: { doctor: doc.staff.name, code, validFrom: f.today }, requestId: randomUUID(),
  });
  await f.shift(at(9), at(10, 15));
  const afternoon = await f.shift(at(11), at(18));
  const calendar = async () => {
    const { items } = await api(null, `services/${code}/availability?date=${tomorrow}`);
    assert.equal(items.length, 1);
    return items[0];
  };
  const initialGrid = await calendar();
  assert.ok(initialGrid.startsAt.some((time) => Date.parse(time) === at(11)));
  const { page } = owner;
  const nav = page.getByRole("navigation", { name: "Кабинет пациента" });
  await tabTo(page, button(nav, "Записаться"));
  await page.keyboard.press("Enter");
  const service = page.getByRole("region", { name: "Услуги" }).getByRole("button").filter({ hasText: pageName });
  await tabTo(page, service);
  await page.keyboard.press("Enter");
  await expect(service).toHaveAttribute("aria-pressed", "true");
  const doctors = page.getByRole("region", { name: "Врачи" });
  await doctors.getByRole("button").filter({ hasText: doc.staff.fullName }).click();
  const grid = page.getByRole("region", { name: "Расписание врача" });
  await expect(grid).toContainText("45 мин");
  await tabTo(page, button(grid, "09:00"));
  await page.keyboard.press("Enter");
  const preview = page.getByRole("region", { name: "Проверьте запись" });
  await expect(preview).toContainText(/2\s*500\s₽/);
  await expect(preview).toContainText("Принесите полотенце");
  await compareService(f, page, preview);
  const current = await publish("270000", initial.service.etag);
  assert.notEqual(current.version, initial.version);
  await reserve(2);
  await submit(page, "Подтвердить запись", "me/appointments", 10, preview);
  await expect(preview).toContainText("Новые условия");
  await expect(preview).toContainText(/2\s*700\s₽/);
  assert.equal((await api(owner, "me/appointments")).items?.length ?? 0, 0);
  const booked = await submit(page, "Подтвердить новые условия", "me/appointments", 0, preview, "POST", true);
  assert.equal(booked.status, "BOOKED");
  assert.equal(booked.needsVerification, true);
  assert.equal(booked.publicKey, initialGrid.publicKey);
  assert.equal(Date.parse(booked.startsAt), at(9));
  assert.equal(Date.parse(booked.endsAt), at(9, 45));
  const visit = page.getByRole("article", { name: "Визит" });
  await expect(visit).toContainText("Вы записаны");
  await expect(visit).toContainText(/2\s*700\s₽/);
  const free = await calendar();
  assert.ok(free.startsAt.every((time) => Date.parse(time) >= at(11)));
  await api(owner, `me/${booked.name}:reschedule`, {
    startsAt: utc(at(9, 45)), etag: booked.etag, requestId: randomUUID(),
  }, 9);
  await button(visit, "Перенести").click();
  await button(grid, "11:00").click();
  const move = page.getByRole("region", { name: "Проверьте перенос" });
  await expect(move).toContainText(/Станет:.*11:00/);
  await api(reg, "appointments", booking(f.sibling.name, afternoon, at(11), at(11, 45)));
  await submit(page, "Подтвердить перенос", `me/${booked.name}:reschedule`, 9, move);
  await expect(page.getByText(/Исходная запись не изменена/)).toBeVisible();
  await button(page, "К записи").click();
  await expect(visit).toContainText("09:00");
  const still = await api(owner, `me/${booked.name}`);
  assert.equal(still.etag, booked.etag);
  assert.equal(still.startsAt, booked.startsAt);
  const saved = await one(`SELECT a.service_version, a.price_kopecks::int AS price, a.duration_minutes, a.patient_id,
    (SELECT count(*)::int FROM appointment_event WHERE appointment_id=a.id) AS events
    FROM appointment a WHERE a.id=$1`, id(booked.name));
  assert.deepEqual(saved, { service_version: current.version, price: 270000, duration_minutes: 45, patient_id: null, events: 1 });
  proof("T035: новая цена подтверждена отдельно, 30 минут и занятый слот не заменили бронь", { minutes: 45, priceKopecks: saved.price });
  return { publicKey: booked.publicKey, version: current.version, afternoon };
}

export async function extension(admin) {
  assert.ok((await api(admin, "services?includeInactive=true")).canManage, "Нужен администратор каталога");
  const key = randomUUID().slice(0, 8);
  const browser = admin.page.context().browser();
  const reserve = portalBudget();
  const staff = await api(admin, "staff", {
    resource: { login: `ext-doc-${key}`, fullName: "Врач Процедурный Учебный", role: "doctor", specialty: "Физиотерапия" }, password,
  });
  await reserve(2);
  const [reg, doc, a, b] = await Promise.all([
    login("registrar"), login(staff.login), adult(browser, `ext-a-${key}`, "Анна Учебная"), adult(browser, `ext-b-${key}`, "Иван Учебный"),
  ]);
  try {
    const minor = (fullName, n) => api(reg, "minors", {
      resource: { fullName, birthDate: "2018-05-12", identityRef: `EXT-${key}-${n}` },
      verificationRef: `Сверка-${key}-${n}`, requestId: randomUUID(),
    });
    const child = await minor("Мария Учебная", 1);
    const sibling = await minor("Пётр Учебный", 2);
    const today = local(Date.now()).slice(0, 10);
    const midnight = Date.parse(`${today}T00:00:00+03:00`);
    const at = (hours, minutes = 0) => midnight + 86400000 + (hours * 60 + minutes) * 60000;
    const f = {
      reg, doc, child, sibling, today, midnight, tomorrow: local(at(0)).slice(0, 10), at, reserve,
      code: `EXT-${key}`, pageName: "Учебная физиотерапия",
      shift: (start, end) => api(reg, "schedules", {
        resource: { doctor: staff.name, startsAt: utc(start), endsAt: utc(end) },
      }),
    };
    const terms = await serviceBooking(f, a, admin);
    const parent = await grant(f, a, child, ["BOOK", "MANAGE", "MEDICAL"]);
    const second = await grant(f, a, sibling, ["BOOK"]);
    const limited = await grant(f, b, child, ["BOOK"]);
    const care = await clinicalCourse(f, terms, parent);
    await checkResults(f, care, parent, limited);
    await revoke(reg, limited);
    const peer = await grant(f, b, child, ["BOOK", "MEDICAL"]);
    await profileIsolation(f, care, parent, second);
    await courseRace(f, terms, care, parent, peer);
    await reserve();
    await revoke(reg, parent);
    await revokeAndCheck(care, parent, peer);
    const history = await rows(`SELECT status FROM patient_representative WHERE patient_id=$1 ORDER BY status`, id(child.name));
    assert.deepEqual(history.map((item) => item.status), ["ACTIVE", "REVOKED", "REVOKED"]);
    proof("T035: отзыв одного основания не затронул второго представителя", { registrations: 2, active: 1 });
  } finally {
    await Promise.all([reg, doc, a, b].map(({ page }) => page.context().close()));
  }
}
