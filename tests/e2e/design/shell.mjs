// DS-T08: оболочка начинается со skip-link; на 360 шапка — одна строка,
// меню открывается кнопкой, Esc закрывает и возвращает фокус.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

import { BASE, context, expectNoOverflow } from "./lib.mjs";

const OUT = fileURLToPath(
  new URL("../test-results/design/shell/", import.meta.url),
);

async function shot(page, name) {
  await mkdir(OUT, { recursive: true });
  const path = `${OUT}${name}.png`;
  await page.screenshot({ path, fullPage: true });
  console.log(`shot: ${relative(process.cwd(), path)}`);
}

const desktop = await context({
  role: "doctor",
  viewport: { width: 1280, height: 900 },
});
try {
  await desktop.page.goto(`${BASE}/cabinet`, { waitUntil: "load" });
  await desktop.page.getByRole("heading", { level: 1 }).first().waitFor();
  await shot(desktop.page, "shell-1280");

  // Tab №1 — skip-link; Enter переносит фокус на main, а не только скроллит.
  await desktop.page.keyboard.press("Tab");
  const first = await desktop.page.evaluate(() => ({
    tag: document.activeElement?.tagName.toLowerCase(),
    className: document.activeElement?.className,
  }));
  assert.equal(first.tag, "a", `первый Tab: ${JSON.stringify(first)}`);
  assert.match(
    String(first.className),
    /(^|\s)skip(\s|$)/,
    `первый Tab не skip-link: ${first.className}`,
  );
  await desktop.page.keyboard.press("Enter");
  await desktop.page.waitForFunction(
    () => document.activeElement?.id === "main",
  );
  console.log("PASS: skip");
} finally {
  await desktop.close();
}

const mobile = await context({
  role: "doctor",
  viewport: { width: 360, height: 800 },
});
try {
  await mobile.page.goto(`${BASE}/cabinet`, { waitUntil: "load" });
  await mobile.page.getByRole("heading", { level: 1 }).first().waitFor();

  await expectNoOverflow(mobile.page);
  const header = await mobile.page.locator(".shell-head").boundingBox();
  assert.ok(header, "шапка не найдена");
  assert.ok(
    header.height <= 64,
    `шапка на 360: ${Math.round(header.height)}px > 64px`,
  );
  console.log(`PASS: header-360 (${Math.round(header.height)}px)`);

  const trigger = mobile.page.getByRole("button", { name: "Меню" });
  await trigger.click();
  const menu = mobile.page.locator("#shell-menu");
  await menu.waitFor({ state: "visible" });
  assert.equal(
    await trigger.getAttribute("aria-expanded"),
    "true",
    "aria-expanded после открытия",
  );

  await mobile.page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.equal(
    await trigger.getAttribute("aria-expanded"),
    "false",
    "aria-expanded после Esc",
  );
  const focused = await mobile.page.evaluate(() => document.activeElement?.id);
  assert.equal(focused, "shell-menu-button", `фокус после Esc: ${focused}`);
  console.log("PASS: menu-escape");

  await shot(mobile.page, "shell-360");
} finally {
  await mobile.close();
}
