import { defineConfig, devices } from "playwright/test";

/** Tests of the production build, served as Cloudflare Pages does, in three browsers. */
export default defineConfig({
  forbidOnly: Boolean(process.env.CI),
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "firefox", use: devices["Desktop Firefox"] },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
  // On GitHub, a failed test is also shown with its error next to the check.
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  testDir: "tests/production",
  testMatch: "**/*.spec.ts",
});
