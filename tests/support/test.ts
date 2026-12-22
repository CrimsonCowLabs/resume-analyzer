import { test as base } from "@playwright/test";
import { startApp } from "./start-app";

export { expect } from "@playwright/test";
export { startApp, type RunningApp } from "./start-app";

export const BASE_PATH = "/resumeanalyzer";

/**
 * Runs each worker's tests against its own copy of the app, or against the app
 * at APP_ORIGIN when that is set, which is how the Docker image is tested.
 */
export const test = base.extend<object, { appOrigin: string }>({
  appOrigin: [
    async ({}, use) => {
      if (process.env.APP_ORIGIN) {
        await use(process.env.APP_ORIGIN);
        return;
      }
      const app = await startApp();
      await use(app.origin);
      await app.stop();
    },
    { scope: "worker" },
  ],
  baseURL: async ({ appOrigin }, use) => {
    await use(appOrigin);
  },
});
