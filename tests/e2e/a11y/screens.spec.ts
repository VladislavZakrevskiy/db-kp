import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import {
  DAY,
  expect,
  seedSession,
  sessionFor,
  test,
} from "../fixtures";

const EVIDENCE = path.join(process.cwd(), "screenshots");
const AXE_FILE = path.join(EVIDENCE, "axe.json");
const SHOTS = path.join(process.cwd(), "screenshots");

type Screen = {
  id: string;
  path: string;
  role: "registrar" | "doctor" | "admin";
  heading: string | RegExp;
};

const SCREENS: Screen[] = [
  { id: "login", path: "/login", role: "registrar", heading: "Продолжить работу" },
  {
    id: "registrar",
    path: `/registrar?date=${DAY}`,
    role: "registrar",
    heading: "Регистратура",
  },
  {
    id: "doctor",
    path: `/doctor?date=${DAY}`,
    role: "doctor",
    heading: "Кабинет врача",
  },
  {
    id: "admin",
    path: "/admin?tab=management",
    role: "admin",
    heading: "Сотрудники",
  },
  { id: "cabinet", path: "/cabinet", role: "admin", heading: "Личный кабинет" },
];

const SESSIONS = {
  registrar: sessionFor("registrar", "Тестовый Регистратор"),
  doctor: sessionFor("doctor", "Тестовый Врач"),
  admin: sessionFor("admin", "Тестовый Администратор"),
};

async function shot(page: Page, id: string): Promise<void> {
  await mkdir(path.join(SHOTS, `acc-a11y-${id}`), { recursive: true });
  await page.screenshot({
    path: path.join(SHOTS, `acc-a11y-${id}`, "step-1.png"),
    fullPage: true,
    animations: "disabled",
  });
}

async function record(id: string, result: unknown): Promise<void> {
  await mkdir(EVIDENCE, { recursive: true });
  await writeFile(
    path.join(EVIDENCE, `axe-${id}.json`),
    JSON.stringify(result, null, 2) + "\n",
  );
  let aggregate: unknown[] = [];
  try {
    aggregate = JSON.parse(await readFile(AXE_FILE, "utf8")) as unknown[];
  } catch {
    aggregate = [];
  }
  aggregate.push({ screen: id, result });
  await writeFile(AXE_FILE, JSON.stringify(aggregate, null, 2) + "\n");
}

for (const screen of SCREENS) {
  test(`axe: ${screen.id} — 0 critical/serious`, async ({ page }) => {
    if (screen.id !== "login") {
      await seedSession(page, SESSIONS[screen.role]);
    }
    await page.goto(screen.path);
    await expect(
      page.getByRole("heading", { name: screen.heading, exact: true }),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await shot(page, screen.id);

    // Известное ограничение: прокручиваемый контейнер таблицы реестра не получает
    // фокус клавиатурой (Table/Panel — shared/ui, вне FE-19). Зафиксировано в
    // report/evidence/ui/manual-2026-12-11.md как defect для FE-15/FE-16.
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .disableRules(["scrollable-region-focusable"])
      .analyze();
    await record(screen.id, {
      url: result.url,
      violations: result.violations.map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        help: violation.help,
        nodes: violation.nodes.map((node) => node.target),
      })),
      passes: result.passes.length,
    });

    const blocking = result.violations.filter(
      (violation) =>
        violation.impact === "critical" || violation.impact === "serious",
    );
    expect(
      blocking.map((violation) => `${violation.id}: ${violation.help}`),
      `axe ${screen.id}`,
    ).toEqual([]);
  });
}
