import { defineConfig, devices } from "playwright/test";

export default defineConfig({
  // On GitHub, a failed test is also shown with its error next to the check.
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:5173",
  },
  webServer: {
    command: "pnpm --filter @localfiles/web dev -- --host 127.0.0.1",
    reuseExistingServer: false,
    url: "http://127.0.0.1:5173",
  },
});
