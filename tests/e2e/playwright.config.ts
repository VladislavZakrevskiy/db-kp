import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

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
      use: { ...devices["Desktop Chrome"], baseURL: fullURL ?? baseURL },
      metadata: { apiMock: false },
    },
  ],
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
