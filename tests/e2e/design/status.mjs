import assert from "node:assert/strict";
import { BASE, appointment, context, contrast, shot } from "./lib.mjs";

for (const colorScheme of ["light", "dark"]) {
  const items = ["COMPLETED", "CANCELLED", "IN_PROGRESS"].map((status, i) => ({
    ...appointment, name: `appointments/a${i + 1}`, status,
  }));
  const { page, close } = await context({
    role: "doctor",
    colorScheme,
    overrides: {
      "/v1/appointments": (route) => route.fulfill({ json: { items, total: items.length } }),
    },
  });
  try {
    await page.goto(`${BASE}/cabinet`);
    for (const selector of [".g-label_theme_success", ".g-label_theme_danger", ".g-label_theme_info", ".pill_success"]) {
      await page.locator(selector).first().waitFor();
      const { ratio, foreground, background } = await contrast(page, selector);
      assert.ok(ratio >= 4.5, `${selector}: ${ratio} < 4.5 (${foreground} на ${background})`);
      console.log(`PASS: ${colorScheme} ${selector} ${ratio}:1`);
    }
    await shot(page, `labels-${colorScheme}`);
  } finally {
    await close();
  }
}
