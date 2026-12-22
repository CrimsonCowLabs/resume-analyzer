import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 4,
  // These need what `npm run test:notifier-image` sets up.
  grepInvert: process.env.NOTIFIER_ORIGIN ? undefined : /@containers/,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    actionTimeout: 10_000,
    trace: "retain-on-failure",
  },
});
