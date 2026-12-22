// Дизайн-спеки без БД и Docker: контекст Playwright, фикстуры и перехват /v1/*.
// Запуск: tests/e2e/design/run.sh (сборка frontend + vite preview).
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { basename, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

export const BASE = process.env.BASE_URL ?? "http://127.0.0.1:4174";
export const SESSION_KEY = "mis.session.v1";
const DAY = "2026-12-20";
const at = (time) => `${DAY}T${time}+03:00`;

// Имя спеки — каталог скриншотов; run.sh передаёт путь к файлу.
const SPEC = basename(process.argv[1] ?? "spec.mjs", ".mjs");
const SHOT_DIR = fileURLToPath(
  new URL(`../test-results/design/${SPEC}/`, import.meta.url),
);
const SEEDED_KEY = `${SESSION_KEY}.seeded`;
const ROLE_NAMES = {
  registrar: "Тестовый Регистратор", doctor: "Тестовый Врач", admin: "Тестовый Администратор",
};

// Фикстуры повторяют proto/mis/v1/mis.proto (protojson — lowerCamelCase).
export const patient = {
  name: "patients/p1", fullName: "Пациент Проверочный", birthDate: "1990-01-01",
  phone: "+7 800 000-00-01", identityRef: "S6-TEST", etag: "1",
};
export const doctor = {
  name: "staff/d1", fullName: "Врач Проверочная", specialty: "Терапия",
  login: "doctor", role: "doctor", active: true, etag: "1",
};
export const schedule = { name: "schedules/s1", doctor: doctor.name, startsAt: at("08:00:00"), endsAt: at("18:00:00"), etag: "1" };
export const appointment = { name: "appointments/a1", patient: patient.name, doctor: doctor.name, schedule: schedule.name, startsAt: at("10:00:00"), endsAt: at("10:30:00"), status: "BOOKED", etag: "1" };
export const encounter = { name: "encounters/e1", appointment: appointment.name, responsibleDoctor: doctor.name, openedAt: at("10:00:00"), etag: "1", patient: patient.name };
export const result = { name: "results/r1", referral: "referrals/rf1", version: 1, author: doctor.name, enteredAt: at("11:00:00"), performedAt: at("10:50:00"), source: "Лаборатория", resultText: "Гемоглобин 140 г/л" };
export const staff = [
  doctor,
  { name: "staff/r1", fullName: ROLE_NAMES.registrar, specialty: "", login: "registrar", role: "registrar", active: true, etag: "1" },
];
export const audit = { name: "auditEntries/au1", actor: "staff/r1", eventAt: at("09:00:00"), action: "appointment.reschedule", entityType: "Appointment", entityId: appointment.name, outcome: "OK", oldDoctor: doctor.name, newDoctor: "staff/d2", reason: "Просьба пациента" };

export const session = (role = "registrar") => ({
  token: `token-${role}`,
  staff: {
    name: role === "doctor" ? doctor.name : "staff/u1",
    fullName: ROLE_NAMES[role] ?? ROLE_NAMES.registrar,
    role,
    login: `login-${role}`,
  },
});

function body(request) {
  try {
    return request.postDataJSON();
  } catch {
    return undefined;
  }
}

// Ответы на чтение: smoke и будущие экранные спеки не ходят в живой API.
// Мутации спека добавляет через `overrides` в context().
function routeAPI(requests, overrides) {
  return async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() !== "GET") {
      requests.push({ method: request.method(), path: pathname, body: body(request) });
    }
    const reply = (value, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        headers: { etag: '"1"' },
        body: JSON.stringify(value),
      });
    if (overrides?.[pathname]) return overrides[pathname](route, request);
    switch (pathname) {
      case "/v1/public/availability": {
        const date = new URL(request.url()).searchParams.get("date");
        return reply({
          asOf: `${date}T05:00:00Z`,
          items: [{
            publicKey: "6acb4a1f-8864-4a05-852b-ea7b0690ed22",
            fullName: doctor.fullName, specialty: doctor.specialty,
            shifts: [{ startsAt: `${date}T06:00:00Z`, endsAt: `${date}T15:00:00Z` }],
            startsAt: [`${date}T06:30:00Z`],
          }],
        });
      }
      case "/v1/sessions:login":
        return reply(session(body(request)?.login === "doctor" ? "doctor" : "registrar"));
      case "/v1/staff":
        return reply({ items: staff });
      case "/v1/patients":
        return reply({ items: [patient] });
      case "/v1/schedules":
        return reply({ items: [schedule] });
      case "/v1/appointments":
        return reply({ items: [appointment] });
      case "/v1/encounters":
        return reply({ items: [encounter] });
      case "/v1/results":
      case "/v1/resultQueue":
        return reply({ items: [result] });
      case "/v1/auditEntries":
        return reply({ items: [audit] });
      case "/v1/transferItems":
        return reply({
          items: [{ name: "staff/d2", responsibleDoctor: "staff/d2", specialty: "Кардиология", etag: "1" }],
        });
      case "/v1/analytics/status":
        return reply({ month: DAY.slice(0, 7), stale: false, refreshedAt: at("09:00:00") });
      default:
        return reply({ items: [] });
    }
  };
}

// Упавшая загрузка шрифта или favicon в закрытом контуре — сетевой шум,
// а не поломка экрана; ошибки приложения остаются в consoleErrors.
const NOISE = [/failed to load resource/i, /net::err_/i, /favicon\.ico/i];
const isNoise = (text) => NOISE.some((re) => re.test(text));

// context({role, viewport, colorScheme}) — страница, фикстуры, ошибки консоли.
// seed:false нужен публичным экранам: с сессией /login уводит в рабочее место.
export async function context({
  role = "registrar",
  viewport = { width: 1280, height: 900 },
  colorScheme = "light",
  seed = true,
  overrides,
} = {}) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport, colorScheme });
  const page = await ctx.newPage();
  const requests = [];
  const consoleErrors = [];
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error" && !isNoise(message.text())) {
      consoleErrors.push(message.text());
    }
  });
  await page.route("**/v1/**", routeAPI(requests, overrides));
  if (seed) await seedSession(page, role);
  const close = async () => {
    await ctx.close();
    await browser.close();
  };
  return { browser, context: ctx, page, requests, consoleErrors, close };
}

// seedSession(page, role): сессия до первого goto. Маркер не даёт пересеять
// вкладку после 401 и выхода — иначе сценарий истечения сессии не проверить.
export async function seedSession(page, role = "registrar") {
  const value = JSON.stringify(session(role));
  await page.addInitScript(
    ([key, data, seeded]) => {
      if (sessionStorage.getItem(seeded)) return;
      sessionStorage.setItem(seeded, "1");
      if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, data);
    },
    [SESSION_KEY, value, SEEDED_KEY],
  );
  try {
    await page.evaluate(
      ([key, data]) => sessionStorage.setItem(key, data),
      [SESSION_KEY, value],
    );
  } catch {
    // Страница ещё без origin: сессию запишет init-скрипт при первом goto.
  }
}

// shot(page, key) → tests/e2e/test-results/design/<spec>/<key>-<width>.png
export async function shot(page, key) {
  await mkdir(SHOT_DIR, { recursive: true });
  const width = page.viewportSize()?.width ?? 0;
  const path = `${SHOT_DIR}${key}-${width}.png`;
  await page.screenshot({ path, fullPage: true });
  console.log(`shot: ${relative(process.cwd(), path)}`);
  return path;
}

// expectNoOverflow(page): 360/768/1280 без горизонтальной прокрутки.
export async function expectNoOverflow(page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    scrollWidth <= innerWidth,
    `горизонтальная прокрутка: ${scrollWidth} > ${innerWidth}`,
  );
}

// contrast(page, selector): WCAG-отношение текста к первому непрозрачному фону.
export async function contrast(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`contrast: нет элемента ${sel}`);
    const parse = (value) => {
      const m = value.match(
        /rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/,
      );
      if (!m) throw new Error(`contrast: не разобран цвет ${value}`);
      return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
    };
    const lum = ({ r, g, b }) => {
      const f = (v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    let bg = null;
    for (let node = el; node; node = node.parentElement) {
      const color = parse(getComputedStyle(node).backgroundColor);
      if (color.a > 0.999) {
        bg = color;
        break;
      }
    }
    if (!bg) throw new Error(`contrast: нет непрозрачного фона у ${sel}`);
    const fg = parse(getComputedStyle(el).color);
    const a = lum(fg);
    const b = lum(bg);
    const hex = (c) =>
      `#${[c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
    return {
      selector: sel,
      foreground: hex(fg),
      background: hex(bg),
      ratio: +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2),
    };
  }, selector);
}
