import { mkdir } from "node:fs/promises";
import path from "node:path";

import type { Page } from "@playwright/test";

import { expect, seedSession, sessionFor, test } from "../fixtures";

const FIXED_TIME = new Date("2026-12-20T09:00:00+03:00");
const SHOTS = path.join(process.cwd(), "screenshots");

async function prepare(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.clock.install({ time: FIXED_TIME });
}

async function open(
  page: Page,
  url: string,
  heading: string | RegExp,
): Promise<void> {
  await page.goto(url);
  await expect(
    page.getByRole("heading", { name: heading, exact: true }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function stepShot(page: Page, id: string, step: number): Promise<void> {
  await mkdir(path.join(SHOTS, `acc-visual-${id}`), { recursive: true });
  await page.screenshot({
    path: path.join(SHOTS, `acc-visual-${id}`, `step-${step}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

test("visual: вход", async ({ page }) => {
  await test.step("экран входа", async () => {
    await prepare(page);
    await open(page, "/login", "Продолжить работу");
    await stepShot(page, "login", 1);
  });
  await expect(page).toHaveScreenshot("login.png", {
    fullPage: true,
    maxDiffPixelRatio: 0.01,
  });
});

test("visual: личный кабинет", async ({ page }) => {
  await test.step("кабинет администратора", async () => {
    await prepare(page);
    await seedSession(page, sessionFor("admin", "Тестовый Администратор"));
    await open(page, "/cabinet", "Личный кабинет");
    await stepShot(page, "cabinet", 1);
  });
  await expect(page).toHaveScreenshot("cabinet.png", {
    fullPage: true,
    maxDiffPixelRatio: 0.01,
  });
});

test("visual: аналитика администратора", async ({ page }) => {
  await test.step("вкладка аналитики", async () => {
    await prepare(page);
    await seedSession(page, sessionFor("admin", "Тестовый Администратор"));
    await open(page, "/admin?tab=analytics", "Месячная загрузка врачей");
    await stepShot(page, "admin-analytics", 1);
  });
  await expect(page).toHaveScreenshot("admin-analytics.png", {
    fullPage: true,
    maxDiffPixelRatio: 0.01,
  });
});
