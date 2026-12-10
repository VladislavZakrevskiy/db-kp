// Тема переключается системной настройкой: один экран — один контракт
// фона и текста. Снимки: home-light/home-dark/login-dark/cabinet-dark.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { BASE, context, contrast } from "./lib.mjs";

const LIGHT = { background: "rgb(247, 244, 236)", color: "rgb(23, 33, 30)" };
const DARK = { background: "rgb(18, 23, 20)", color: "rgb(236, 241, 236)" };
const MIN_CONTRAST = 4.5;
const OUT = fileURLToPath(
  new URL("../test-results/design/theme/", import.meta.url),
);

const bodyColors = (page) =>
  page.evaluate(() => {
    const style = getComputedStyle(document.body);
    return { background: style.backgroundColor, color: style.color };
  });

async function shot(page, name) {
  await mkdir(OUT, { recursive: true });
  const path = `${OUT}${name}.png`;
  await page.screenshot({ path, fullPage: true });
  console.log(`shot: ${relative(process.cwd(), path)}`);
}

async function open(page, path, expected) {
  await page.goto(`${BASE}${path}`, { waitUntil: "load" });
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  assert.deepEqual(await bodyColors(page), expected, `${path}: фон/цвет body`);
  const { ratio } = await contrast(page, "body");
  assert.ok(ratio >= MIN_CONTRAST, `${path}: контраст ${ratio} < ${MIN_CONTRAST}`);
}

// Публичные экраны — без сессии: иначе /login уводит в рабочее место.
async function check(colorScheme, expected, shots) {
  const publicPages = await context({ colorScheme, seed: false });
  try {
    await open(publicPages.page, "/", expected);
    await shot(publicPages.page, shots.home);
    await open(publicPages.page, "/login", expected);
    if (shots.login) await shot(publicPages.page, shots.login);
  } finally {
    await publicPages.close();
  }
  const workplace = await context({ colorScheme, role: "registrar" });
  try {
    await open(workplace.page, "/cabinet", expected);
    if (shots.cabinet) await shot(workplace.page, shots.cabinet);
  } finally {
    await workplace.close();
  }
}

await check("light", LIGHT, { home: "home-light" });
console.log("PASS: light");
await check("dark", DARK, { home: "home-dark", login: "login-dark", cabinet: "cabinet-dark" });
console.log("PASS: dark");

// Первый кадр до гидратации: JS выключен, система — dark. html обязан получить
// схему и подложку из :root, иначе до ThemeProvider экран белый.
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ colorScheme: "dark", javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/`, { waitUntil: "load" });
  const { html, body, scheme } = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    return {
      html: root.backgroundColor,
      body: getComputedStyle(document.body).backgroundColor,
      scheme: root.colorScheme,
    };
  });
  assert.notEqual(html, "rgb(255, 255, 255)", `первый кадр: html белый`);
  assert.ok(!html.startsWith("rgba("), `первый кадр: html без подложки (${html})`);
  assert.notEqual(body, "rgb(255, 255, 255)", `первый кадр: body белый`);
  assert.match(scheme, /dark/, `documentElement color-scheme: ${scheme}`);
  console.log(`no-flash: html ${html}, body ${body}, color-scheme ${scheme}`);
  console.log("PASS: no-flash");
  await ctx.close();
} finally {
  await browser.close();
}
