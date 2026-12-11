// Тема переключается системной настройкой: один экран — один контракт
// фона и текста. Снимки: home-light/home-dark/login-dark/cabinet-dark.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { BASE, context, contrast } from "./lib.mjs";

const LIGHT = "light";
const DARK = "dark";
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
  await page.locator(`body.g-root_theme_${expected}`).waitFor();
  const { background, color } = await bodyColors(page);
  const sum = (rgb) => rgb.match(/\d+/g).reduce((total, n) => total + Number(n), 0);
  assert.equal(sum(background) > sum(color), expected === LIGHT, `${path}: фон/цвет body`);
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

const user = await context({ colorScheme: LIGHT, seed: false });
try {
  const { page } = user;
  const choose = async (label) => {
    await page.getByRole("button", { name: /^Тема:/ }).click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
    await page.getByRole("button", { name: `Тема: ${label}` }).waitFor();
  };
  await open(page, "/login", LIGHT);
  await choose("Тёмная");
  await page.locator("body.g-root_theme_dark").waitFor();
  await open(page, "/login", DARK);
  await choose("Светлая");
  await page.emulateMedia({ colorScheme: DARK });
  await open(page, "/login", LIGHT);
  await choose("Как в системе");
  await page.locator("body.g-root_theme_dark").waitFor();
  await page.emulateMedia({ colorScheme: LIGHT });
  await page.locator("body.g-root_theme_light").waitFor();
  console.log("PASS: сохранение выбора, возврат к системной теме");
} finally {
  await user.close();
}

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
