import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

// Fast lane: vite preview + перехваченный API (fixtures/apiMock).
// Full: реальный gateway, BASE_URL/E2E_FULL_BASE_URL из окружения.
const baseURL = process.env.BASE_URL ?? "http://127.0.0.1:4174";
const fullURL = process.env.E2E_FULL_BASE_URL;
const artifacts = process.env.E2E_ARTIFACTS ?? path.join(process.cwd(), "artifacts");

export default defineConfig({
  testDir: ".",
  testMatch: [
    "scenarios/**/*.spec.ts",
    "a11y/**/*.spec.ts",
    "visual/**/*.spec.ts",
  ],
  timeout: 30_000,
  expect: { timeout: 7_500 },
  fullyParallel: false,
  passWithNoTests: true,
  workers: 1,
  retries: 1,
  reporter: [
    ["list"],
    ["json", { outputFile: path.join(artifacts, "report.json") }],
    ["junit", { outputFile: path.join(artifacts, "junit.xml") }],
  ],
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [
    {
      name: "fast",
      use: { ...devices["Desktop Chrome"] },
      metadata: { apiMock: true },
    },
    {
      name: "full",
      // Полный проект идёт на реальный gateway только по явному разрешению стенда
      // (E2E_FULL=1); иначе спек помечает кейсы skipped.
      use: { ...devices["Desktop Chrome"], baseURL: fullURL ?? baseURL },
      metadata: { apiMock: false },
    },
  ],
  // Автономный запуск (без frontend.sh) поднимает preview сам; если BASE_URL задан,
  // стенд уже запущен и webServer не нужен.
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command:
          "npm --prefix ../../frontend run build && npm --prefix ../../frontend run preview -- --host 127.0.0.1 --port 4174 --strictPort",
        url: baseURL,
        reuseExistingServer: true,
        timeout: 120_000,
      },
});
