import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expectSignedOut, openLink, requestLink, signIn } from "./support/sign-in";
import {
  BASE_PATH,
  expect,
  startApp,
  test as base,
  type RunningApp,
} from "./support/test";

type Sent = {
  url: string;
  method: string;
  authorization: string;
  body: { from: string; to: string; subject: string; text: string };
};

/** Starts apps that send through a stand-in for Resend's API. */
const test = base.extend<{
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

test("magic links go through Resend and stay out of the logs", async ({
  page,
  startWithResend,
  sentToResend,
}) => {
  const app = await startWithResend();
  await requestLink(page, app, "jo@example.com");
  await expect.poll(async () => (await sentToResend()).length).toBe(1);

  const [email] = await sentToResend();
  expect(email).toMatchObject({
    url: "https://api.resend.com/emails",
    method: "POST",
    authorization: "Bearer made-up-key",
    body: {
      from: "Resume Analyzer <links@example.com>",
      to: "jo@example.com",
    },
  });
  const link = /https?:\S+/.exec(email!.body.text)![0];
  expect(link).toContain(`${app.origin}${BASE_PATH}/sign-in/link#`);

  // Using it twice covers what is logged for a refusal too.
  for (const heading of ["See what a machine", "This link no longer works"]) {
    await page.context().clearCookies();
    await openLink(page, link);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
  expect(app.logs()).not.toContain(new URL(link).hash.slice(1));
  expect(app.logs()).not.toContain("jo@example.com");
});

test("a failure to send is logged without the link or address", async ({
  page,
  startWithResend,
  sentToResend,
}) => {
  const app = await startWithResend({ FAKE_RESEND_STATUS: "422" });
  await requestLink(page, app, "jo@example.com");
  await expect
    .poll(app.logs)
    .toContain("Resend refused an email with status 422 made_up_error");

  const [email] = await sentToResend();
  expect(app.logs()).not.toContain(email!.body.text.split("#")[1]!.slice(0, 32));
  expect(app.logs()).not.toContain("jo@example.com");
});

for (const open of ["true", "false"]) {
  test(`the answer doesn't reveal who has an account, with signups ${open === "true" ? "open" : "closed"}`, async ({
    page,
    startWithResend,
    directory,
  }) => {
    const first = await startApp({ DATA_DIR: path.join(directory, "data") });
    await signIn(page, first, "user@example.com");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expectSignedOut(page);
    await first.stop();

    // Sending takes far longer than answering may.
    const app = await startWithResend({
      SIGNUPS_OPEN: open,
      FAKE_RESEND_DELAY: "5000",
    });
    const ask = async (email: string) => {
      const answer = page.waitForResponse(
        (response) => response.request().method() === "POST",
      );
      const started = Date.now();
      await requestLink(page, app, email);
      const response = await answer;
      const body = await response.text();
      expect(Date.now() - started).toBeLessThan(4000);
      await expect(page.getByText("Check your email")).toBeVisible();
      return {
        status: response.status(),
        body: body.replaceAll(email, "ADDRESS"),
        page: (await page.getByRole("main").innerText()).replaceAll(
          email,
          "ADDRESS",
        ),
      };
    };

    const stranger = await ask("none@example.com");
    expect(await ask("user@example.com")).toEqual(stranger);
    expect(stranger.status).toBe(200);
  });
}
