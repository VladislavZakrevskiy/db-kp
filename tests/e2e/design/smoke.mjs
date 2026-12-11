// Smoke дизайн-харнесса: публичные экраны открываются на фикстурах,
// заголовок вкладки на месте, ошибок консоли нет, сняты два скриншота.
import assert from "node:assert/strict";
import { BASE, context, expectNoOverflow, shot } from "./lib.mjs";

const TITLE = /Ритм/;
const { page, consoleErrors, close } = await context({
  role: "registrar",
  // Публичные экраны: с сессией /login уводит в рабочее место.
  seed: false,
});

try {
  await page.goto(`${BASE}/`, { waitUntil: "load" });
  assert.match(await page.title(), TITLE, "домашняя: заголовок вкладки потерян");
  const hero = page.getByRole("heading", { level: 1 }).first();
  await hero.waitFor();
  assert.match(await hero.innerText(), /Наши врачи/, "домашняя: не тот H1");
  await page.getByRole("heading", { name: "Свободное время" }).waitFor();
  await expectNoOverflow(page);
  assert.deepEqual(consoleErrors, [], `домашняя: ошибки консоли: ${consoleErrors.join(" | ")}`);
  await shot(page, "home");
  console.log("PASS: home");

  await page.goto(`${BASE}/login`, { waitUntil: "load" });
  assert.match(await page.title(), TITLE, "вход: заголовок вкладки потерян");
  await page.getByRole("heading", { name: "Продолжить работу", exact: true }).waitFor();
  await expectNoOverflow(page);
  assert.deepEqual(consoleErrors, [], `вход: ошибки консоли: ${consoleErrors.join(" | ")}`);
  await shot(page, "login");
  console.log("PASS: login");
} finally {
  await close();
}
