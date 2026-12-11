import assert from "node:assert/strict";
import { BASE, context, shot } from "./lib.mjs";

for (const path of ["login", "registrar"]) {
  const { page, close } = await context({ role: "registrar", seed: path !== "login" });
  try {
    const external = [];
    page.on("request", (request) => {
      if (request.resourceType() === "font" && new URL(request.url()).origin !== new URL(BASE).origin) {
        external.push(request.url());
      }
    });
    await page.goto(`${BASE}/${path}`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    const typography = await page.evaluate(async () => {
      await document.fonts.ready;
      const family = getComputedStyle(document.body).fontFamily.split(",")[0];
      const faces = await Promise.all([400, 600].map((weight) =>
        document.fonts.load(`${weight} 16px ${family}`, "Регистратура")));
      return { family, loaded: faces.every((list) => list.some((font) => font.status === "loaded")) };
    });
    assert.ok(typography.loaded, `${path}: кириллица недоступна в ${typography.family}`);
    assert.deepEqual(external, [], `внешние шрифты: ${external.join(", ")}`);
    await shot(page, path);
    console.log(`PASS: ${path}, ${typography.family}, локальная кириллица`);
  } finally {
    await close();
  }
}
