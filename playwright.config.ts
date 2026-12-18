import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 45000,
  expect: { timeout: 8000 },
  webServer: {
    command: "node scripts/demo.mjs e2e",
    url: "http://127.0.0.1:3317",
    timeout: 90000,
    reuseExistingServer: false,
  },
  use: {
    baseURL: "http://127.0.0.1:3317",
    timezoneId: "America/New_York",
    locale: "vi-VN",
    viewport: { width: 1280, height: 840 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
