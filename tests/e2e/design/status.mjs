// DS-T07: Label-темы статусов держат AA на фактической подложке.
// /cabinet администратора: warning (роль), success и info (чипы кабинета).
// Отменённой записи у администратора нет, поэтому danger проверяем на
// /cabinet врача с фикстурой CANCELLED — тот же Label в таблице записей.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

import { BASE, appointment, context, contrast } from "./lib.mjs";

const MIN = 4.5;
const OUT = fileURLToPath(
  new URL("../test-results/design/status/", import.meta.url),
);

// measure: контраст текста Label к его непрозрачному фону (композит над --surface).
async function measure(page, theme) {
  const selector = `.g-label_theme_${theme}`;
  await page.locator(selector).first().waitFor();
  const result = await contrast(page, selector);
  assert.ok(
    result.ratio >= MIN,
    `Label ${theme}: ${result.ratio} < ${MIN} (${result.foreground} на ${result.background})`,
  );
  return result;
}

const measured = {};

const admin = await context({ role: "admin" });
try {
  await admin.page.goto(`${BASE}/cabinet`, { waitUntil: "load" });
  await admin.page.getByRole("heading", { level: 1 }).first().waitFor();
  measured.warning = await measure(admin.page, "warning");
  measured.success = await measure(admin.page, "success");
  measured.info = await measure(admin.page, "info");

  await mkdir(OUT, { recursive: true });
  const path = `${OUT}labels.png`;
  await admin.page.screenshot({ path, fullPage: true });
  console.log(`shot: ${relative(process.cwd(), path)}`);
} finally {
  await admin.close();
}

const cancelled = { ...appointment, status: "CANCELLED", etag: "2" };
const doctor = await context({
  role: "doctor",
  overrides: {
    "/v1/appointments": (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { etag: '"1"' },
        body: JSON.stringify({ items: [cancelled] }),
      }),
  },
});
try {
  await doctor.page.goto(`${BASE}/cabinet`, { waitUntil: "load" });
  await doctor.page.getByRole("heading", { level: 1 }).first().waitFor();
  measured.danger = await measure(doctor.page, "danger");
} finally {
  await doctor.close();
}

for (const theme of ["warning", "success", "danger", "info"]) {
  const { foreground, background, ratio } = measured[theme];
  console.log(`PASS: ${theme} ${foreground} на ${background} — ${ratio}:1`);
}
