import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/e2e", timeout: 120_000, retries: 0, workers: 2,
  outputDir: "./test-results/audit-class",
  reporter: [["list"]],
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:8899", headless: true, trace: "off", screenshot: "off" },
  projects: [{ name: "desktop-chrome", use: { ...devices["Desktop Chrome"] } }, { name: "tablet", use: { ...devices["Galaxy Tab S4"], browserName: "chromium" } }],
});
