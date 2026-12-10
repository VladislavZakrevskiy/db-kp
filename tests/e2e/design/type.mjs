// Типографика: Inter лежит в репозитории, весов только 400/600,
// внешних шрифтов нет. Экраны: вход и рабочее место регистратора.
import assert from "node:assert/strict";
import { BASE, context, shot } from "./lib.mjs";

const FONT_HOST = /^https?:\/\/fonts\.(googleapis|gstatic)\.com\//;

// Возвращает вычисленные font-family и элементы с весом вне 400/600.
async function audit(page, path) {
  await page.evaluate(() => document.fonts.ready);
  const family = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  const offenders = await page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll("*")) {
      const hasText = [...el.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
      );
      if (!hasText) continue;
      const weight = getComputedStyle(el).fontWeight;
      if (weight !== "400" && weight !== "600") {
        const cls = el.getAttribute("class");
        bad.push(`${el.tagName.toLowerCase()}${cls ? `.${cls.split(" ").join(".")}` : ""} → ${weight}`);
      }
    }
    return bad;
  });
  return { path, family, offenders };
}

const fontRequests = [];
const pages = [];

const login = await context({ seed: false });
try {
  login.page.on("request", (request) => {
    if (FONT_HOST.test(request.url())) fontRequests.push(request.url());
  });
  await login.page.goto(`${BASE}/login`, { waitUntil: "load" });
  await login.page
    .getByRole("heading", { name: "Продолжить работу", exact: true })
    .waitFor();
  pages.push(await audit(login.page, "/login"));
  await shot(login.page, "login");
} finally {
  await login.close();
}

const workplace = await context({ role: "registrar" });
try {
  workplace.page.on("request", (request) => {
    if (FONT_HOST.test(request.url())) fontRequests.push(request.url());
  });
  await workplace.page.goto(`${BASE}/registrar`, { waitUntil: "load" });
  await workplace.page
    .getByRole("heading", { name: "Регистратура", exact: true })
    .waitFor();
  pages.push(await audit(workplace.page, "/registrar"));
  await shot(workplace.page, "registrar");
} finally {
  await workplace.close();
}

// Один контракт — одна строка PASS: провал весов не скрывает шрифт и офлайн.
for (const { path, family } of pages) {
  assert.ok(
    family.replace(/["']/g, "").trim().startsWith("Inter"),
    `${path}: body font-family «${family}» не начинается с Inter`,
  );
}
console.log("PASS: font");

const offenders = pages.flatMap(({ path, offenders }) =>
  offenders.map((entry) => `${path}: ${entry}`),
);
assert.deepEqual(offenders, [], `веса вне 400/600: ${offenders.join(", ")}`);
console.log("PASS: weights");

assert.deepEqual(fontRequests, [], `внешние шрифты: ${fontRequests.join(", ")}`);
console.log("PASS: offline");
