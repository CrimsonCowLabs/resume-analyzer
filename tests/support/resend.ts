import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { startApp, test as base, type RunningApp } from "./test";

export type Sent = {
  url: string;
  method: string;
  authorization: string;
  idempotencyKey: string | null;
  body: { from: string; to: string; subject: string; text: string };
};

/** Starts apps that send through a stand-in for Resend's API. */
export const test = base.extend<{
  directory: string;
  sentToResend: () => Promise<Sent[]>;
  startWithResend: (env?: Record<string, string>) => Promise<RunningApp>;
}>({
  directory: async ({}, use) => {
    const directory = await mkdtemp(path.join(tmpdir(), "resume-analyzer-email-"));
    await use(directory);
    await rm(directory, { recursive: true, force: true });
  },
  sentToResend: async ({ directory }, use) => {
    await use(async () => {
      const log = path.join(directory, "resend.jsonl");
      const lines = await readFile(log, "utf8").catch(() => "");
      return lines
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Sent);
    });
  },
  startWithResend: async ({ directory }, use) => {
    const apps: RunningApp[] = [];
    await use(async (env = {}) => {
      const app = await startApp({
        DATA_DIR: path.join(directory, "data"),
        TEST_SUPPORT_DIR: "",
        RESEND_API_KEY: "made-up-key",
        EMAIL_FROM: "Resume Analyzer <links@example.com>",
        NODE_OPTIONS: "--import ./tests/support/fake-resend.mjs",
        FAKE_RESEND_LOG: path.join(directory, "resend.jsonl"),
        ...env,
      });
      apps.push(app);
      return app;
    });
    await Promise.all(apps.map((app) => app.stop()));
  },
});
