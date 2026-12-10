// DS-T12: лендинг закрывает путь пациента — врачи, шаги, доступ, FAQ,
// телефонный CTA и футер. Без API-фикстур и сессии.
import assert from "node:assert/strict";
import { BASE, context, expectNoOverflow, shot } from "./lib.mjs";

const PHONE = "+7 800 000-00-00";
const TEL = "tel:+78000000000";
const HOURS = "08:00–20:00";

const { page, consoleErrors, close } = await context({ seed: false });

try {
  await page.goto(`${BASE}/`, { waitUntil: "load" });
  await page.getByRole("heading", { level: 1 }).first().waitFor();

  // Первый экран: один primary-звонок семантической ссылкой, в шапке — текст.
  const heroPrimary = page.locator(".hero a.btn-primary");
  assert.equal(await heroPrimary.count(), 1, "в hero не одна primary-ссылка");
  assert.equal(await heroPrimary.getAttribute("href"), TEL);
  assert.equal(
    await page.locator(".cta a.btn-primary").count(),
    1,
    "в CTA не одна primary-ссылка",
  );
  assert.equal(
    await page.locator("header.landing-head button").count(),
    0,
    "в шапке вернулась кнопка действия",
  );
  assert.equal(
    await page.locator("details").count(),
    0,
    "на странице остался сырой <details>",
  );
  console.log("PASS: one-primary");

  // Номер и часы видимы в hero, в CTA и в шапке; каждая tel-ссылка рабочая.
  const heroText = await page.locator(".hero").innerText();
  assert.ok(heroText.includes(PHONE), "hero: номер не виден текстом");
  assert.ok(heroText.includes(HOURS), "hero: часы не видны");
  const ctaText = await page.locator(".cta").innerText();
  assert.ok(ctaText.includes(PHONE), "CTA: номер не виден текстом");
  assert.ok(ctaText.includes(HOURS), "CTA: часы не видны");
  const headTel = page.locator('header.landing-head a[href^="tel:"]');
  assert.equal(await headTel.count(), 1, "шапка: телефон не текстовой ссылкой");
  assert.ok((await headTel.innerText()).includes(PHONE), "шапка: без номера");
  const telLinks = page.locator('a[href^="tel:"]');
  assert.equal(await telLinks.count(), 3, "tel-ссылок не три: шапка, hero, CTA");
  for (let i = 0; i < 3; i += 1) {
    assert.equal(await telLinks.nth(i).getAttribute("href"), TEL);
  }

  await page.evaluate(() => {
    document.activeElement instanceof HTMLElement && document.activeElement.blur();
  });
  let reached = false;
  for (let i = 0; i < 10 && !reached; i += 1) {
    await page.keyboard.press("Tab");
    reached = await page.evaluate(
      () => document.activeElement?.matches('a[href^="tel:"]') ?? false,
    );
  }
  assert.ok(reached, "Tab не доходит до телефона");
  console.log("PASS: phone");

  const h1 = (await page.getByRole("heading", { level: 1 }).first().innerText())
    .trim();
  assert.equal(h1, "К нужному врачу — в удобное время");
  assert.ok(h1.split(/\s+/).length <= 7, `H1 длиннее 7 слов: ${h1}`);
  console.log("PASS: h1");

  // FAQ: пять пунктов на Disclosure, открываются Enter и Space.
  const summaries = page.locator("#faq .g-disclosure__trigger");
  assert.equal(await summaries.count(), 5, "в FAQ не пять вопросов");
  const first = summaries.first();
  assert.equal(await first.getAttribute("aria-expanded"), "false");
  await first.focus();
  await page.keyboard.press("Enter");
  assert.equal(await first.getAttribute("aria-expanded"), "true", "Enter не открыл");
  assert.equal(
    await page.locator("#faq .g-disclosure__content_visible").count(),
    1,
    "ответ не показан после Enter",
  );
  await page.keyboard.press("Enter");
  assert.equal(await first.getAttribute("aria-expanded"), "false", "Enter не закрыл");
  await page.keyboard.press(" ");
  assert.equal(await first.getAttribute("aria-expanded"), "true", "Space не открыл");
  await page.keyboard.press("Enter");
  assert.equal(await first.getAttribute("aria-expanded"), "false", "не свернулось");
  await page.evaluate(() => {
    document.activeElement instanceof HTMLElement && document.activeElement.blur();
  });
  console.log("PASS: faq-keyboard");

  // Метрик стенда и запрещённых обещаний на странице нет.
  const bodyText = await page.locator("body").innerText();
  for (const bad of [
    "31,25",
    "11 таблиц",
    "50 методов",
    "29 сценариев",
    "запишитесь онлайн",
    "запись онлайн",
    "лучшие врачи",
    "синтет",
    "учебн",
    "демо",
    "стенд",
  ]) {
    assert.ok(!bodyText.toLowerCase().includes(bad), `на / осталось: ${bad}`);
  }
  console.log("PASS: no-metrics");

  // Пример дня: статичная схема без имён и без обещания расписания.
  const board = page.locator(".board");
  assert.match(await board.innerText(), /Пример дня/);
  assert.match(await board.innerText(), /Схема, а не расписание/);
  assert.equal(await board.locator(".tag").count(), 0, "на карточке остался тег «пример»");
  assert.ok(!/свободно/i.test(await board.innerText()), "карточка обещает свободное время");
  console.log("PASS: demo-badge");

  // Врачи: три карточки-шага с номерами, без имён, графиков и тегов.
  const cards = page.locator("#doctors .doctor");
  assert.equal(await cards.count(), 3, "карточек врачей не три");
  for (let i = 0; i < 3; i += 1) {
    const card = cards.nth(i);
    assert.equal(
      (await card.locator(".doctor-initials").innerText()).trim(),
      `0${i + 1}`,
      `карточка ${i}: нет номера`,
    );
    assert.equal(await card.locator(".tag").count(), 0, `карточка ${i}: тег «пример»`);
    assert.ok(
      (await card.locator(".doctor-text").innerText()).trim().length > 20,
      `карточка ${i}: нет текста`,
    );
  }
  console.log("PASS: doctors");

  // Футер: три колонки, вход для сотрудников, никаких staff-маршрутов.
  const footer = page.locator("footer.landing-foot");
  assert.equal(
    await footer.locator(":scope > div, :scope > nav").count(),
    3,
    "в футере не три колонки",
  );
  assert.match(
    await footer.innerText(),
    /Приём по предварительной записи/,
    "футер: нет строки о записи",
  );
  assert.match(
    await footer.innerText(),
    /Информация на сайте справочная/,
    "футер: нет юридической строки",
  );
  const login = footer.getByRole("link", { name: "Вход для сотрудников" });
  assert.equal(await login.getAttribute("href"), "/login");
  const hrefs = await footer.locator("a").evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("href") ?? ""),
  );
  for (const href of hrefs) {
    assert.ok(
      !/^\/(registrar|doctor|admin|cabinet)/.test(href),
      `футер: прямой staff-маршрут ${href}`,
    );
  }
  console.log("PASS: footer");

  const ledeLines = () =>
    page.evaluate(() => {
      const el = document.querySelector(".hero-lede");
      if (!el) return -1;
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].filter((rect) => rect.width > 1).length;
    });

  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(120);
    await expectNoOverflow(page);
    if (width >= 768) {
      const lines = await ledeLines();
      assert.ok(lines > 0 && lines <= 2, `lede: ${lines} строк на ${width}px`);
    }
    await shot(page, "home");
  }
  console.log("PASS: widths");

  // /about остаётся прямым маршрутом, но из пациентского футера убран.
  assert.equal(
    await page
      .locator("footer.landing-foot")
      .getByRole("link", { name: "О стенде" })
      .count(),
    0,
    "в футере осталась ссылка «О стенде»",
  );
  await page.goto(`${BASE}/about`, { waitUntil: "load" });
  await page.getByRole("heading", { name: "О стенде", level: 1 }).waitFor();
  console.log("PASS: about-link");

  // /about: ссылка «На главную» и датированный снимок чисел.
  const homeLink = page.getByRole("link", { name: "На главную" });
  assert.equal(await homeLink.getAttribute("href"), "/");
  const aboutText = await page.locator("body").innerText();
  for (const expected of [
    "Снимок на 10.12.2026",
    "50 rpc",
    "23 таблицы",
    "37 строк приёмки",
  ]) {
    assert.ok(aboutText.includes(expected), `/about: нет «${expected}»`);
  }
  console.log("PASS: about");

  await page.setViewportSize({ width: 360, height: 900 });
  await page.waitForTimeout(120);
  await expectNoOverflow(page);
  await shot(page, "about");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(120);
  await shot(page, "about");

  // Мета: имя клиники, цвет темы, OG и favicon.
  assert.match(
    await page.title(),
    /Клиника «Ритм» — запись на приём/,
    "title без имени клиники",
  );
  const meta = await page.evaluate(() => {
    const get = (selector) =>
      document.querySelector(selector)?.getAttribute("content") ?? null;
    const icon = document.querySelector('link[rel="icon"]');
    return {
      themeColor: get('meta[name="theme-color"]'),
      ogTitle: get('meta[property="og:title"]'),
      ogDescription: get('meta[property="og:description"]'),
      ogType: get('meta[property="og:type"]'),
      ogLocale: get('meta[property="og:locale"]'),
      description: get('meta[name="description"]'),
      icon: icon?.getAttribute("href") ?? null,
    };
  });
  assert.equal(meta.themeColor, "#17564c", "theme-color не #17564c");
  assert.match(meta.ogTitle ?? "", /Ритм/);
  assert.ok((meta.ogDescription ?? "").length > 20, "og:description пуст");
  assert.equal(meta.ogType, "website");
  assert.equal(meta.ogLocale, "ru_RU");
  assert.match(meta.description ?? "", /запись на приём по телефону/i);
  assert.equal(meta.icon, "/favicon.svg");
  console.log("PASS: meta");

  assert.deepEqual(
    consoleErrors,
    [],
    `ошибки консоли: ${consoleErrors.join(" | ")}`,
  );
} finally {
  await close();
}
