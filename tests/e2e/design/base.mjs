import assert from "node:assert/strict";
import { BASE, context, contrast, shot } from "./lib.mjs";

const cabinet = await context({ role: "admin" });
try {
  await cabinet.page.goto(`${BASE}/cabinet`);
  const profile = cabinet.page.getByRole("region", { name: "Профиль" });
  await profile.getByRole("heading", { name: "Профиль" }).waitFor();
  const header = await cabinet.page.getByRole("banner").boundingBox();
  const heading = await profile.boundingBox();
  assert.ok(heading.y >= header.y + header.height, "шапка перекрывает профиль");
  await shot(cabinet.page, "cabinet");
  console.log("PASS: profile");
} finally {
  await cabinet.close();
}

const registrar = await context({ role: "registrar" });
try {
  await registrar.page.goto(`${BASE}/registrar`);
  const hint = registrar.page.locator(".hint").first();
  await hint.waitFor();
  const size = await hint.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  assert.ok(size >= 12, `мелкая подсказка: ${size}px`);
  assert.ok((await contrast(registrar.page, ".hint")).ratio >= 4.5, "контраст подсказки");
  console.log("PASS: hint");
} finally {
  await registrar.close();
}
