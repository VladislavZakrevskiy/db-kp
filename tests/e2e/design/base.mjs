// Базовый слой: шапка карточки кабинета не наследует стили голого header,
// подсказка поля объявлена в base.css (12–13px) и реально применяется.
import assert from "node:assert/strict";
import { BASE, context, shot } from "./lib.mjs";

const cabinet = await context({ role: "admin" });
try {
  await cabinet.page.goto(`${BASE}/cabinet`, { waitUntil: "load" });
  await cabinet.page.getByRole("heading", { level: 1 }).first().waitFor();
  const header = cabinet.page.locator(".panel-card > header").first();
  await header.waitFor();
  const computed = await header.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      padding: style.paddingTop,
      background: style.backgroundColor,
      border: style.borderBottomWidth,
    };
  });
  assert.deepEqual(
    computed,
    { padding: "0px", background: "rgba(0, 0, 0, 0)", border: "0px" },
    `шапка карточки: ${JSON.stringify(computed)}`,
  );
  console.log("PASS: card header");
  await shot(cabinet.page, "cabinet");
} finally {
  await cabinet.close();
}

const registrar = await context({ role: "registrar" });
try {
  await registrar.page.goto(`${BASE}/registrar`, { waitUntil: "load" });
  await registrar.page
    .getByRole("heading", { name: "Регистратура", exact: true })
    .waitFor();
  const hint = registrar.page.locator(".hint").first();
  await hint.waitFor();
  const size = await hint.evaluate((el) => getComputedStyle(el).fontSize);
  assert.ok(
    size === "12px" || size === "13px",
    `.hint font-size ${size}, ожидалось 12–13px`,
  );
  console.log("PASS: hint");
} finally {
  await registrar.close();
}
