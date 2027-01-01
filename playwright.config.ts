import { defineConfig, devices } from "playwright/test";

import { appOrigin } from "./tests/e2e/origin";

export default defineConfig({
  // On GitHub, a failed test is also shown with its error next to the check.
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: appOrigin,
  },
  webServer: {
    command: `pnpm --filter @localfiles/web dev --host 127.0.0.1 --port ${new URL(appOrigin).port} --strictPort`,
    reuseExistingServer: false,
    url: appOrigin,
  },
});
