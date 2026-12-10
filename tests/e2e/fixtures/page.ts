import type { Page } from "@playwright/test";
import { expect, test as base } from "@playwright/test";

import type { DemoData, SessionPayload } from "./data";
import { demoData, SESSION_KEY } from "./data";
import { createApiMock, type CapturedRequest } from "./mock-api";

export type ApiHarness = {
  data: DemoData;
  requests: CapturedRequest[];
};

/**
 * Фикстуры e2e: `api` несёт run_id-данные и журнал запросов, `page` — гард
 * `pageerror`/`console`/`requestfailed`. В проекте fast API перехватывается,
 * в full — идёт в реальный gateway.
 */
export const test = base.extend<{ api: ApiHarness }>({
  api: async ({}, use) => {
    await use({ data: demoData(), requests: [] });
  },
  page: async ({ page, api }, use, testInfo) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => {
      problems.push(`pageerror: ${error.message}`);
    });
    page.on("console", (message) => {
      const text = message.text();
      if (message.type() === "error" && !text.includes("Failed to load resource")) {
        problems.push(`console: ${text}`);
      }
    });
    page.on("requestfailed", (request) => {
      const errorText = request.failure()?.errorText ?? "";
      if (!errorText.includes("ERR_ABORTED")) {
        problems.push(`requestfailed: ${request.url()} ${errorText}`);
      }
    });
    if (testInfo.project.metadata.apiMock === true) {
      await page.route("**/v1/**", createApiMock(api.data, api.requests));
    }
    await use(page);
    expect(problems, "ошибки страницы и сети").toEqual([]);
  },
});

export { expect };

/** Сессия кладётся в sessionStorage до первого запроса экрана. */
export async function seedSession(
  page: Page,
  session: SessionPayload,
): Promise<void> {
  await page.goto("/login");
  await page.evaluate(
    ([key, value]) => sessionStorage.setItem(key, value),
    [SESSION_KEY, JSON.stringify(session)],
  );
}
