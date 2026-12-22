import { assert, button, choose, expect, field, proof, shot } from "./harness.mjs";

export async function appearances(page, check) {
  const viewport = page.viewportSize();
  const scheme = await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  try {
    for (const theme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.locator(`body.g-root_theme_${theme}`).waitFor();
      for (const [width, height] of [[1440, 1000], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await check(`${theme}-${width}`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `Горизонтальная прокрутка: ${new URL(page.url()).pathname} ${theme} ${width}`);
      }
    }
  } finally {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(viewport);
  }
}

export async function compareService(f, patient, preview) {
  const { reg: { page }, doc: { staff }, sibling, tomorrow, pageName } = f;
  await field(page, "Поиск по ФИО").fill(sibling.fullName);
  await button(page, "Найти пациента").click();
  await button(page, `Выбрать пациента: ${sibling.fullName}`).click();
  await field(page, "День расписания (МСК)").fill(tomorrow);
  await choose(page, "Врач расписания", `${staff.fullName} · ${staff.specialty}`);
  await choose(page, "Услуга или шаг курса", pageName);
  const board = page.getByRole("group", { name: "Слоты дня" });
  const inspector = page.getByRole("region", { name: "Инспектор записи" });
  await expect(inspector).toContainText(pageName);
  await button(board, "09:00 свободно").click();
  await expect(inspector).toContainText("Слот 09:00 — 09:45");
  for (const [actor, summary, person] of [[patient, preview, "Получатель: Я"], [page, inspector, sibling.fullName]]) {
    await appearances(actor, async () => {
      for (const text of [person, staff.fullName, pageName, "ул. Примерная, 1", "Принесите полотенце", "45 мин", /2\s*500\s₽/]) {
        await expect(summary).toContainText(text);
      }
    });
  }
  proof("T018: одинаковые врач, услуга, длительность и цена в двух каналах, с указанием получателя", { themes: 2, widths: [390, 1440] });
}

export async function stopPreview(page, encounter) {
  await page.goto(`/doctor/${encounter.name}`);
  await page.getByRole("tab", { name: "Услуга и курсы" }).click();
  await button(page, "Остановить курс").click();
  const dialog = page.getByRole("dialog", { name: "Остановить курс?" });
  await appearances(page, async (variant) => {
    await expect(dialog).toContainText("Подтверждённые факты сохранятся");
    await expect(dialog.getByRole("listitem")).toHaveCount(1);
    await expect(dialog.getByRole("listitem")).toContainText(/Шаг 3 .*14:00/);
    await expect(button(dialog, "Остановить курс")).toBeDisabled();
    await shot(dialog, `extension-stop-${variant}`);
  });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  proof("T023: врач видит последствие остановки до подтверждения", { stepsToCancel: [3] });
}
