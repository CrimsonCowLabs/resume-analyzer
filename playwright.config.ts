import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 4,
  // These need what `npm run test:notifier-image` or `npm run test:image` sets up.
  grepInvert: [
    ...(process.env.NOTIFIER_ORIGIN ? [] : [/@containers/]),
    ...(process.env.UPLOAD_CONTAINER ? [] : [/@upload-container/]),
  ],
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    actionTimeout: 10_000,
    trace: "retain-on-failure",
  },
});
