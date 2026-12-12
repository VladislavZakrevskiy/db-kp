import assert from "node:assert/strict";
import { BASE, context, expectNoOverflow, shot } from "./lib.mjs";

const endpoint = "/v1/public/availability";
const tel = "tel:+78000000000";
const day = "2027-01-01";
const shifts = [{ startsAt: `${day}T06:00:00Z`, endsAt: `${day}T15:00:00Z` }];
const items = [
  { publicKey: "6acb4a1f-8864-4a05-852b-ea7b0690ed22", fullName: "Орлова Мария Петровна", specialty: "Терапия", shifts, startsAt: [`${day}T06:30:00Z`, `${day}T07:00:00Z`] },
  { publicKey: "bf429aaa-021a-40c0-89a8-07aaf87606bc", fullName: "Михайлов Андрей Андреевич", specialty: "Кардиология", shifts, startsAt: [`${day}T09:30:00Z`] },
  { publicKey: "49fc9a76-d306-4c12-8702-7a58fee20605", fullName: "Иванова Анна", specialty: "Терапия", shifts, startsAt: [] },
];
let unavailable = false;
const calls = [];
const { page, requests, consoleErrors, close } = await context({
  seed: false,
  overrides: {
    [endpoint]: async (route, request) => {
      const date = new URL(request.url()).searchParams.get("date");
      calls.push(date);
      if (unavailable) return route.fulfill({ status: 503, json: { code: 14 } });
      await route.fulfill({ json: { asOf: "2026-12-31T21:05:00Z", items: date === day ? items : [] } });
    },
  },
});
const apiPaths = new Set();
page.on("request", (request) => {
  const { pathname } = new URL(request.url());
  if (pathname.startsWith("/v1/")) apiPaths.add(pathname);
});
page.setDefaultTimeout(5000);
try {
  await page.clock.install({ time: new Date("2026-12-31T21:05:00Z") });
  await page.goto(`${BASE}/`);
  await page.getByRole("heading", { name: "Наши врачи", level: 1 }).waitFor();
  const date = page.getByRole("combobox", { name: "Дата приёма по Москве" });
  const specialty = page.getByRole("combobox", { name: "Специальность" });
  const choose = async (control, name) => {
    await control.click();
    await page.getByRole("option", { name }).click();
  };
  const profile = page.locator("#doctor-profile");
  const times = profile.locator(".landing-times").getByRole("link");
  const checkSlots = async (doctor, labels) => {
    assert.deepEqual(await times.allTextContents(), labels);
    for (const [i, label] of labels.entries()) {
      const link = profile.getByRole("link", {
        name: new RegExp(`^${label} МСК, .*1 января.*${doctor.fullName}$`),
      });
      assert.equal(await link.locator("time").getAttribute("datetime"), doctor.startsAt[i]);
      const url = new URL(await link.getAttribute("href"), page.url());
      assert.equal(url.origin, new URL(BASE).origin);
      assert.equal(url.pathname, "/patient/book");
      assert.deepEqual([...url.searchParams], [["doctor", doctor.publicKey], ["start", doctor.startsAt[i]]]);
      assert.equal(url.hash, "");
      assert.equal(await link.evaluate((node) => node.tabIndex), 0);
    }
  };
  await times.first().waitFor();
  assert.equal(calls.at(-1), day);
  await date.click();
  const options = page.getByRole("option");
  await options.first().waitFor();
  assert.deepEqual((await options.allTextContents()).map((label) => label.match(/\d+ января/)?.[0]),
    Array.from({ length: 8 }, (_, i) => `${i + 1} января`));
  await page.keyboard.press("Escape");
  assert.match(await profile.innerText(), /09:00–18:00/);
  await checkSlots(items[0], ["09:30", "10:00"]);
  assert.match(await profile.innerText(), /До подтверждения время не бронируется/);
  assert.equal(await page.locator("form, [role=dialog], dialog, input").count(), 0);
  assert.equal(await profile.getByRole("link", { name: /800 000-00-00/ }).getAttribute("href"), tel);
  assert.doesNotMatch(await page.locator("body").innerText(), /только по телефону|пример дня|лучшие врачи|\d+ методов|строк приёмки/i);
  const cabinet = page.getByRole("link", { name: "Кабинет пациента", exact: true });
  assert.equal(await cabinet.getAttribute("href"), "/patient");
  assert.equal(await cabinet.evaluate((node) => node.tabIndex), 0);
  assert.equal(await page.getByRole("link", { name: "Сотрудникам" }).getAttribute("href"), "/login");
  assert.match(await page.locator("#visit").innerText(), /8:00 до 20:00/);
  for (const phone of await page.locator('a[href^="tel:"]').all()) {
    assert.equal(await phone.getAttribute("href"), tel);
    assert.match(await phone.innerText(), /\+7 800 000-00-00/);
  }
  await page.getByRole("button", { name: /Михайлов/ }).press("Enter");
  await checkSlots(items[1], ["12:30"]);
  await page.getByRole("button", { name: /Иванова/ }).click();
  await profile.getByText(/свободного времени нет/).waitFor();
  assert.equal(await page.locator('.landing-times time, a[href*="/patient/book?"]').count(), 0);
  await choose(specialty, "Кардиология");
  assert.equal(await page.getByRole("button", { name: /Орлова/ }).count(), 0);
  await checkSlots(items[1], ["12:30"]);
  await choose(specialty, "Все специальности");
  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoOverflow(page);
    await shot(page, "home");
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await page.locator("body.g-root_theme_dark").waitFor();
  await shot(page, "home-dark");
  await choose(date, /8 января/);
  await page.getByText(/нет смен врачей/).waitFor();
  assert.equal(calls.at(-1), "2027-01-08");
  assert.equal(await page.locator('.landing-times time, a[href*="/patient/book?"]').count(), 0);
  await choose(date, /Сегодня/);
  await times.first().waitFor();
  unavailable = true;
  await page.clock.fastForward(61_000);
  await page.getByText(/Не удалось загрузить расписание/).waitFor();
  assert.equal(await page.locator('.landing-times time, a[href*="/patient/book?"]').count(), 0, "при ошибке обновления осталось устаревшее время");
  unavailable = false;
  await page.getByRole("button", { name: "Повторить" }).click();
  await times.first().waitFor();
  assert.equal(calls.at(-1), day);
  const first = page.locator("#faq summary").first();
  await first.press("Enter");
  const answer = page.locator("#faq details[open] p");
  await answer.waitFor();
  assert.match(await answer.innerText(), /кабинет|онлайн/i);
  assert.match(await answer.innerText(), /до подтверждения время может занять другой пациент/i);
  await first.press("Space");
  assert.equal(await page.locator("#faq details[open]").count(), 0);
  assert.deepEqual([...apiPaths], [endpoint]);
  assert.deepEqual(requests, [], "публичный экран не должен изменять данные");
  assert.match(await page.title(), /Клиника «Ритм»/);
  assert.match(await page.locator('meta[name=description]').getAttribute("content"), /расписание врачей.*онлайн-запись в кабинете пациента.*по телефону/i);
  assert.match(await page.locator('meta[property="og:title"]').getAttribute("content"), /Ритм/);
  assert.equal(await page.locator('meta[property="og:locale"]').getAttribute("content"), "ru_RU");
  assert.equal(await page.locator('link[rel=icon]').getAttribute("href"), "/favicon.svg");
  await page.getByRole("link", { name: "О проекте" }).click();
  await page.getByRole("heading", { name: "О стенде", level: 1 }).waitFor();
  assert.equal(await page.getByRole("link", { name: "На главную" }).getAttribute("href"), "/");
  assert.match(await page.locator("main").innerText(), /Просмотр не резервирует время/);
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoOverflow(page);
    await shot(page, "about");
  }
  assert.deepEqual(consoleErrors, []);
  console.log("PASS: расписание МСК, фильтры, доступные ссылки кабинета и слотов без брони, обновление, ошибка и повтор, FAQ, /about");
} finally {
  await close();
}
